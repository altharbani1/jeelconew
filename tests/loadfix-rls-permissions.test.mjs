// Load-test track C regression tests (2027-01-02): from-empty migration
// rebuild, app_users/user_roles RLS cycle, role permission matrix,
// accountant approvals, closed-period reopening, and the company-scoped
// realtime key. Isolated PGlite only; Supabase platform stubs are the
// only non-repository objects.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema storage; create schema extensions;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb,
  encrypted_password text, raw_app_meta_data jsonb default '{}'::jsonb, phone text, banned_until timestamptz,
  last_sign_in_at timestamptz, email_confirmed_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
  name text, owner uuid, owner_id uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name,'/'),1)-1,0)] $$;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated;
grant select on storage.buckets to anon, authenticated;
create publication supabase_realtime;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create function public.rls_auto_enable() returns event_trigger language plpgsql as $$ begin end $$;
`);

const migDir = new URL('../supabase/migrations/', import.meta.url);
const files = readdirSync(migDir).filter(f => f.endsWith('.sql')).sort();
const apply = async f => {
  try {
    await db.exec(readFileSync(new URL(f, migDir), 'utf8'));
  } catch (e) {
    throw new Error(`migration ${f} failed on empty PGlite: ${e.message}`);
  }
};
const splitAt = files.findIndex(f => f.includes('loadfix_rls_permissions'));
assert.ok(splitAt > 0, 'loadfix migration present');
for (const f of files.slice(0, splitAt)) await apply(f);

const A = '10000000-0000-0000-0000-00000000000a';
const B = '10000000-0000-0000-0000-00000000000b';
const U = {
  admin: '20000000-0000-0000-0000-000000000001',
  manager: '20000000-0000-0000-0000-000000000002',
  accountant: '20000000-0000-0000-0000-000000000003',
  sales: '20000000-0000-0000-0000-000000000004',
  technician: '20000000-0000-0000-0000-000000000005',
  inactiveAdmin: '20000000-0000-0000-0000-000000000006',
  salesDash: '20000000-0000-0000-0000-000000000007',
  adminB: '20000000-0000-0000-0000-000000000008',
  managerCustom: '20000000-0000-0000-0000-000000000009',
  accountantCustom: '20000000-0000-0000-0000-000000000010',
  salesBank: '20000000-0000-0000-0000-000000000011',
};
await db.query(`insert into public.companies(id,name) values($1,'Company A'),($2,'Company B')`, [A, B]);
const defs = [
  [U.admin, A, 'admin', 'active', null],
  [U.manager, A, 'manager', 'active', null],
  [U.accountant, A, 'accountant', 'active', null],
  [U.sales, A, 'sales', 'active', null],
  [U.technician, A, 'technician', 'active', null],
  [U.inactiveAdmin, A, 'admin', 'inactive', null],
  [U.salesDash, A, 'sales', 'active', ['view_dashboard', 'view_manager_dashboard']],
  [U.adminB, B, 'admin', 'active', null],
  // Custom lists saved before view_bank_accounts/view_approvals existed.
  [U.managerCustom, A, 'manager', 'active', ['view_dashboard', 'view_manager_dashboard']],
  [U.accountantCustom, A, 'accountant', 'active', ['view_invoices']],
  [U.salesBank, A, 'sales', 'active', ['view_bank_accounts', 'view_approvals']],
];
for (const [id, co, role, status, perms] of defs) {
  await db.query(`insert into auth.users(id,email) values($1,$2)`, [id, `${id.slice(-3)}@test.local`]);
  await db.query(
    `insert into public.app_users(id,company_id,full_name,email,role,status,custom_permissions)
     values($1,$2,$3,$4,$5,$6,$7)`,
    [id, co, role, `${id.slice(-3)}@test.local`, role, status, perms]);
}

// Apply the loadfix migrations on top of existing users/data.
for (const f of files.slice(splitAt)) await apply(f);

const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const count = async (sql, p = []) => Number((await one(sql, p)).n);
async function asUser(id) {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id || '']);
  await db.exec(id ? 'set role authenticated' : 'set role anon');
}
async function asSuper() {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub','',false)`);
}
async function rejects(label, fn, pattern) {
  await assert.rejects(fn, pattern, label);
}

