import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const migration = readFileSync(
  new URL('../supabase/migrations/20270102090000_project_finance_links.sql', import.meta.url),
  'utf8',
);
const company = '10000000-0000-0000-0000-000000000001';
const otherCompany = '10000000-0000-0000-0000-000000000002';
const manager = '20000000-0000-0000-0000-000000000001';
const tech = '20000000-0000-0000-0000-000000000002';
const otherTech = '20000000-0000-0000-0000-000000000003';

await db.exec(`
  create role anon;
  create role authenticated;
  create schema auth;
  create schema field_private;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create table public.app_users(
    id uuid primary key, company_id uuid not null, role text not null, status text not null default 'active', custom_permissions text[]
  );
  create function field_private.office() returns boolean language sql stable security definer set search_path='' as
    $$ select exists(select from public.app_users where id=auth.uid() and status='active'
       and role in ('admin','manager','accountant','sales')) $$;
  create table public.customers(
    id uuid primary key, company_id uuid not null, legacy_id text
  );
  create table public.jilco_realtime_data(
    collection text not null, record_id text not null, data jsonb not null default '{}'::jsonb,
    company_id uuid, updated_at timestamptz not null default now(),
    primary key(collection, record_id)
  );
  create table public.invoices(
    id uuid primary key, company_id uuid not null, legacy_id text, number text
  );
  create table public.subcontracts(
    id uuid primary key, company_id uuid not null, project_legacy_id text
  );
  create schema storage;
  create table storage.objects(bucket_id text, name text);
  alter table public.app_users enable row level security;
  alter table public.jilco_realtime_data enable row level security;
  alter table public.invoices enable row level security;
  create policy app_users_self on public.app_users for select to authenticated
    using(id=(select auth.uid()));
  create policy tenant_records on public.jilco_realtime_data for all to authenticated
    using(company_id=(select company_id from public.app_users where id=(select auth.uid())))
    with check(company_id=(select company_id from public.app_users where id=(select auth.uid())));
  create policy field_isolation on public.jilco_realtime_data as restrictive for all to authenticated
    using((select field_private.office())) with check((select field_private.office()));
  create policy tenant_invoices on public.invoices for all to authenticated
    using(company_id=(select company_id from public.app_users where id=(select auth.uid())))
    with check(company_id=(select company_id from public.app_users where id=(select auth.uid())));
  grant usage on schema auth, field_private, storage to authenticated;
  grant execute on function auth.uid(), field_private.office() to authenticated;
  grant select on public.app_users to authenticated;
  grant select,insert,update,delete on public.jilco_realtime_data,public.invoices to authenticated;
  grant select on public.subcontracts, storage.objects to authenticated;
`);
await db.query(
  'insert into public.app_users(id,company_id,role) values ($1,$2,$3),($4,$2,$5),($6,$2,$5)',
  [manager, company, 'manager', tech, 'technician', otherTech],
);
await db.query(
  'insert into public.customers(id,company_id,legacy_id) values ($1,$2,$3),($4,$5,$6)',
  ['30000000-0000-0000-0000-000000000001', company, 'CUST-1',
   '30000000-0000-0000-0000-000000000002', otherCompany, 'CUST-OTHER'],
);
await db.exec(migration);
await db.exec(migration); // idempotent

async function asUser(userId, run) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [userId]);
  await db.exec('set role authenticated');
  try { return await run(); }
  finally { await db.exec('reset role'); }
}

