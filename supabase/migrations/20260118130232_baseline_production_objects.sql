-- Baseline for objects that existed in production before any migration
-- created them (load-test track C, 2027-01-02). Later migrations alter
-- these objects long before 20261011190000_prepare_current_project.sql
-- re-declares them with IF NOT EXISTS:
--   * public.jilco_realtime_data + its legacy permissive policy
--     (altered/dropped by 20260829190350_secure_hr_tenant_and_atomic_payroll)
--   * public.app_users.role (read by 20260829190350 payroll approval)
--   * relational subcontract_* tables (repaired by
--     20260906131547_repair_relational_subcontracts; column shape mirrors
--     tests/fixtures/subcontract-schema.json, the production snapshot)
--   * unique(certificate_id) on subcontract_payments and
--     unique(certificate_id, stage) on subcontract_approvals
--
-- Every statement is existence-guarded, so applying this file to the
-- existing production database (where all objects already exist, possibly
-- under newer policies) is a no-op: permissive legacy policies are only
-- created together with a table this migration itself creates, never
-- re-created on a pre-existing table. No rows are touched.

begin;

-- app_users.role ------------------------------------------------------------
alter table public.app_users
  add column if not exists role text not null default 'staff';

-- jilco_realtime_data -------------------------------------------------------
-- company_id is intentionally absent here: 20260829190350 adds it.
do $$
begin
  if to_regclass('public.jilco_realtime_data') is null then
    create table public.jilco_realtime_data (
      collection text not null,
      record_id text not null,
      data jsonb not null default '{}'::jsonb,
      updated_at timestamptz not null default now(),
      primary key (collection, record_id)
    );
    alter table public.jilco_realtime_data enable row level security;
    -- Legacy single-company policy; dropped by 20260829190350.
    create policy single_company_authenticated_access
      on public.jilco_realtime_data
      for all to authenticated using (true) with check (true);
    grant select, insert, update, delete
      on public.jilco_realtime_data to authenticated;
  end if;
end
$$;

-- Relational subcontract tables ---------------------------------------------
-- Definitions mirror 20261011190000_prepare_current_project.sql (which
-- re-declares them IF NOT EXISTS) so a from-empty rebuild reaches the
-- September repair migration with the production shape. The tenant policy
-- is the one prepare_current_project later drops/recreates; it is only
-- created when this migration creates the table.
do $$
declare
  t text;
  created text[] := '{}';