// Custom-permission backfill: manager/accountant keep/gain bank+approval
// access; sales with only the dashboard permission does not.
await asSuper();
for (const [uid, should] of [[U.managerCustom, true], [U.accountantCustom, true], [U.salesDash, false]]) {
  const { custom_permissions: perms } = await one(
    `select custom_permissions from public.app_users where id=$1`, [uid]);
  assert.equal(perms.includes('view_bank_accounts'), should, `backfill bank ${uid}`);
  assert.equal(perms.includes('view_approvals'), should, `backfill approvals ${uid}`);
}

// Seed company A data as admin.
await asUser(U.admin);
await db.query(`insert into public.accounting_periods(id,company_id,period_start,period_end,status) values
  ('period-2026-a',$1,'2026-01-01','2026-12-31','open'),
  ('period-2027-a',$1,'2027-01-01','2027-12-31','open')`, [A]);
const seed = (collection, id, data) => db.query(
  `insert into public.jilco_realtime_data(collection,record_id,company_id,data) values($1,$2,$3,$4)`,
  [collection, id, A, JSON.stringify({ id, ...data })]);
await seed('jilco_expenses_archive', 'EXP-1', { amount: 500, date: '2027-01-05' });
await seed('jilco_projects', 'PRJ-1', { number: 'PRJ-2027-001', name: 'Project', status: 'in_progress' });
await seed('jilco_claims_archive', 'CLM-1', { number: 'CLM-1', claimAmount: 100, status: 'pending' });
await seed('jilco_suppliers', 'SUP-1', { name: 'Supplier' });
await seed('jilco_purchase_invoices', 'PINV-1', {
  supplierId: 'SUP-1', status: 'approved',
  items: [{ quantity: 1, unitPrice: 700, total: 700 }],
});
await seed('jilco_hr_employees', 'EMP-1', { name: 'Employee', salary: 5000, status: 'active' });
await seed('jilco_bank_accounts', 'BANK-1', { name: 'Main', type: 'bank', status: 'active', openingBalance: 1000 });
await db.query(`insert into public.jilco_realtime_data(collection,record_id,company_id,data)
  values('jilco_approval_settings','default',$1,$2)`,
  [A, JSON.stringify({ id: 'default', limits: { manager: 50000, accountant: 10000 } })]);
await db.query(`insert into public.customers(company_id,legacy_id,full_name) values($1,'CUST-1','Customer')`, [A]);
await db.query(`insert into public.quotes(company_id,legacy_id,number,date,customer_name,total)
  values($1,'Q-1','Q-2027-001','2027-01-05','Customer',2000)`, [A]);
const invNum = (await one(`select public.reserve_invoice_number(2027) n`)).n;
await db.query(`insert into public.invoices(company_id,legacy_id,number,date,customer_name,customer_legacy_id,items,discount_amount,is_tax_inclusive,status)
  values($1,'INV-1',$2,'2027-01-05','Customer','CUST-1',
  '[{"description":"x","quantity":1,"unitPrice":1000,"discount":0,"total":1000}]',0,false,'sent')`, [A, invNum]);

// No RLS recursion for any role on the identity tables.
for (const [label, uid] of Object.entries(U)) {
  await asUser(uid);
  await db.query(`select count(*) from public.app_users`);
  await db.query(`select count(*) from public.user_roles`);
  await db.query(`select count(*) from public.companies`);
  assert.ok(true, `no recursion ${label}`);
}

