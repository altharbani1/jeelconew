-- Governance track B (2027-01-02) B-01/B-02/B-19:
--  * drop the live-only permissive `true` policies on companies /
--    company_profiles (created outside migrations; any office user could
--    read/update/delete every company through PostgREST),
--  * enforce the UI permission map (types.ts ROLE_PERMISSIONS +
--    custom_permissions) as restrictive RLS on relational tables and on
--    every known jilco_realtime_data collection, without changing what
--    each role can do in the UI today,
--  * unknown realtime collections are denied for authenticated users,
--  * tighten grants/default privileges so future tables are not born open.
-- Idempotent and additive apart from dropping the open policies.
begin;

-- ---------------------------------------------------------------------------
-- B-01: remove open policies, keep admin-manage + own-company read.
-- ---------------------------------------------------------------------------
do $$
declare p record;
begin
  for p in
    select polname, relname
    from pg_policy pol
    join pg_class c on c.oid = pol.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('companies', 'company_profiles')
      and pol.polpermissive
      and pol.polname not in ('companies_admin_manage', 'company_profiles_admin_manage',
                              'companies_own_read', 'company_profiles_own_read',
                              'Users can access their company data')
      and (pg_get_expr(pol.polqual, pol.polrelid) = 'true'
           or pg_get_expr(pol.polwithcheck, pol.polrelid) = 'true'
           or pol.polname ilike 'Allow all%')
  loop
    execute format('drop policy if exists %I on public.%I', p.polname, p.relname);
  end loop;
end
$$;

drop policy if exists "Allow all authenticated" on public.companies;
drop policy if exists "Allow all authenticated to insert" on public.companies;
drop policy if exists "Allow all authenticated to select" on public.companies;
drop policy if exists "Allow all authenticated to update" on public.companies;
drop policy if exists "Allow all authenticated to delete" on public.companies;

-- Own-company read for every active member (admin manage already exists
-- from 20270102123000; recreate defensively for rebuilt databases).
drop policy if exists companies_admin_manage on public.companies;
create policy companies_admin_manage on public.companies
  for all to authenticated
  using (id = (select user_access_private.admin_company()))
  with check (id = (select user_access_private.admin_company()));
drop policy if exists companies_own_read on public.companies;
create policy companies_own_read on public.companies
  for select to authenticated
  using (id = (select user_access_private.current_company()));

drop policy if exists company_profiles_admin_manage on public.company_profiles;
create policy company_profiles_admin_manage on public.company_profiles
  for all to authenticated
  using (id = (select user_access_private.admin_company()))
  with check (id = (select user_access_private.admin_company()));
drop policy if exists company_profiles_own_read on public.company_profiles;
create policy company_profiles_own_read on public.company_profiles
  for select to authenticated
  using (id = (select user_access_private.current_company()));

-- Company-profile writes additionally need edit_company_settings
-- (manager by default; admin always). Reads stay own-company.
drop policy if exists company_profiles_edit_permission_insert on public.company_profiles;
create policy company_profiles_edit_permission_insert
  on public.company_profiles as restrictive for insert to authenticated
  with check (public.has_app_permission('edit_company_settings', array['manager']));
drop policy if exists company_profiles_edit_permission_update on public.company_profiles;
create policy company_profiles_edit_permission_update
  on public.company_profiles as restrictive for update to authenticated
  using (public.has_app_permission('edit_company_settings', array['manager']))
  with check (public.has_app_permission('edit_company_settings', array['manager']));
drop policy if exists company_profiles_edit_permission_delete on public.company_profiles;
create policy company_profiles_edit_permission_delete
  on public.company_profiles as restrictive for delete to authenticated
  using (public.has_app_permission('delete_records', array['manager']));

-- ---------------------------------------------------------------------------
-- Permission helpers (has_app_permission already exists).
-- ---------------------------------------------------------------------------
create or replace function public.has_any_app_permission(
  p_permissions text[],
  p_default_roles text[]
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.status = 'active'
      and (
        au.role = 'admin'
        or case when au.custom_permissions is not null
             then au.custom_permissions && p_permissions
             else au.role = any (p_default_roles)
           end
      )
  )
