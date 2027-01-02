-- Load-test track C fixes (2027-01-02): RLS recursion, API permissions
-- matching the UI, accountant approvals, closed-period reopening, and
-- policy-cost reduction on jilco_realtime_data. Additive/idempotent;
-- no production rows are deleted. The realtime primary-key change is in
-- the following migration so a data blocker there cannot block these
-- security fixes.
begin;

-- ---------------------------------------------------------------------------
-- 1) Break the app_users <-> user_roles RLS cycle.
--    The init migration's "Admins can manage company data" policy on
--    app_users joins user_roles, whose policies subquery app_users, so
--    every authenticated query that touches app_users (directly or via
--    any tenant policy) failed with infinite recursion on a database
--    rebuilt from migrations. Replace all three init admin policies with
--    equivalents backed by the existing security-definer helper
--    user_access_private.admin_company() (no RLS re-entry).
--    app_users needs no replacement: app_users_self_read +
--    managed_admin_read already cover self/admin reads, and writes are
--    revoked from authenticated (managed via the server function).
-- ---------------------------------------------------------------------------
drop policy if exists "Admins can manage company data" on public.app_users;
drop policy if exists "Admins can manage company data" on public.companies;
drop policy if exists "Admins can manage company data" on public.company_profiles;

drop policy if exists companies_admin_manage on public.companies;
create policy companies_admin_manage on public.companies
  for all to authenticated
  using (id = (select user_access_private.admin_company()))
  with check (id = (select user_access_private.admin_company()));

drop policy if exists company_profiles_admin_manage on public.company_profiles;
create policy company_profiles_admin_manage on public.company_profiles
  for all to authenticated
  using (id = (select user_access_private.admin_company()))
  with check (id = (select user_access_private.admin_company()));

-- user_roles policies also subquery app_users; rewrite them on the same
-- definer helpers so no policy in the chain re-enters RLS.
create or replace function user_access_private.current_company()
returns uuid
language sql stable security definer set search_path = ''
as $$
  select company_id from public.app_users
  where id = (select auth.uid()) and status = 'active'
$$;
revoke all on function user_access_private.current_company() from public;
grant execute on function user_access_private.current_company() to authenticated;

drop policy if exists "Users can read company role assignments" on public.user_roles;
create policy "Users can read company role assignments"
  on public.user_roles for select to authenticated
  using (
    user_id = (select auth.uid())
    or company_id = (select user_access_private.current_company())
  );

drop policy if exists "Company admins can add role assignments" on public.user_roles;
create policy "Company admins can add role assignments"
  on public.user_roles for insert to authenticated
  with check (company_id = (select user_access_private.admin_company()));

drop policy if exists "Company admins can update role assignments" on public.user_roles;
create policy "Company admins can update role assignments"
  on public.user_roles for update to authenticated
  using (company_id = (select user_access_private.admin_company()))
  with check (company_id = (select user_access_private.admin_company()));

drop policy if exists "Company admins can delete role assignments" on public.user_roles;
create policy "Company admins can delete role assignments"
  on public.user_roles for delete to authenticated
  using (company_id = (select user_access_private.admin_company()));

-- ---------------------------------------------------------------------------
-- 2) Permission helper mirroring the UI (types.ts ROLE_PERMISSIONS +
--    AuthContext.hasPermission): admin has everything; an explicit
--    custom_permissions list replaces role defaults; otherwise the
--    role defaults passed by the caller apply.
-- ---------------------------------------------------------------------------
create or replace function public.has_app_permission(
  p_permission text,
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
             then p_permission = any (au.custom_permissions)
             else au.role = any (p_default_roles)
           end
      )
  )
$$;
revoke all on function public.has_app_permission(text, text[]) from public, anon;
grant execute on function public.has_app_permission(text, text[]) to authenticated;