begin
  if to_regclass('public.subcontractors') is null then
    created := created || array['subcontractors'];
    create table public.subcontractors (
      id text primary key, company_id uuid not null references public.companies(id) on delete cascade,
      name text not null, contact_person text, phone text, email text, specialty text not null,
      national_id text, vat_number text, address text, bank_name text, bank_account_number text,
      notes text, rating smallint, classification text, qualification_status text not null default 'pending',
      commercial_registration_expiry date, insurance_expiry date, iban_verified boolean not null default false,
      safety_rating numeric, status text not null default 'active', created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  end if;

  if to_regclass('public.subcontracts') is null then
    created := created || array['subcontracts'];
    create table public.subcontracts (
      id text primary key, company_id uuid not null references public.companies(id) on delete cascade,
      number text not null, subcontractor_id text not null, project_legacy_id text, project_name text,
      contract_date date not null, total_amount numeric not null, scope_of_work text not null,
      start_date date not null, end_date date not null, status text not null default 'draft', notes text,
      progress_percentage numeric not null default 0, planned_progress numeric not null default 0,
      work_package text, site_location text, engineer_in_charge text, retention_percentage numeric not null default 0,
      advance_payment_amount numeric not null default 0, variation_orders_amount numeric not null default 0,
      deductions_amount numeric not null default 0, warranty_period_days integer not null default 0,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      linked_entity_type text not null default 'project', linked_contract_legacy_id text, linked_contract_number text
    );
  end if;

  if to_regclass('public.subcontract_certificates') is null then
    created := created || array['subcontract_certificates'];
    create table public.subcontract_certificates (
      id text primary key, company_id uuid not null references public.companies(id) on delete cascade,
      subcontract_id text not null, certificate_number text not null, description text not null, due_date date not null,
      period_from date, period_to date, progress_percentage numeric, gross_work_value numeric not null default 0,
      retention_amount numeric not null default 0, advance_recovery_amount numeric not null default 0,
      deductions_amount numeric not null default 0, vat_amount numeric not null default 0, net_payable numeric not null default 0,
      status text not null default 'pending', payment_method text, payment_date date, reference_number text, notes text,
      engineer_approved_at timestamptz, engineer_approved_by text, finance_approved_at timestamptz,
      finance_approved_by text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    );
  end if;

  if to_regclass('public.subcontract_payments') is null then
    created := created || array['subcontract_payments'];
    create table public.subcontract_payments (
      id text primary key, company_id uuid not null references public.companies(id) on delete cascade,
      certificate_id text not null, subcontract_id text not null, amount numeric not null,
      payment_method text not null, payment_date date not null, reference_number text, expense_record_id text,
      created_by uuid, created_at timestamptz not null default now()
    );
  end if;

  if to_regclass('public.subcontract_approvals') is null then
    created := created || array['subcontract_approvals'];
    create table public.subcontract_approvals (
      id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete cascade,
      certificate_id text not null, stage text not null, decision text not null default 'approved', approved_by uuid,
      approved_by_name text, notes text, approved_at timestamptz not null default now()
    );
  end if;

  if to_regclass('public.subcontract_variations') is null then
    created := created || array['subcontract_variations'];
    create table public.subcontract_variations (
      id text primary key, company_id uuid not null references public.companies(id) on delete cascade,
      subcontract_id text not null, number text not null, description text not null, amount numeric not null,
      status text not null default 'draft', approved_at timestamptz, created_at timestamptz not null default now()
    );
  end if;

  if to_regclass('public.subcontract_attachments') is null then
    created := created || array['subcontract_attachments'];
    create table public.subcontract_attachments (
      id text primary key, company_id uuid not null references public.companies(id) on delete cascade,
      subcontract_id text, subcontractor_id text, file_name text not null,
      bucket text not null default 'subcontract-documents', object_path text not null, mime_type text,
      size_bytes bigint, category text, uploaded_by uuid, created_at timestamptz not null default now()
    );
  end if;

  foreach t in array array[
    'subcontractors', 'subcontracts', 'subcontract_certificates',
    'subcontract_payments', 'subcontract_approvals',
    'subcontract_variations', 'subcontract_attachments'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t and policyname = 'tenant_access'
    ) and not exists (
      -- A pre-existing production table may carry its tenant policy under
      -- another name; never add a second permissive policy next to it.
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t
    ) then
      execute format(
        'create policy tenant_access on public.%I for all to authenticated '
        'using (company_id = (select company_id from public.app_users where id = (select auth.uid()))) '
        'with check (company_id = (select company_id from public.app_users where id = (select auth.uid())))', t);
    end if;
    -- Grants only for tables created here: on production, later
    -- migrations deliberately revoked some of these privileges.
    if t = any (created) then
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
      execute format('revoke all on public.%I from anon', t);
    end if;
  end loop;

  -- Uniques that exist in production but in no migration. Created only
  -- when the data already satisfies them, so production is never broken
  -- by pre-existing duplicates; a from-empty rebuild always gets them.
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and tablename = 'subcontract_payments'
      and indexdef ilike '%unique%certificate_id%'
  ) and not exists (
    select certificate_id from public.subcontract_payments
    group by certificate_id having count(*) > 1
  ) then
    create unique index subcontract_payments_certificate_id_key
      on public.subcontract_payments (certificate_id);
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and tablename = 'subcontract_approvals'
      and indexdef ilike '%unique%certificate_id%stage%'
  ) and not exists (
    select certificate_id, stage from public.subcontract_approvals
    group by certificate_id, stage having count(*) > 1
  ) then
    create unique index subcontract_approvals_certificate_stage_key
      on public.subcontract_approvals (certificate_id, stage);
  end if;
end
$$;

commit;