$$;
revoke all on function public.has_any_app_permission(text[], text[]) from public, anon;
grant execute on function public.has_any_app_permission(text[], text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- B-02 relational tables: one restrictive policy per operation.
-- Select may be wider than write where another module legitimately reads
-- the table as a picker (customers/quotes inside invoice & receipt
-- editors). Delete follows the module permission, except HR/purchases
-- where the UI additionally gates on delete_records.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_select text;
  v_write text;
  v_delete text;
begin
  for r in
    select * from (values
      -- table, select perms, select roles, write perm, write roles, delete needs delete_records
      ('customers',        array['view_customers','view_invoices','view_receipts','view_claims','view_contracts'], array['manager','sales','accountant'], 'view_customers', array['manager','sales'], false),
      ('contracts',        array['view_contracts'], array['manager','sales','accountant'], 'view_contracts', array['manager','sales','accountant'], false),
      ('quotes',           array['view_quotes'], array['manager','sales'], 'view_quotes', array['manager','sales'], false),
      ('quote_items',      array['view_quotes'], array['manager','sales'], 'view_quotes', array['manager','sales'], false),
      ('quote_specs',      array['view_quotes'], array['manager','sales'], 'view_quotes', array['manager','sales'], false),
      ('invoices',         array['view_invoices'], array['manager','accountant'], 'view_invoices', array['manager','accountant'], false),
      ('invoice_items',    array['view_invoices'], array['manager','accountant'], 'view_invoices', array['manager','accountant'], false),
      ('receipts',         array['view_receipts'], array['manager','accountant'], 'view_receipts', array['manager','accountant'], false),
      ('expenses',         array['view_expenses'], array['manager','accountant'], 'view_expenses', array['manager','accountant'], false),
      ('purchases',        array['view_purchases'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
      ('purchase_items',   array['view_purchases'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
      ('financial_claims', array['view_claims'], array['manager','accountant'], 'view_claims', array['manager','accountant'], false),
      ('hr_records',       array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
      ('documents',        array['view_documents'], array['manager','accountant'], 'view_documents', array['manager','accountant'], false),
      ('forms',            array['view_forms'], array['manager','sales'], 'view_forms', array['manager','sales'], false),
      ('form_records',     array['view_forms'], array['manager','sales'], 'view_forms', array['manager','sales'], false),
      ('specs',            array['view_specs_manager','view_quotes'], array['manager','sales'], 'view_specs_manager', array['manager'], false),
      ('smart_elevators',  array['view_smart_elevator'], array['manager','sales'], 'view_smart_elevator', array['manager','sales'], false),
      ('warranties',       array['view_warranties'], array['manager','sales'], 'view_warranties', array['manager','sales'], false),
      ('cost_calculations',array['view_calculator'], array['manager','sales'], 'view_calculator', array['manager','sales'], false),
      ('calculator_estimates', array['view_calculator'], array['manager','sales'], 'view_calculator', array['manager','sales'], false),
      ('projects',         array['view_projects'], array['manager','accountant'], 'view_projects', array['manager','accountant'], false),
      ('attachments',      array['view_documents','view_projects','view_subcontracts'], array['manager','accountant'], 'view_documents', array['manager','accountant'], false),
      ('accounting_journals', array['view_reports','view_subcontracts','view_invoices'], array['manager','accountant'], 'view_subcontracts', array['manager','accountant'], true),
      ('accounting_entry_lines', array['view_reports','view_subcontracts','view_invoices'], array['manager','accountant'], 'view_subcontracts', array['manager','accountant'], true),
      ('accounting_periods', array['view_reports','view_subcontracts','view_invoices'], array['manager','accountant'], 'view_reports', array['manager','accountant'], false),
      ('chart_of_accounts', array['view_reports','view_subcontracts','view_invoices'], array['manager','accountant'], 'view_reports', array['manager'], true),
      ('cost_centers',     array['view_reports','view_projects'], array['manager','accountant'], 'view_reports', array['manager'], true)
    ) as t(tbl, sel_perms, sel_roles, write_perm, write_roles, del_records)
  loop
    if to_regclass('public.' || r.tbl) is null then continue; end if;
    v_select := format('public.has_any_app_permission(%L::text[], %L::text[])',
                       r.sel_perms::text, r.sel_roles::text);
    v_write := format('public.has_app_permission(%L, %L::text[])',
                      r.write_perm, r.write_roles::text);
    v_delete := v_write || case when r.del_records
      then ' and public.has_app_permission(''delete_records'', array[''manager''])'
      else '' end;
    execute format('alter table public.%I enable row level security', r.tbl);
    execute format('drop policy if exists gov_b_perm_select on public.%I', r.tbl);
    execute format('create policy gov_b_perm_select on public.%I as restrictive for select to authenticated using (%s)', r.tbl, v_select);
    execute format('drop policy if exists gov_b_perm_insert on public.%I', r.tbl);
    execute format('create policy gov_b_perm_insert on public.%I as restrictive for insert to authenticated with check (%s)', r.tbl, v_write);
    execute format('drop policy if exists gov_b_perm_update on public.%I', r.tbl);
    execute format('create policy gov_b_perm_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)', r.tbl, v_write, v_write);
    execute format('drop policy if exists gov_b_perm_delete on public.%I', r.tbl);
    execute format('create policy gov_b_perm_delete on public.%I as restrictive for delete to authenticated using (%s)', r.tbl, v_delete);
  end loop;

  -- Every subcontract_* relational table follows view_subcontracts.
  for r in
    select c.relname as tbl
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p')
      and c.relname like 'subcontract%'
  loop
    v_write := 'public.has_app_permission(''view_subcontracts'', array[''manager'',''accountant''])';
    execute format('alter table public.%I enable row level security', r.tbl);
    execute format('drop policy if exists gov_b_perm_select on public.%I', r.tbl);
    execute format('create policy gov_b_perm_select on public.%I as restrictive for select to authenticated using (%s)', r.tbl, v_write);
    execute format('drop policy if exists gov_b_perm_insert on public.%I', r.tbl);
    execute format('create policy gov_b_perm_insert on public.%I as restrictive for insert to authenticated with check (%s)', r.tbl, v_write);
    execute format('drop policy if exists gov_b_perm_update on public.%I', r.tbl);
    execute format('create policy gov_b_perm_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)', r.tbl, v_write, v_write);
    execute format('drop policy if exists gov_b_perm_delete on public.%I', r.tbl);
    execute format('create policy gov_b_perm_delete on public.%I as restrictive for delete to authenticated using (%s)', r.tbl, v_write);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- B-02 realtime JSON collections. allowed_gov_collections(op) is computed
-- once per query (InitPlan). Bank/approval collections keep their existing
-- manager_collections_isolation policy and are listed as known so the
-- unknown-collection deny does not block them.
-- ---------------------------------------------------------------------------
create or replace function public.gov_collection_matrix()
returns table(collection text, sel_perms text[], sel_roles text[],
              write_perm text, write_roles text[], delete_records boolean)
language sql immutable set search_path = ''
as $$
  select * from (values
    ('jilco_config_db', array['view_dashboard','view_company_profile','view_quotes','view_invoices','view_receipts','view_contracts'], array['manager','sales','accountant'], 'edit_company_settings', array['manager'], true),
    ('jilco_customers', array['view_customers','view_invoices','view_receipts','view_claims','view_contracts'], array['manager','sales','accountant'], 'view_customers', array['manager','sales'], false),
    ('jilco_quotes_archive', array['view_quotes'], array['manager','sales'], 'view_quotes', array['manager','sales'], false),
    ('jilco_contracts_archive', array['view_contracts'], array['manager','sales','accountant'], 'view_contracts', array['manager','sales','accountant'], false),
    ('jilco_invoices_archive', array['view_invoices'], array['manager','accountant'], 'view_invoices', array['manager','accountant'], false),
    ('jilco_receipts_archive', array['view_receipts'], array['manager','accountant'], 'view_receipts', array['manager','accountant'], false),
    ('jilco_warranties_archive', array['view_warranties'], array['manager','sales'], 'view_warranties', array['manager','sales'], false),
    ('jilco_specs_db', array['view_specs_manager','view_quotes','view_calculator'], array['manager','sales'], 'view_specs_manager', array['manager'], true),
    ('jilco_smart_elevators', array['view_smart_elevator'], array['manager','sales'], 'view_smart_elevator', array['manager','sales'], false),
    ('jilco_calculator_prices_v6', array['view_calculator'], array['manager','sales'], 'view_calculator', array['manager','sales'], false),
    ('jilco_expenses_archive', array['view_expenses'], array['manager','accountant'], 'view_expenses', array['manager','accountant'], false),
    ('jilco_claims_archive', array['view_claims'], array['manager','accountant'], 'view_claims', array['manager','accountant'], false),
    ('jilco_purchase_invoices', array['view_purchases'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
    ('jilco_supplier_payments', array['view_purchases'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
    ('jilco_suppliers', array['view_purchases'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
    ('jilco_supplier_products', array['view_purchases','view_inventory'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
    ('jilco_inventory_transactions', array['view_inventory'], array['manager','accountant'], 'view_inventory', array['manager','accountant'], false),
    ('jilco_tax_notes', array['view_invoices'], array['manager','accountant'], 'view_invoices', array['manager','accountant'], false),
    ('jilco_documents', array['view_documents'], array['manager','accountant','technician'], 'view_documents', array['manager','accountant'], false),
    ('jilco_projects', array['view_projects'], array['manager','accountant','technician'], 'view_projects', array['manager','accountant'], false),
    ('jilco_phases', array['view_projects'], array['manager','accountant','technician'], 'view_projects', array['manager','accountant'], false),
    ('subcontractors', array['view_subcontracts'], array['manager','accountant'], 'view_subcontracts', array['manager','accountant'], false),
    ('subcontracts', array['view_subcontracts'], array['manager','accountant'], 'view_subcontracts', array['manager','accountant'], false),
    ('jilco_hr_employees', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_commissions', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_payrolls', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_payments', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_loans', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_attendance', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_leaves', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_maintenance_assets', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_schedule', array['manager','technician'], true),
    ('jilco_maintenance_contracts', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_schedule', array['manager','technician'], true),
    ('jilco_maintenance_tickets', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_tickets', array['manager','technician'], true),
    ('jilco_maintenance_ticket_events', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_tickets', array['manager','technician'], true),
    ('jilco_maintenance_visits', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_schedule', array['manager','technician'], true),
    ('jilco_maintenance_appointments', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_schedule', array['manager','technician'], true),
    ('jilco_maintenance_part_usages', array['view_maintenance','manage_maintenance_parts'], array['manager','accountant','technician'], 'manage_maintenance_parts', array['manager','accountant','technician'], true)
  ) as t(collection, sel_perms, sel_roles, write_perm, write_roles, delete_records)
$$;
revoke all on function public.gov_collection_matrix() from public, anon;
grant execute on function public.gov_collection_matrix() to authenticated;

create or replace function public.allowed_gov_collections(p_op text)
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(m.collection), '{}'::text[])
  from public.gov_collection_matrix() m
  where case p_op
    when 'select' then public.has_any_app_permission(m.sel_perms, m.sel_roles)
    when 'delete' then public.has_app_permission(m.write_perm, m.write_roles)
      and (not m.delete_records
           or public.has_app_permission('delete_records', array['manager']))
    else public.has_app_permission(m.write_perm, m.write_roles)
  end
$$;
revoke all on function public.allowed_gov_collections(text) from public, anon;
grant execute on function public.allowed_gov_collections(text) to authenticated;

-- Known collections = matrix + bank/approvals (own policy) . Anything else
-- is denied for authenticated users instead of inheriting company access.
drop policy if exists gov_b_collection_select on public.jilco_realtime_data;
create policy gov_b_collection_select
  on public.jilco_realtime_data as restrictive for select to authenticated
  using (
    collection in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
    or collection = any ((select public.allowed_gov_collections('select'))::text[])
  );
drop policy if exists gov_b_collection_insert on public.jilco_realtime_data;
create policy gov_b_collection_insert
  on public.jilco_realtime_data as restrictive for insert to authenticated
  with check (
    collection in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
    or collection = any ((select public.allowed_gov_collections('insert'))::text[])
  );
drop policy if exists gov_b_collection_update on public.jilco_realtime_data;
create policy gov_b_collection_update
  on public.jilco_realtime_data as restrictive for update to authenticated
  using (
    collection in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
    or collection = any ((select public.allowed_gov_collections('update'))::text[])
  )
  with check (
    collection in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
    or collection = any ((select public.allowed_gov_collections('update'))::text[])
  );
drop policy if exists gov_b_collection_delete on public.jilco_realtime_data;
create policy gov_b_collection_delete
  on public.jilco_realtime_data as restrictive for delete to authenticated
  using (
    collection in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
    or collection = any ((select public.allowed_gov_collections('delete'))::text[])
  );

-- ---------------------------------------------------------------------------
-- B-19 grants: anon gets nothing; authenticated keeps CRUD behind RLS but
-- loses TRUNCATE/REFERENCES/TRIGGER; future objects are not born open.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select c.relname as tbl
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p')
  loop
    execute format('revoke all on public.%I from anon', r.tbl);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', r.tbl);
  end loop;
end
$$;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    begin
      execute 'alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated';
      execute 'alter default privileges for role supabase_admin in schema public revoke all on sequences from anon, authenticated';
      execute 'alter default privileges for role supabase_admin in schema public revoke execute on functions from anon, authenticated';
    exception when insufficient_privilege then
      raise notice 'supabase_admin default privileges unchanged (needs platform role); revoke manually in dashboard SQL as postgres';
    end;
  end if;
end
$$;

-- Trigger functions are never callable API surface.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end
$$;

commit;