-- Preserve existing access for users whose custom_permissions were saved
-- before the new bank/approval permissions existed: managers already had
-- RLS access to bank/approval collections by role, and accountants are
-- approvers by design (APPROVER_ROLES, default limit 10000) who also need
-- bank accounts to link receipts/expenses. Sales/technician custom lists
-- are deliberately untouched: view_manager_dashboard alone must no longer
-- open banks/approvals/limits.
update public.app_users
set custom_permissions = (
  select array_agg(distinct p)
  from unnest(custom_permissions || array['view_bank_accounts', 'view_approvals']) as p
)
where role = 'manager' and custom_permissions is not null
  and not (custom_permissions @> array['view_bank_accounts', 'view_approvals']);

update public.app_users
set custom_permissions = (
  select array_agg(distinct p)
  from unnest(custom_permissions
    || array['view_bank_accounts', 'view_approvals', 'approve_payments']) as p
)
where role = 'accountant' and custom_permissions is not null
  and not (custom_permissions @> array['view_bank_accounts', 'view_approvals', 'approve_payments']);

-- ---------------------------------------------------------------------------
-- 3) Manager collections: split bank vs approval access, admit the
--    accountant (approval within the server-side limit already enforced
--    by guard_manager_dashboard_fields), and stop view_manager_dashboard
--    from opening banks/approvals/limits on its own. Writes stay guarded
--    by the existing triggers (bank admin/manager, settings admin,
--    approvals approver-role + limit + immutability).
-- ---------------------------------------------------------------------------
create or replace function public.can_access_manager_collection(
  p_company_id uuid,
  p_collection text
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.status = 'active'
      and au.company_id = p_company_id
      and (
        au.role = 'admin'
        or case when au.custom_permissions is not null
             then (case p_collection
                     when 'jilco_bank_accounts' then 'view_bank_accounts'
                     else 'view_approvals'
                   end) = any (au.custom_permissions)
             else au.role in ('manager', 'accountant')
           end
      )
  )
$$;
revoke all on function public.can_access_manager_collection(uuid, text) from public, anon;
grant execute on function public.can_access_manager_collection(uuid, text) to authenticated;

-- Keep the old one-argument signature working for any external caller,
-- with the new semantics (bank-level access).
create or replace function public.can_access_manager_collection(p_company_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.can_access_manager_collection(p_company_id, 'jilco_bank_accounts')
$$;
revoke all on function public.can_access_manager_collection(uuid) from public, anon;
grant execute on function public.can_access_manager_collection(uuid) to authenticated;

drop policy if exists manager_collections_isolation on public.jilco_realtime_data;
create policy manager_collections_isolation
on public.jilco_realtime_data as restrictive
for all to authenticated
using (
  collection not in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
  or public.can_access_manager_collection(company_id, collection)
)
with check (
  collection not in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
  or public.can_access_manager_collection(company_id, collection)
);

-- ---------------------------------------------------------------------------
-- 4) Finance/project collections in the JSON store follow UI permissions.
--    One restrictive policy per operation; the allowed-collection list is
--    computed once per query (InitPlan) instead of per row. Collections
--    not listed keep their existing policies. Technician project access
--    stays narrowed to assigned work by field_isolation_select.
-- ---------------------------------------------------------------------------
create or replace function public.allowed_restricted_collections()
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(c.collection), '{}'::text[])
  from (values
    ('jilco_expenses_archive',    'view_expenses',    array['manager', 'accountant']),
    ('jilco_claims_archive',      'view_claims',      array['manager', 'accountant']),
    ('jilco_purchase_invoices',   'view_purchases',   array['manager', 'accountant']),
    ('jilco_supplier_payments',   'view_purchases',   array['manager', 'accountant']),
    ('jilco_suppliers',           'view_purchases',   array['manager', 'accountant']),
    ('jilco_supplier_products',   'view_purchases',   array['manager', 'accountant']),
    ('subcontractors',            'view_subcontracts', array['manager', 'accountant']),
    ('subcontracts',              'view_subcontracts', array['manager', 'accountant']),
    ('jilco_tax_notes',           'view_invoices',    array['manager', 'accountant']),
    ('jilco_inventory_transactions', 'view_inventory', array['manager', 'accountant']),
    ('jilco_documents',           'view_documents',   array['manager', 'accountant', 'technician']),
    ('jilco_projects',            'view_projects',    array['manager', 'accountant', 'technician']),
    ('jilco_phases',              'view_projects',    array['manager', 'accountant', 'technician'])
  ) as c(collection, permission, default_roles)
  where public.has_app_permission(c.permission, c.default_roles)
