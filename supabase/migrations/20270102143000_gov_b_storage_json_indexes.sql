-- Governance track B B-05/B-11/B-13/B-14/B-15: private storage with
-- limits, JSON shape guards, server-stamped versions, recoverable
-- deletes, FK indexes, duplicate-index cleanup, and reconciliation of
-- the live-only subcontract_payment_corrections table.
begin;

-- ---------------------------------------------------------------------------
-- B-05 reconciliation: table exists live but in no migration. Create it
-- for rebuilt databases (no-op live, where its real columns are kept);
-- verify live columns against docs/GOVERNANCE_TRACK_B.md before applying.
-- ---------------------------------------------------------------------------
create table if not exists public.subcontract_payment_corrections (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies(id) on delete cascade,
  subcontract_id text,
  payment_id text,
  amount numeric,
  reason text,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table public.subcontract_payment_corrections enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies
                 where schemaname = 'public'
                   and tablename = 'subcontract_payment_corrections'
                   and policyname = 'tenant_access') then
    create policy tenant_access on public.subcontract_payment_corrections
      for all to authenticated
      using (company_id = (select user_access_private.current_company()))
      with check (company_id = (select user_access_private.current_company()));
  end if;
end
$$;
-- Permission policies (same shape as other subcontract_* tables; the
-- dynamic loop in 20270102140000 ran before this table existed on a
-- rebuilt database, so add them explicitly).
drop policy if exists gov_b_perm_select on public.subcontract_payment_corrections;
create policy gov_b_perm_select on public.subcontract_payment_corrections
  as restrictive for select to authenticated
  using (public.has_app_permission('view_subcontracts', array['manager','accountant']));
drop policy if exists gov_b_perm_insert on public.subcontract_payment_corrections;
create policy gov_b_perm_insert on public.subcontract_payment_corrections
  as restrictive for insert to authenticated
  with check (public.has_app_permission('view_subcontracts', array['manager','accountant']));
drop policy if exists gov_b_perm_update on public.subcontract_payment_corrections;
create policy gov_b_perm_update on public.subcontract_payment_corrections
  as restrictive for update to authenticated
  using (public.has_app_permission('view_subcontracts', array['manager','accountant']))
  with check (public.has_app_permission('view_subcontracts', array['manager','accountant']));
drop policy if exists gov_b_perm_delete on public.subcontract_payment_corrections;
create policy gov_b_perm_delete on public.subcontract_payment_corrections
  as restrictive for delete to authenticated
  using (public.has_app_permission('view_subcontracts', array['manager','accountant']));
revoke all on public.subcontract_payment_corrections from anon;
grant select, insert, update, delete on public.subcontract_payment_corrections to authenticated;

-- ---------------------------------------------------------------------------
-- B-11 storage: no public buckets, size/type limits everywhere.
-- Existing jilco-assets objects at bucket root are moved under their
-- owner's company folder so company members (not the public) can read
-- logo/stamp through signed URLs. Check the object list before applying
-- (audit found 2 objects).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('jilco-assets', 'jilco-assets', false, 5242880,
   array['image/png','image/jpeg','image/webp','image/gif']),
  ('app-files', 'app-files', false, 10485760,
   array['application/pdf','image/png','image/jpeg','image/webp']),
  ('subcontract-documents', 'subcontract-documents', false, 10485760,
   array['application/pdf','image/png','image/jpeg','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- NEVER rename storage.objects rows with plain SQL: it moves metadata
-- only and orphans the physical file (signed URLs then 404). Object
-- moves must go through the Storage API. The original rename block
-- here broke the company logo/stamp; see
-- 20270102200000_realign_company_assets.sql for the repair.

drop policy if exists jilco_assets_company_select on storage.objects;
create policy jilco_assets_company_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'jilco-assets'
    and (
      owner_id::text = (select auth.uid())::text
      or (storage.foldername(name))[1] =
         (select user_access_private.current_company())::text
    )
  );
drop policy if exists jilco_assets_company_insert on storage.objects;
create policy jilco_assets_company_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'jilco-assets'
    and (storage.foldername(name))[1] =
        (select user_access_private.current_company())::text
    and public.has_app_permission('edit_company_settings', array['manager'])
  );
drop policy if exists jilco_assets_company_update on storage.objects;
create policy jilco_assets_company_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'jilco-assets'
    and (storage.foldername(name))[1] =
        (select user_access_private.current_company())::text
    and public.has_app_permission('edit_company_settings', array['manager'])
  )
  with check (
    bucket_id = 'jilco-assets'
    and (storage.foldername(name))[1] =
        (select user_access_private.current_company())::text
    and public.has_app_permission('edit_company_settings', array['manager'])
  );