// Role matrix: [expenses, projects, invoices, bank, approvalsSettings, hr]
const matrix = {
  admin:      [1, 1, 1, 1, 1, 1],
  manager:    [1, 1, 1, 1, 1, 1],
  accountant: [1, 1, 1, 1, 1, 1],
  sales:      [0, 0, 0, 0, 0, 0],
  salesDash:  [0, 0, 0, 0, 0, 0],
  salesBank:  [0, 0, 0, 1, 1, 0],
  technician: [0, 0, 0, 0, 0, 0],
  inactiveAdmin: [0, 0, 0, 0, 0, 0],
  adminB:     [0, 0, 0, 0, 0, 0],
  managerCustom: [0, 0, 0, 1, 1, 0], // custom list replaces defaults, backfilled bank/approvals only
  accountantCustom: [0, 0, 1, 1, 1, 0],
};
for (const [label, expected] of Object.entries(matrix)) {
  await asUser(U[label]);
  const got = [
    await count(`select count(*)::int n from public.jilco_realtime_data where collection='jilco_expenses_archive'`),
    await count(`select count(*)::int n from public.jilco_realtime_data where collection='jilco_projects'`),
    await count(`select count(*)::int n from public.invoices`),
    await count(`select count(*)::int n from public.jilco_realtime_data where collection='jilco_bank_accounts'`),
    await count(`select count(*)::int n from public.jilco_realtime_data where collection='jilco_approval_settings'`),
    await count(`select count(*)::int n from public.jilco_realtime_data where collection='jilco_hr_employees'`),
  ];
  assert.deepEqual(got, expected, `matrix ${label}`);
}
// Sales keeps its own modules.
await asUser(U.sales);
assert.equal(await count(`select count(*)::int n from public.customers`), 1, 'sales customers');
assert.equal(await count(`select count(*)::int n from public.quotes`), 1, 'sales quotes');
assert.equal(await count(`select count(*)::int n from public.jilco_realtime_data where collection='jilco_claims_archive'`), 0, 'sales claims');
assert.equal(await count(`select count(*)::int n from public.jilco_realtime_data where collection='jilco_purchase_invoices'`), 0, 'sales purchases');

// Writes follow the same permissions.
await rejects('sales inserts expense', () => seed('jilco_expenses_archive', 'EXP-SALES', { amount: 1 }), /row-level security/);
await asUser(U.accountant);
await seed('jilco_expenses_archive', 'EXP-ACC', { amount: 5 });
await rejects('accountant creates bank account', () =>
  seed('jilco_bank_accounts', 'BANK-ACC', { name: 'X', type: 'bank', status: 'active' }),
  /Bank accounts may only be changed/);
await rejects('accountant raises approval limits', () => db.query(
  `update public.jilco_realtime_data set data='{"id":"default","limits":{"accountant":999999}}'
   where collection='jilco_approval_settings' and record_id='default'`),
  /Approval limits may only be changed by an admin/);

// Approvals: accountant within limit works without the manager dashboard,
// over limit is refused server-side; sales cannot decide even with
// view_approvals; manager within limit works.
const approval = (id, amount, uid, role) => db.query(
  `insert into public.jilco_realtime_data(collection,record_id,company_id,data)
   values('jilco_approvals',$1,$2,$3)`,
  [id, A, JSON.stringify({
    id, documentType: 'expense', documentId: 'EXP-1', documentNumber: 'EXP-1',
    amount, status: 'approved', decidedBy: uid, decidedByRole: role,
    decidedAt: '2027-01-02T00:00:00Z',
  })]);
await asUser(U.accountant);
await approval('APR-ACC-OK', 9000, U.accountant, 'accountant');
await rejects('accountant over limit', () =>
  approval('APR-ACC-OVER', 11000, U.accountant, 'accountant'), /exceeds the caller limit/);
await asUser(U.manager);
await approval('APR-MGR-OK', 40000, U.manager, 'manager');
await asUser(U.salesBank);
await rejects('sales decides approval', () =>
  approval('APR-SALES', 100, U.salesBank, 'sales'), /may not record approval/);
await asUser(U.accountant);
assert.equal(await count(`select count(*)::int n from public.jilco_realtime_data where collection='jilco_approvals'`), 2,
  'accountant reads approval register');

// Closed period: close stamps actor, only admin reopens, audit preserved.
await asUser(U.admin);
await db.query(`update public.accounting_periods
  set status='closed', closed_by=$1, closed_at='2020-01-01'
  where id='period-2026-a'`, [U.sales]);
let period = await one(`select status, closed_by, closed_at, reopened_by, reopened_at
  from public.accounting_periods where id='period-2026-a'`);