$$;
revoke all on function public.allowed_restricted_collections() from public, anon;
grant execute on function public.allowed_restricted_collections() to authenticated;

-- The literal list below must match allowed_restricted_collections().
drop policy if exists finance_collections_role_select on public.jilco_realtime_data;
create policy finance_collections_role_select
on public.jilco_realtime_data as restrictive
for select to authenticated
using (
  collection not in (
    'jilco_expenses_archive', 'jilco_claims_archive', 'jilco_purchase_invoices',
    'jilco_supplier_payments', 'jilco_suppliers', 'jilco_supplier_products',
    'subcontractors', 'subcontracts', 'jilco_tax_notes',
    'jilco_inventory_transactions', 'jilco_documents',
    'jilco_projects', 'jilco_phases'
  )
  or collection = any ((select public.allowed_restricted_collections())::text[])
);

drop policy if exists finance_collections_role_insert on public.jilco_realtime_data;
create policy finance_collections_role_insert
on public.jilco_realtime_data as restrictive
for insert to authenticated
with check (
  collection not in (
    'jilco_expenses_archive', 'jilco_claims_archive', 'jilco_purchase_invoices',
    'jilco_supplier_payments', 'jilco_suppliers', 'jilco_supplier_products',
    'subcontractors', 'subcontracts', 'jilco_tax_notes',
    'jilco_inventory_transactions', 'jilco_documents',
    'jilco_projects', 'jilco_phases'
  )
  or collection = any ((select public.allowed_restricted_collections())::text[])
);

drop policy if exists finance_collections_role_update on public.jilco_realtime_data;
create policy finance_collections_role_update
on public.jilco_realtime_data as restrictive
for update to authenticated
using (
  collection not in (
    'jilco_expenses_archive', 'jilco_claims_archive', 'jilco_purchase_invoices',
    'jilco_supplier_payments', 'jilco_suppliers', 'jilco_supplier_products',
    'subcontractors', 'subcontracts', 'jilco_tax_notes',
    'jilco_inventory_transactions', 'jilco_documents',
    'jilco_projects', 'jilco_phases'
  )
  or collection = any ((select public.allowed_restricted_collections())::text[])
)
with check (
  collection not in (
    'jilco_expenses_archive', 'jilco_claims_archive', 'jilco_purchase_invoices',
    'jilco_supplier_payments', 'jilco_suppliers', 'jilco_supplier_products',
    'subcontractors', 'subcontracts', 'jilco_tax_notes',
    'jilco_inventory_transactions', 'jilco_documents',
    'jilco_projects', 'jilco_phases'
  )
  or collection = any ((select public.allowed_restricted_collections())::text[])
);

drop policy if exists finance_collections_role_delete on public.jilco_realtime_data;
create policy finance_collections_role_delete
on public.jilco_realtime_data as restrictive
for delete to authenticated
using (
  collection not in (
    'jilco_expenses_archive', 'jilco_claims_archive', 'jilco_purchase_invoices',
    'jilco_supplier_payments', 'jilco_suppliers', 'jilco_supplier_products',
    'subcontractors', 'subcontracts', 'jilco_tax_notes',
    'jilco_inventory_transactions', 'jilco_documents',
    'jilco_projects', 'jilco_phases'
  )
  or collection = any ((select public.allowed_restricted_collections())::text[])
);

-- Invoices: reads follow view_invoices (sales no longer sees every
-- invoice through the API). Writes keep the existing finance-role
-- restrictive policies so receipt/invoice recalculation RPCs are
-- unaffected by a custom permission list.
drop policy if exists invoices_view_permission_select on public.invoices;
create policy invoices_view_permission_select
on public.invoices as restrictive
for select to authenticated
using (public.has_app_permission('view_invoices', array['manager', 'accountant']));