drop policy if exists jilco_assets_company_delete on storage.objects;
create policy jilco_assets_company_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'jilco-assets'
    and (storage.foldername(name))[1] =
        (select user_access_private.current_company())::text
    and public.has_app_permission('edit_company_settings', array['manager'])
  );

-- ---------------------------------------------------------------------------
-- B-13/B-14 realtime JSON guard + server version stamp.
-- ---------------------------------------------------------------------------
alter table public.jilco_realtime_data
  add column if not exists version bigint not null default 1;

create or replace function public.guard_realtime_json_and_version()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_key text;
  v_val jsonb;
  v_amount numeric;
begin
  if new.collection in (
    'jilco_expenses_archive','jilco_claims_archive','jilco_purchase_invoices',
    'jilco_supplier_payments','jilco_invoices_archive','jilco_receipts_archive',
    'jilco_tax_notes','jilco_hr_payrolls','jilco_hr_payments',
    'jilco_bank_accounts','jilco_approvals')
  then
    if jsonb_typeof(new.data) <> 'object' then
      raise exception 'collection % requires a JSON object', new.collection
        using errcode = '23514';
    end if;
    if pg_column_size(new.data) > 4194304 then
      raise exception 'collection % record exceeds 4MB', new.collection
        using errcode = '23514';
    end if;
    for v_key, v_val in select * from jsonb_each(new.data) loop
      if v_key in ('amount','total','grandTotal','claimAmount','paidAmount',
                   'openingBalance','salary','netSalary','grossAmount')
         and jsonb_typeof(v_val) in ('number','string') then
        begin
          v_amount := (v_val #>> '{}')::numeric;
        exception when others then
          raise exception 'field % must be numeric in %', v_key, new.collection
            using errcode = '23514';
        end;
        if v_amount < 0 then
          raise exception 'field % must not be negative in %', v_key, new.collection
            using errcode = '23514';
        end if;
      end if;
    end loop;
  end if;

  -- Server-stamped optimistic-lock version; client timestamps are ignored.
  if tg_op = 'INSERT' then
    new.version := 1;
    new.updated_at := clock_timestamp();
  else
    new.version := coalesce(old.version, 1) + 1;
    new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 millisecond');
  end if;
  return new;
end
$$;
revoke all on function public.guard_realtime_json_and_version()
  from public, anon, authenticated;
drop trigger if exists gov_b_realtime_guard on public.jilco_realtime_data;
create trigger gov_b_realtime_guard
  before insert or update on public.jilco_realtime_data
  for each row execute function public.guard_realtime_json_and_version();

-- Server-stamp updated_at on relational tables that carry it.
create or replace function public.stamp_updated_at()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := greatest(clock_timestamp(),
                             coalesce(old.updated_at, '-infinity'::timestamptz)
                               + interval '1 millisecond');
  return new;
end
$$;
revoke all on function public.stamp_updated_at() from public, anon, authenticated;

do $$
declare r record;
begin
  for r in
    select c.relname as tbl
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
      and a.attname = 'updated_at' and not a.attisdropped
    where n.nspname = 'public' and c.relkind in ('r','p')
      and c.relname not in ('jilco_realtime_data','jilco_backups','activity_log')
  loop
    execute format('drop trigger if exists gov_b_stamp_updated_at on public.%I', r.tbl);
    execute format(
      'create trigger gov_b_stamp_updated_at before update on public.%I
       for each row execute function public.stamp_updated_at()', r.tbl);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- B-13 recoverable deletes: financial rows are archived before deletion
-- (admin-readable, retention-pruned). The UI delete behaviour is unchanged.
-- ---------------------------------------------------------------------------
create table if not exists public.deleted_records_archive (
  id uuid primary key default gen_random_uuid(),
  company_id uuid,
  table_name text not null,
  record_ref text,
  row_data jsonb not null,
  deleted_by uuid,
  deleted_at timestamptz not null default now()
);
create index if not exists deleted_records_archive_company_idx
  on public.deleted_records_archive (company_id, deleted_at desc);
alter table public.deleted_records_archive enable row level security;
drop policy if exists deleted_records_archive_admin_read on public.deleted_records_archive;
create policy deleted_records_archive_admin_read
  on public.deleted_records_archive for select to authenticated
  using (company_id = (select user_access_private.admin_company()));
revoke all on public.deleted_records_archive from public, anon, authenticated;
grant select on public.deleted_records_archive to authenticated;
grant all on public.deleted_records_archive to service_role;

create or replace function public.archive_deleted_row()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_old jsonb := to_jsonb(old);
begin
  insert into public.deleted_records_archive(
    company_id, table_name, record_ref, row_data, deleted_by)
  values (
    nullif(v_old->>'company_id', '')::uuid,
    tg_table_name,
    coalesce(v_old->>'record_id', v_old->>'legacy_id', v_old->>'number', v_old->>'id'),
    v_old,
    (select auth.uid()));
  return old;
exception when others then
  raise warning 'archive_deleted_row failed for %: %', tg_table_name, sqlerrm;
  return old;
end
$$;
revoke all on function public.archive_deleted_row() from public, anon, authenticated;

do $$
declare r record;
begin
  for r in
    select c.relname as tbl
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p')
      and c.relname in (
        'customers','quotes','invoices','receipts','contracts','expenses',
        'financial_claims','purchases','jilco_realtime_data')
  loop
    execute format('drop trigger if exists gov_b_archive_delete on public.%I', r.tbl);
    execute format(
      'create trigger gov_b_archive_delete before delete on public.%I
       for each row execute function public.archive_deleted_row()', r.tbl);
  end loop;
end
$$;

-- Company-scoped legacy_id uniqueness alongside the legacy global index
-- (removing the global index needs the client/RPC onConflict refactor;
-- see docs/GOVERNANCE_TRACK_B.md). Skips tables with existing duplicates.
do $$
declare r record;
begin
  for r in
    select c.relname as tbl
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p')
      and exists (select 1 from pg_attribute a
                  where a.attrelid = c.oid and a.attname = 'legacy_id' and not a.attisdropped)
      and exists (select 1 from pg_attribute a
                  where a.attrelid = c.oid and a.attname = 'company_id' and not a.attisdropped)
  loop
    begin
      execute format(
        'create unique index if not exists %I on public.%I (company_id, legacy_id)
         where company_id is not null and legacy_id is not null',
        r.tbl || '_company_legacy_key', r.tbl);
    exception when others then
      raise notice 'skipped company legacy index for %: %', r.tbl, sqlerrm;
    end;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- B-15 FK indexes (leading column) + exact-duplicate index cleanup.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select distinct
      c.relname as tbl,
      a.attname as col
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum = con.conkey[1]
    where con.contype = 'f' and n.nspname = 'public'
      and not exists (
        select 1 from pg_index i
        where i.indrelid = c.oid and i.indisvalid
          and i.indkey[0] = con.conkey[1])
  loop
    execute format('create index if not exists %I on public.%I (%I)',
                   'gov_b_fk_' || r.tbl || '_' || r.col, r.tbl, r.col);
  end loop;
end
$$;

do $$
declare r record;
begin
  -- Drop a non-constraint index only when an identical index (same table,
  -- columns, uniqueness, predicate) backed by a constraint also exists.
  for r in
    select idx.indexrelid::regclass::text as idx_name
    from pg_index idx
    join pg_class c on c.oid = idx.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and not idx.indisprimary
      and not exists (select 1 from pg_constraint con
                      where con.conindid = idx.indexrelid)
      and exists (
        select 1 from pg_index other
        join pg_constraint con on con.conindid = other.indexrelid
        where other.indrelid = idx.indrelid
          and other.indexrelid <> idx.indexrelid
          and other.indkey = idx.indkey
          and other.indisunique = idx.indisunique
          and coalesce(pg_get_expr(other.indpred, other.indrelid), '')
              = coalesce(pg_get_expr(idx.indpred, idx.indrelid), ''))
  loop
    execute format('drop index if exists %s', r.idx_name);
  end loop;
end
$$;

-- Extend retention pruning with the deleted-records archive (180 days).
create or replace function public.prune_retention_logs()
returns table(area text, deleted bigint)
language plpgsql security definer set search_path = ''
as $$
declare v_n bigint;
begin
  delete from public.finance_login_otp_challenges
  where coalesce(consumed_at, expires_at) < now() - interval '30 days';
  get diagnostics v_n = row_count;
  area := 'otp_challenges'; deleted := v_n; return next;

  delete from public.finance_login_otp_events
  where created_at < now() - interval '180 days';
  get diagnostics v_n = row_count;
  area := 'otp_events'; deleted := v_n; return next;

  delete from public.whatsapp_document_sends
  where created_at < now() - interval '180 days';
  get diagnostics v_n = row_count;
  area := 'whatsapp_sends'; deleted := v_n; return next;

  delete from public.deleted_records_archive
  where deleted_at < now() - interval '180 days';
  get diagnostics v_n = row_count;
  area := 'deleted_archive'; deleted := v_n; return next;

  delete from public.activity_log
  where created_at < now() - interval '5 years';
  get diagnostics v_n = row_count;
  area := 'activity_log'; deleted := v_n; return next;
end
$$;
revoke all on function public.prune_retention_logs() from public, anon, authenticated;
grant execute on function public.prune_retention_logs() to service_role;

commit;
