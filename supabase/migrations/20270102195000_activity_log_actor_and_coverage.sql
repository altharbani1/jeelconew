-- Activity log actor name + audit coverage completion (2027-01-02).
-- Trigger-written rows previously carried no actor_name in details, so the
-- activity screen could only show «مستخدم» for recorded server events even
-- though log_activity rows already stamp the name. Redefine
-- audit_row_change() (copied verbatim from
-- 20270102170000_subcontract_activity_assets.sql, the latest definition)
-- with the single addition of actor_name in details, and attach the
-- gov_b_audit trigger to any of the tables below that exist and do not
-- already carry it. Additive/idempotent; no rows are deleted or rewritten.
begin;

-- ---------------------------------------------------------------------------
-- 1) audit_row_change(): stamp details.actor_name from app_users.full_name.
-- ---------------------------------------------------------------------------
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
  v_actor_name text;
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
    select company_id, role, full_name into v_company, v_role, v_actor_name
    from public.app_users where id = v_actor;
  elsif v_actor is not null then
    select role, full_name into v_role, v_actor_name
    from public.app_users where id = v_actor;
  end if;
  insert into public.activity_log(
    company_id, user_id, actor_role, action, module, entity_kind,
    entity_ref, details, before_data, after_data, source)
  values (
    v_company, v_actor, v_role,
    lower(tg_op), tg_table_name,
    coalesce(v_row->>'collection', tg_table_name),
    coalesce(v_row->>'record_id', v_row->>'legacy_id', v_row->>'number', v_row->>'id'),
    jsonb_build_object('table', tg_table_name, 'op', tg_op,
                       'actor_name', v_actor_name),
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
-- 2) Coverage: tables that may have been created after the gov-b audit
--    migration (or never listed in it) get the same gov_b_audit trigger.
--    Each table is added only when it exists and the trigger is absent, so
--    this is a no-op for tables already covered or not present.
-- ---------------------------------------------------------------------------
do $$
declare
  v_tbl text;
begin
  foreach v_tbl in array array[
    'projects', 'accounting_journals', 'accounting_entry_lines',
    'chart_of_accounts', 'cost_centers', 'calculator_estimates',
    'forms', 'form_records', 'specs', 'warranties', 'smart_elevators',
    'attachments', 'whatsapp_document_sends'
  ] loop
    if to_regclass(format('public.%I', v_tbl)) is not null
       and not exists (
         select 1
         from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public'
           and c.relname = v_tbl
           and t.tgname = 'gov_b_audit'
           and not t.tgisinternal
       ) then
      execute format(
        'create trigger gov_b_audit after insert or update or delete on public.%I
         for each row execute function public.audit_row_change()', v_tbl);
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';

commit;
