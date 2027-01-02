-- Platform fixes package B (2027-01-02): activity log visibility,
-- login recording, user login directory, durable logo/stamp references.
-- Additive/idempotent; no production rows are deleted.
-- (Subcontract archives needed no schema change: the table's composite
-- primary key (company_id, record_type, record_id) is correct — the
-- client wrongly ordered/selected a non-existent `id` column.)
begin;

-- ---------------------------------------------------------------------------
-- 1) Real last-login on app_users, backfilled from auth + OTP sessions.
--    The users card previously read a client field nobody populated, so
--    even the phone-OTP manager showed «لم يسجل دخول».
-- ---------------------------------------------------------------------------
alter table public.app_users
  add column if not exists last_login_at timestamptz;

update public.app_users au
set last_login_at = greatest(au.last_login_at, u.last_sign_in_at)
from auth.users u
where u.id = au.id and u.last_sign_in_at is not null;

do $$
begin
  if to_regclass('public.finance_login_otp_events') is not null then
    update public.app_users au
    set last_login_at = greatest(au.last_login_at, e.last_at)
    from (
      select app_user_id, max(created_at) as last_at
      from public.finance_login_otp_events
      where app_user_id is not null
        and outcome in ('session_confirmed', 'session_link_issued', 'session_created')
      group by app_user_id
    ) e
    where e.app_user_id = au.id;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2) Activity log read: a manager whose custom_permissions list was saved
--    before view_activity_log existed was filtered to zero rows by RLS
--    (custom list replaces role defaults in has_app_permission), while
--    the section itself is a manager default. Restore that one default,
--    same pattern as the bank/approval backfill in 20270102123000.
--    Stored permissions are otherwise untouched.
-- ---------------------------------------------------------------------------
update public.app_users
set custom_permissions = custom_permissions || array['view_activity_log']
where role = 'manager'
  and custom_permissions is not null
  and not ('view_activity_log' = any (custom_permissions));

-- ---------------------------------------------------------------------------
-- 3) Redact every activity_log insert server-side, whoever writes it
--    (audit triggers, change-request functions storing full snapshots,
--    client log_activity, server functions). No passwords, tokens, OTP
--    codes or full IBANs may land in the log.
-- ---------------------------------------------------------------------------
create or replace function public.redact_activity_log_row()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.before_data := public.audit_redact(new.before_data);
  new.after_data := public.audit_redact(new.after_data);
  if new.details is not null then
    new.details := public.audit_redact(new.details);
    if new.details ? 'text' then
      new.details := jsonb_set(new.details, '{text}', to_jsonb(
        regexp_replace(
          regexp_replace(coalesce(new.details->>'text', ''),
            '(password|passwd|token|secret|api[_-]?key|otp|كلمة المرور|رمز التحقق|رمز الدخول)(\s*[:=]?\s*)\S+',
            '\1\2••••••', 'gi'),
          'SA[0-9]{2}([ ]?[0-9]{4}){4}[ ]?[0-9]{4}',
          'SA••••••••••••••••••••••', 'g')));
    end if;
  end if;
  return new;
end
$$;
revoke all on function public.redact_activity_log_row() from public, anon, authenticated;
drop trigger if exists redact_activity_log on public.activity_log;
create trigger redact_activity_log
  before insert on public.activity_log
  for each row execute function public.redact_activity_log_row();