const project = {
  id: 'PRJ-A', number: 'PRJ-2027-001', name: 'برج', clientName: 'عميل',
  customerId: 'CUST-1', managerId: manager, teamMemberIds: [tech],
  contractValueBeforeTax: 100000, contractTaxAmount: 15000, contractTotalValue: 115000,
  costBudget: { purchases: 10000, labor: 5000 }, targetMargin: 25,
  laborAllocations: [{ id: 'L1', employeeId: 'E1', month: '2027-01', days: 5, amount: 1000, paidAmount: 1000 }],
  activityLog: [{ id: 'A1', at: '2027-01-02T00:00:00Z', action: 'إنشاء المشروع' }],
  status: 'not_started',
};
await asUser(manager, async () => {
  await db.query(
    "insert into public.jilco_realtime_data(collection,record_id,data,company_id) values ('jilco_projects','PRJ-A',$1,$2),('jilco_projects','PRJ-B',$3,$2),('jilco_phases','PH-A',$4,$2),('jilco_phases','PH-B',$5,$2),('jilco_claims_archive','CL-A',$6,$2)",
    [JSON.stringify(project), company,
     JSON.stringify({ id: 'PRJ-B', number: 'PRJ-2027-002', name: 'آخر', status: 'not_started' }),
     JSON.stringify({ id: 'PH-A', projectId: 'PRJ-A', assignedTo: tech, status: 'not_started' }),
     JSON.stringify({ id: 'PH-B', projectId: 'PRJ-B', assignedTo: otherTech, status: 'not_started' }),
     JSON.stringify({ id: 'CL-A', projectId: 'PRJ-A', claimAmount: 1000 })],
  );
  await assert.rejects(
    db.query(
      "insert into public.jilco_realtime_data(collection,record_id,data,company_id) values ('jilco_projects','PRJ-DUP',$1,$2)",
      [JSON.stringify({ ...project, id: 'PRJ-DUP' }), company],
    ),
    /duplicate key|unique/i,
    'project number is unique per company',
  );
  await assert.rejects(
    db.query(
      "insert into public.jilco_realtime_data(collection,record_id,data,company_id) values ('jilco_projects','PRJ-BAD',$1,$2)",
      [JSON.stringify({ ...project, id: 'PRJ-BAD', number: 'PRJ-2027-003', contractTaxAmount: 1 }), company],
    ),
    /15%/,
  );
  await assert.rejects(
    db.query(
      "insert into public.jilco_realtime_data(collection,record_id,data,company_id) values ('jilco_projects','PRJ-BAD2',$1,$2)",
      [JSON.stringify({ ...project, id: 'PRJ-BAD2', number: 'PRJ-2027-004', customerId: 'CUST-OTHER' }), company],
    ),
    /عميل المشروع/,
  );
  await db.query(
    "insert into public.invoices(id,company_id,legacy_id,number,project_legacy_id,project_name) values ($1,$2,'INV-1','INV-1','PRJ-A','برج')",
    ['40000000-0000-0000-0000-000000000001', company],
  );
  await assert.rejects(
    db.query(
      "insert into public.invoices(id,company_id,legacy_id,number,project_legacy_id) values ($1,$2,'INV-2','INV-2','MISSING')",
      ['40000000-0000-0000-0000-000000000002', company],
    ),
    /المشروع المرتبط بالفاتورة/,
  );
  await assert.rejects(
    db.query('select public.delete_project_execution($1,$2::jsonb)', ['PRJ-A', JSON.stringify(project)]),
    /مرتبط بسجلات مالية/,
    'invoice-linked project cannot be deleted',
  );
});

await asUser(tech, async () => {
  const rows = (await db.query(
    "select collection,record_id from public.jilco_realtime_data order by collection,record_id",
  )).rows;
  assert.deepEqual(rows, [
    { collection: 'jilco_phases', record_id: 'PH-A' },
    { collection: 'jilco_projects', record_id: 'PRJ-A' },
  ], 'technician sees only assigned project/phase, not claims or other projects');
  const updated = await db.query(
    "update public.jilco_realtime_data set data=data || '{\"progressPercentage\":20}'::jsonb where collection='jilco_phases' and record_id='PH-A' returning record_id",
  );
  assert.equal(updated.rows.length, 1, 'technician can update assigned phase');
  const blocked = await db.query(
    "update public.jilco_realtime_data set data=data || '{\"progressPercentage\":20}'::jsonb where collection='jilco_phases' and record_id='PH-B' returning record_id",
  );
  assert.equal(blocked.rows.length, 0, 'technician cannot update another phase');
});

console.log('PASS: project finance migration links invoices, guards JSON/numbers, and isolates technicians');
