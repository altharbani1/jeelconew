-- Governance track B B-03/B-04: server-side append-only audit log and
-- versioned, admin-only in-app backups. Existing rows are preserved.
begin;

-- ---------------------------------------------------------------------------
-- B-03 activity_log becomes the server audit log.
-- ---------------------------------------------------------------------------
alter table public.activity_log
  add column if not exists actor_role text,
  add column if not exists module text,
  add column if not exists entity_kind text,
  add column if not exists entity_ref text,
  add column if not exists before_data jsonb,
  add column if not exists after_data jsonb,
  add column if not exists ip_hash text,
  add column if not exists source text not null default 'db_trigger';

create index if not exists activity_log_company_created_idx
  on public.activity_log (company_id, created_at desc);
create index if not exists activity_log_actor_created_idx
  on public.activity_log (user_id, created_at desc);
create index if not exists activity_log_entity_idx
  on public.activity_log (company_id, entity_kind, entity_ref);

alter table public.activity_log enable row level security;
drop policy if exists "Users can access their company data" on public.activity_log;
drop policy if exists activity_log_company_read on public.activity_log;
create policy activity_log_company_read
  on public.activity_log for select to authenticated
  using (
    company_id = (select user_access_private.current_company())
    and public.has_app_permission('view_activity_log', array['manager'])
  );
-- No insert policy for authenticated: writes go through log_activity()
-- (security definer) or audit triggers. Update/delete are revoked below,
-- making the log append-only for application users.
revoke all on public.activity_log from public, anon, authenticated;
grant select on public.activity_log to authenticated;
grant all on public.activity_log to service_role;

-- Redact secrets/PII keys and cap payload size before storing a snapshot.
create or replace function public.audit_redact(p_value jsonb)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  v_key text;
  v_val jsonb;
  v_out jsonb;
begin
  if p_value is null then return null; end if;
  if pg_column_size(p_value) > 16384 then
    return jsonb_build_object(
      '_truncated', true,
      '_bytes', pg_column_size(p_value),
      '_keys', case when jsonb_typeof(p_value) = 'object'
                    then (select coalesce(jsonb_agg(k), '[]'::jsonb)
                          from jsonb_object_keys(p_value) k)
                    else '[]'::jsonb end);
  end if;
  if jsonb_typeof(p_value) = 'object' then
    v_out := '{}'::jsonb;
    for v_key, v_val in select * from jsonb_each(p_value) loop
      if v_key ~* '(password|passwd|secret|token|api[_-]?key|national[_-]?id|phone|iban|stamp|signature|logo|image|base64|attachment)'
      then
        v_out := v_out || jsonb_build_object(v_key, '[redacted]');
      else
        v_out := v_out || jsonb_build_object(v_key, public.audit_redact(v_val));
      end if;
    end loop;
    return v_out;
  end if;
  if jsonb_typeof(p_value) = 'array' then
    return (select coalesce(jsonb_agg(public.audit_redact(e)), '[]'::jsonb)
            from jsonb_array_elements(p_value) e);
  end if;
  return p_value;
end
$$;
revoke all on function public.audit_redact(jsonb) from public, anon, authenticated;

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
  -- Skip no-op updates (sync heartbeats rewriting identical rows).
  if tg_op = 'UPDATE' and v_old = v_new then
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
  -- Auditing must never block the business write itself; the failure is
  -- visible in Postgres logs. (Append-only grants still protect history.)
  raise warning 'audit_row_change failed for %: %', tg_table_name, sqlerrm;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function public.audit_row_change() from public, anon, authenticated;

do $$
declare r record;
begin
  for r in
    select c.relname as tbl
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p')
      and (c.relname in (
        'companies','company_profiles','app_users','customers','quotes',
        'invoices','receipts','contracts','expenses','financial_claims',
        'purchases','hr_records','documents','accounting_periods',
        'jilco_realtime_data','login_phone_identities')
        or c.relname like 'subcontract%')
  loop
    execute format('drop trigger if exists gov_b_audit on public.%I', r.tbl);
    execute format(
      'create trigger gov_b_audit after insert or update or delete on public.%I
       for each row execute function public.audit_row_change()', r.tbl);
  end loop;
end
$$;

-- Client-visible events (login, user admin, restore, ...) recorded
-- server-side with the actor/company derived from the session, never
-- from client-supplied identity.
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
  return v_id;
end
$$;
revoke all on function public.log_activity(text, text, text, text) from public, anon;
grant execute on function public.log_activity(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- B-04 versioned backups: immutable rows, admin of the company only.
-- ---------------------------------------------------------------------------
alter table public.jilco_backups
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists company_id uuid references public.companies(id) on delete cascade,
  add column if not exists created_by uuid,
  add column if not exists kind text not null default 'local_snapshot',
  add column if not exists checksum text,
  add column if not exists size_bytes bigint,
  add column if not exists encrypted boolean not null default false,
  add column if not exists version bigint not null default 1;

update public.jilco_backups b
set company_id = au.company_id, created_by = coalesce(b.created_by, b.owner_id)
from public.app_users au
where au.id = b.owner_id and b.company_id is null;

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.jilco_backups'::regclass
      and conname = 'jilco_backups_pkey' and contype = 'p'
      and pg_get_constraintdef(oid) ilike '%(key)%'
  ) then
    alter table public.jilco_backups drop constraint jilco_backups_pkey;
    alter table public.jilco_backups add primary key (id);
  end if;
end
$$;
create unique index if not exists jilco_backups_key_version_key
  on public.jilco_backups (key, version);
create index if not exists jilco_backups_company_created_idx
  on public.jilco_backups (company_id, updated_at desc);

alter table public.jilco_backups enable row level security;
drop policy if exists jilco_backups_owner_access on public.jilco_backups;
drop policy if exists jilco_backups_admin_select on public.jilco_backups;
create policy jilco_backups_admin_select
  on public.jilco_backups for select to authenticated
  using (company_id = (select user_access_private.admin_company()));
drop policy if exists jilco_backups_admin_insert on public.jilco_backups;
create policy jilco_backups_admin_insert
  on public.jilco_backups for insert to authenticated
  with check (
    company_id = (select user_access_private.admin_company())
    and created_by = (select auth.uid())
    and owner_id = (select auth.uid())
  );
drop policy if exists jilco_backups_admin_delete on public.jilco_backups;
create policy jilco_backups_admin_delete
  on public.jilco_backups for delete to authenticated
  using (company_id = (select user_access_private.admin_company()));
-- No update policy and no update grant: a backup version is immutable.
revoke all on public.jilco_backups from public, anon, authenticated;
grant select, insert, delete on public.jilco_backups to authenticated;
grant all on public.jilco_backups to service_role;

-- Retention: keep the newest p_keep versions per company/key.
create or replace function public.prune_company_backups(p_keep integer default 10)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_company uuid := (select user_access_private.admin_company());
  v_deleted integer;
begin
  if v_company is null then raise exception 'company admin required' using errcode = '42501'; end if;
  with ranked as (
    select id, row_number() over (
      partition by company_id, key order by version desc, updated_at desc) as rn
    from public.jilco_backups where company_id = v_company
  ), gone as (
    delete from public.jilco_backups b
    using ranked r where b.id = r.id and r.rn > greatest(1, least(coalesce(p_keep, 10), 100))
    returning b.id
  )
  select count(*) into v_deleted from gone;
  return v_deleted;
end
$$;
revoke all on function public.prune_company_backups(integer) from public, anon;
grant execute on function public.prune_company_backups(integer) to authenticated;

commit;