assert.equal(period.closed_by, U.admin, 'closed_by stamped from caller, not spoofed');
assert.ok(new Date(period.closed_at) > new Date('2026-01-01'), 'closed_at stamped');
for (const label of ['accountant', 'manager']) {
  await asUser(U[label]);
  await rejects(`${label} reopens closed period`, () => db.query(
    `update public.accounting_periods set status='open' where id='period-2026-a'`),
    /Only an admin/);
  await rejects(`${label} deletes closed period`, () => db.query(
    `delete from public.accounting_periods where id='period-2026-a'`),
    /Only an admin/);
}
// Sales/technician are stopped earlier by RLS/finance guards (error or
// zero rows); either way the period must stay closed.
for (const label of ['sales', 'technician']) {
  await asUser(U[label]);
  await db.query(`update public.accounting_periods set status='open' where id='period-2026-a'`)
    .catch(() => {});
  await db.query(`delete from public.accounting_periods where id='period-2026-a'`)
    .catch(() => {});
  await asSuper();
  assert.equal((await one(`select status from public.accounting_periods where id='period-2026-a'`)).status,
    'closed', `${label} cannot reopen/delete closed period`);
}
await asUser(U.admin);
await db.query(`update public.accounting_periods set status='open' where id='period-2026-a'`);
period = await one(`select status, closed_by, reopened_by, reopened_at
  from public.accounting_periods where id='period-2026-a'`);
assert.equal(period.status, 'open');
assert.equal(period.closed_by, U.admin, 'closing audit preserved after reopen');
assert.equal(period.reopened_by, U.admin, 'reopened_by stamped');
assert.ok(period.reopened_at, 'reopened_at stamped');

// Company-scoped key: same record_id in two companies coexists; upsert
// with the new conflict target updates only the caller's company row.
await asUser(U.adminB);
await db.query(`insert into public.jilco_realtime_data(collection,record_id,company_id,data)
  values('jilco_expenses_archive','EXP-1',$1,'{"id":"EXP-1","amount":999}')`, [B]);
await db.query(`insert into public.jilco_realtime_data(collection,record_id,company_id,data)
  values('jilco_expenses_archive','EXP-1',$1,'{"id":"EXP-1","amount":1111}')
  on conflict (company_id, collection, record_id) do update set data=excluded.data`, [B]);
await asSuper();
const expRows = (await db.query(
  `select company_id, data->>'amount' amount from public.jilco_realtime_data
   where collection='jilco_expenses_archive' and record_id='EXP-1' order by (data->>'amount')::numeric`)).rows;
assert.deepEqual(expRows.map(r => r.amount), ['500', '1111'], 'two companies, same record_id');

// Schema assertions: PK shape, dropped permissive policies, rewritten
// function conflict targets, invoice-cost indexes.
const pk = await one(`
  select array_agg(a.attname order by k.ord) cols
  from pg_constraint con
  join lateral unnest(con.conkey) with ordinality as k(attnum, ord) on true
  join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
  where con.conrelid = 'public.jilco_realtime_data'::regclass and con.contype = 'p'
  group by con.conname`);
assert.deepEqual(pk.cols, ['company_id', 'collection', 'record_id'], 'realtime PK');
assert.equal(await count(`select count(*)::int n from pg_policies
  where tablename='jilco_realtime_data'
    and policyname in ('jilco_realtime_data_select','jilco_realtime_data_insert',
                       'jilco_realtime_data_update','jilco_realtime_data_delete')`), 0,
  'legacy permissive realtime policies dropped');
assert.equal(await count(`select count(*)::int n from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname not in ('pg_catalog','information_schema')
    and p.prosrc ~* 'on\\s+conflict\\s*\\(\\s*collection\\s*,\\s*record_id\\s*\\)'`), 0,
  'no function targets the old conflict key');
for (const idx of ['accounting_entry_lines_company_journal_idx',
                   'jilco_realtime_data_collection_company_idx']) {
  assert.equal(await count(`select count(*)::int n from pg_indexes where indexname=$1`, [idx]), 1, idx);
}

await db.close();
console.log(`loadfix-rls-permissions: ${files.length} migrations from empty, matrix/approvals/period/PK ok`);