-- ---------------------------------------------------------------------------
-- 4) Ensure audit triggers cover tables created after the gov-b audit
--    migration (change requests) and the phone-identity table (its
--    phone_normalized value is redacted by audit_redact's phone rule).
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select c.relname as tbl
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and (c.relname in (
        'companies', 'company_profiles', 'app_users', 'customers', 'quotes',
        'invoices', 'receipts', 'contracts', 'expenses', 'financial_claims',
        'purchases', 'hr_records', 'documents', 'accounting_periods',
        'jilco_realtime_data', 'login_phone_identities',
        'jilco_change_requests')
        or c.relname like 'subcontract%')
  loop
    execute format('drop trigger if exists gov_b_audit on public.%I', r.tbl);
    execute format(
      'create trigger gov_b_audit after insert or update or delete on public.%I
       for each row execute function public.audit_row_change()', r.tbl);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 5) log_activity: also stamp last_login_at for email sign-ins (the
--    client records «تسجيل دخول» through this RPC). Phone-OTP sign-ins
--    never pass through the email login path, so they are recorded in
--    confirm_finance_login_otp_session below.
-- ---------------------------------------------------------------------------
create or replace function public.log_activity(
  p_action text,
  p_module text default null,
  p_details text default null,
  p_entity_ref text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_company uuid;
  v_role text;
  v_name text;
  v_id uuid;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select company_id, role, full_name into v_company, v_role, v_name
  from public.app_users where id = v_actor and status = 'active';
  if v_company is null then raise exception 'active company member required' using errcode = '42501'; end if;
  insert into public.activity_log(
    company_id, user_id, actor_role, action, module, entity_kind,
    entity_ref, details, source)
  values (
    v_company, v_actor, v_role,
    left(coalesce(nullif(btrim(p_action), ''), 'event'), 200),
    left(p_module, 100), 'client_event', left(p_entity_ref, 200),
    jsonb_build_object('text', left(coalesce(p_details, ''), 2000), 'actor_name', v_name),
    'client')
  returning id into v_id;
  if p_action in ('تسجيل دخول', 'login', 'sign_in') then
    update public.app_users set last_login_at = now() where id = v_actor;
  end if;
  return v_id;
end
$$;
revoke all on function public.log_activity(text, text, text, text) from public, anon;
grant execute on function public.log_activity(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6) Phone-OTP session confirmation is a real sign-in: record it in the
--    activity log (no phone number, no code) and stamp last_login_at.
-- ---------------------------------------------------------------------------
create or replace function public.confirm_finance_login_otp_session(
  p_app_user_id uuid,
  p_phone_hash text,
  p_ip_hash text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_company uuid;
  v_role text;
  v_name text;
begin
  insert into public.finance_login_otp_events(
    app_user_id, phone_hash, ip_hash, event_type, outcome)
  values (
    p_app_user_id, p_phone_hash, p_ip_hash, 'session', 'session_confirmed');
  select company_id, role, full_name into v_company, v_role, v_name
  from public.app_users where id = p_app_user_id;
  update public.app_users set last_login_at = now() where id = p_app_user_id;
  begin
    insert into public.activity_log(
      company_id, user_id, actor_role, action, module, entity_kind,
      entity_ref, details, source)
    values (
      v_company, p_app_user_id, v_role, 'تسجيل دخول', 'الأمان',
      'client_event', null,
      jsonb_build_object('text', 'تم تسجيل الدخول برقم الجوال (واتساب)',
        'actor_name', v_name),
      'server_function');
  exception when others then
    -- Auditing must never block a confirmed sign-in.
    raise warning 'otp login activity insert failed: %', sqlerrm;
  end;
end
$$;
revoke all on function public.confirm_finance_login_otp_session(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.confirm_finance_login_otp_session(uuid, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 7) Masked login directory for the users card: who has a WhatsApp login
--    number (masked) and when they last signed in, for admin/manager or
--    view_users holders of the same company. Full numbers stay behind
--    the admin-only auth-otp listPhones endpoint.
-- ---------------------------------------------------------------------------
create or replace function public.user_login_directory()
returns table(user_id uuid, masked_phone text, last_login_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_company uuid;
  v_role text;
begin
  select company_id, role into v_company, v_role
  from public.app_users
  where id = (select auth.uid()) and status = 'active';
  if v_company is null
     or not (v_role in ('admin', 'manager')
             or public.has_app_permission('view_users', array['manager'])
             or public.has_app_permission('manage_users', array['manager'])) then
    raise exception 'users directory permission required' using errcode = '42501';
  end if;
  return query
  select au.id,
         case when lpi.phone_normalized is null then ''
              else '0' || substr(lpi.phone_normalized, 4, 2)
                   || '•••••' || right(lpi.phone_normalized, 2) end,
         greatest(au.last_login_at, otp.last_at)
  from public.app_users au
  left join public.login_phone_identities lpi on lpi.app_user_id = au.id
  left join lateral (
    select max(e.created_at) as last_at
    from public.finance_login_otp_events e
    where e.app_user_id = au.id
      and e.outcome in ('session_confirmed', 'session_link_issued', 'session_created')
  ) otp on true
  where au.company_id = v_company;
end
$$;
revoke all on function public.user_login_directory() from public, anon;
grant execute on function public.user_login_directory() to authenticated;

-- ---------------------------------------------------------------------------
-- 8) Durable logo/stamp references in the company config JSON: replace
--    expiring signed/public URLs with `storage:jilco-assets/<path>`,
--    prefixing the company folder for objects that lived at bucket root
--    before migration 20270102143000 moved them. Inline base64 and
--    external URLs are left untouched; no reference is dropped.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_field text;
  v_value text;
  v_path text;
  v_data jsonb;
begin
  for r in
    select collection, record_id, company_id, data
    from public.jilco_realtime_data
    where collection = 'jilco_config_db'
      and jsonb_typeof(data) = 'object'
      and company_id is not null
  loop
    v_data := r.data;
    foreach v_field in array array['logo', 'stamp'] loop
      v_value := v_data->>v_field;
      if v_value is not null and v_value like '%/jilco-assets/%' then
        v_path := (regexp_match(v_value, '/jilco-assets/([^?]+)'))[1];
        if v_path is not null and v_path <> '' then
          if position('/' in v_path) = 0 then
            v_path := r.company_id::text || '/' || v_path;
          end if;
          v_data := jsonb_set(v_data, array[v_field],
            to_jsonb('storage:jilco-assets/' || v_path));
        end if;
      end if;
    end loop;
    if v_data <> r.data then
      update public.jilco_realtime_data
      set data = v_data
      where collection = r.collection and record_id = r.record_id
        and company_id = r.company_id;
    end if;
  end loop;
end
$$;


-- Skip audit noise from last-login stamps: only that column changing is
-- already represented by the explicit sign-in activity row.
create or replace function public.audit_row_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_company uuid;
  v_actor uuid := (select auth.uid());
  v_role text;
begin
  if tg_op = 'UPDATE' and v_old = v_new then
    return new;
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'app_users'
     and (v_old - 'last_login_at' - 'updated_at')
       = (v_new - 'last_login_at' - 'updated_at') then
    return new;
  end if;
  v_company := nullif(v_row->>'company_id', '')::uuid;
  if v_company is null and tg_table_name = 'companies' then
    v_company := nullif(v_row->>'id', '')::uuid;
  end if;
  if v_company is null and v_actor is not null then
    select company_id, role into v_company, v_role
    from public.app_users where id = v_actor;
  elsif v_actor is not null then
    select role into v_role from public.app_users where id = v_actor;
  end if;
  insert into public.activity_log(
    company_id, user_id, actor_role, action, module, entity_kind,
    entity_ref, details, before_data, after_data, source)
  values (
    v_company, v_actor, v_role,
    lower(tg_op), tg_table_name,
    coalesce(v_row->>'collection', tg_table_name),
    coalesce(v_row->>'record_id', v_row->>'legacy_id', v_row->>'number', v_row->>'id'),
    jsonb_build_object('table', tg_table_name, 'op', tg_op),
    public.audit_redact(v_old),
    public.audit_redact(v_new),
    case when v_actor is null then 'system' else 'db_trigger' end);
  if tg_op = 'DELETE' then return old; end if;
  return new;
exception when others then
  raise warning 'audit_row_change failed for %: %', tg_table_name, sqlerrm;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function public.audit_row_change() from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 9) Sales template alignment: the contracts update/delete restrictive
--    policies still listed sales in their default roles, so a sales user
--    on role defaults could edit/delete contracts server-side even after
--    the client template dropped edit_contracts/delete_contracts.
--    Defaults only — stored custom_permissions are untouched, and a
--    custom list explicitly granting edit/delete still works.
-- ---------------------------------------------------------------------------
drop policy if exists cr_perm_update on public.contracts;
create policy cr_perm_update on public.contracts as restrictive
  for update to authenticated
  using (public.has_any_app_permission(array['edit_contracts','approve_contracts'], array['manager','accountant']))
  with check (public.has_any_app_permission(array['edit_contracts','approve_contracts'], array['manager','accountant']));
drop policy if exists cr_perm_delete on public.contracts;
create policy cr_perm_delete on public.contracts as restrictive
  for delete to authenticated
  using (public.has_app_permission('delete_contracts', array['manager','accountant']));

commit;