-- ---------------------------------------------------------------------------
-- 5) Policy-cost reduction: the four permissive policies from
--    20260829190350 (non-HR collections readable/writable across
--    companies) are superseded by jilco_realtime_company_access
--    (20261011190000, same-company for all operations). Dropping them
--    removes a permissive branch from every realtime query and closes
--    the cross-company hole; HR/maintenance/manager restrictive
--    policies are unchanged. Legacy rows with no company are backfilled
--    only when exactly one company exists (unambiguous ownership);
--    otherwise they stay untouched and invisible to authenticated users
--    until ownership is resolved (service role still sees them).
-- ---------------------------------------------------------------------------
do $$
declare
  v_company_id uuid;
begin
  if (select count(*) from public.companies) = 1 then
    select id into v_company_id from public.companies;
    update public.jilco_realtime_data
       set company_id = v_company_id
     where company_id is null;
  end if;
end
$$;

drop policy if exists jilco_realtime_data_select on public.jilco_realtime_data;
drop policy if exists jilco_realtime_data_insert on public.jilco_realtime_data;
drop policy if exists jilco_realtime_data_update on public.jilco_realtime_data;
drop policy if exists jilco_realtime_data_delete on public.jilco_realtime_data;

-- ---------------------------------------------------------------------------
-- 6) Closed accounting periods: reopening is admin-only and audited.
--    Closing stamps closed_by/closed_at from the caller (spoof-proof);
--    any update/delete of a closed period requires an active admin of
--    the same company. System/service writes (no auth.uid) are allowed
--    and leave the actor columns as provided/null.
-- ---------------------------------------------------------------------------
alter table public.accounting_periods
  add column if not exists reopened_by uuid,
  add column if not exists reopened_at timestamptz;

create or replace function public.guard_accounting_period_close()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
begin
  if v_uid is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  select au.role into v_role
  from public.app_users au
  where au.id = v_uid and au.status = 'active'
    and au.company_id = coalesce(new.company_id, old.company_id);

  if tg_op = 'INSERT' then
    if new.status = 'closed' then
      if coalesce(v_role, '') <> 'admin' then
        raise exception 'Only an admin may create a closed accounting period'
          using errcode = '42501';
      end if;
      new.closed_by := v_uid;
      new.closed_at := now();
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.status = 'closed' and coalesce(v_role, '') <> 'admin' then
      raise exception 'Only an admin may delete a closed accounting period'
        using errcode = '42501';
    end if;
    return old;
  end if;

  -- UPDATE
  if old.status = 'closed' then
    if coalesce(v_role, '') <> 'admin' then
      raise exception 'Only an admin may modify or reopen a closed accounting period'
        using errcode = '42501';
    end if;
    if new.status = 'open' then
      new.reopened_by := v_uid;
      new.reopened_at := now();
      -- closed_by/closed_at keep the original closing audit trail.
      new.closed_by := old.closed_by;
      new.closed_at := old.closed_at;
    end if;
  elsif new.status = 'closed' then
    new.closed_by := v_uid;
    new.closed_at := now();
  end if;
  return new;
end
$$;
revoke all on function public.guard_accounting_period_close() from public, anon, authenticated;

drop trigger if exists guard_accounting_period_close on public.accounting_periods;
create trigger guard_accounting_period_close
before insert or update or delete on public.accounting_periods
for each row execute function public.guard_accounting_period_close();

-- ---------------------------------------------------------------------------
-- 7) Invoice-creation cost: journal validation sums entry lines by
--    journal on every posting, but accounting_entry_lines had only its
--    PK. Index the lookup; also index realtime collection scans by
--    company (loadCollection shape) ahead of the PK change.
-- ---------------------------------------------------------------------------
create index if not exists accounting_entry_lines_company_journal_idx
  on public.accounting_entry_lines (company_id, journal_id);
create index if not exists jilco_realtime_data_collection_company_idx
  on public.jilco_realtime_data (collection, company_id, record_id);

commit;
