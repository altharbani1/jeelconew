// Manager change requests: fine-grained permissions + approval workflow
// against a real Postgres (PGlite) with RLS as each role.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {
  summarizeChangeRequests, sortChangeRequests, changeRequestDiffRows,
} from '../lib/changeRequests.mjs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('change request helpers: summary, order, diff', () => {
  const now = Date.parse('2027-01-03T00:00:00Z');
  const rows = [
    { id: 'a', status: 'pending', requested_at: '2027-01-01T00:00:00Z' },
    { id: 'b', status: 'pending', requested_at: '2027-01-02T12:00:00Z' },
    { id: 'c', status: 'executed', requested_at: '2027-01-02T00:00:00Z', decided_at: '2027-01-02T06:00:00Z' },
    { id: 'd', status: 'rejected', requested_at: '2027-01-02T00:00:00Z', decided_at: '2027-01-02T07:00:00Z' },
  ];
  assert.deepEqual(summarizeChangeRequests(rows, now),
    { pending: 2, overdue: 1, approvedThisWeek: 1, rejectedThisWeek: 1 });
  assert.deepEqual(sortChangeRequests(rows, now).map(r => r.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(changeRequestDiffRows({
    proposed_changes: { total_value: 10350 },
    before_snapshot: { total_value: 11500 },
  }).map(r => [r.field, r.before, r.after]), [['total_value', 11500, 10350]]);
});

test('UI wiring: inbox, modal, permission strip, create-only preset', () => {
  const inbox = read('components/ChangeRequests.tsx');
  assert.ok(inbox.includes('صندوق موافقات المدير'));
  assert.ok(inbox.includes('إرسال للمدير'));
  assert.ok(inbox.includes('لا توافق على طلبك بنفسك'));
  assert.ok(read('components/ManagerDashboard.tsx').includes('ChangeRequestInbox'));
  assert.ok(read('components/ContractModule.tsx').includes('طلب تعديل'));
  assert.ok(read('components/InvoiceModule.tsx').includes('مقفل بعد الإصدار'));
  assert.ok(read('components/UserManagementModule.tsx')
    .includes('إنشاء فواتير وعقود فقط — دون تعديل أو حذف'));
  const types = read('types.ts');
  for (const perm of ['create_invoices', 'edit_invoices', 'delete_invoices',
    'approve_invoices', 'print_invoices', 'export_invoices',
    'create_contracts', 'edit_contracts', 'delete_contracts',
    'approve_contracts', 'print_contracts', 'export_contracts']) {
    assert.ok(types.includes(`'${perm}'`), perm);
  }
});

const COMPANY = '10000000-0000-0000-0000-00000000000a';
const U = {
  admin: '20000000-0000-0000-0000-000000000001',
  manager: '20000000-0000-0000-0000-000000000002',
  creator: '20000000-0000-0000-0000-000000000003',
  manager2: '20000000-0000-0000-0000-000000000004',
};

async function setupDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on all functions in schema auth to anon, authenticated, service_role;
    create publication supabase_realtime;
    create type public.entity_type as enum
      ('project','contract','quote','invoice','purchase','receipt','expense',
       'financial_claim','hr_record','form','document','spec','smart_elevator',
       'warranty','cost_calculation');
    create table public.companies (id uuid primary key, name text);
    create table public.app_users (
      id uuid primary key, company_id uuid references public.companies(id),
      full_name text, email text, role text, status text default 'active',
      custom_permissions text[], created_at timestamptz default now());
    create table public.contracts (
      id uuid primary key default gen_random_uuid(), company_id uuid,
      legacy_id text, number text, title text, status text default 'draft',
      total_value numeric, value_before_tax numeric, tax_amount numeric,
      location text, second_party_name text, expected_delivery_date date,
      duration_months integer, internal_notes text, amendments jsonb default '[]',
      cancelled_reason text, created_at timestamptz default now(),
      updated_at timestamptz default now());
    create table public.invoices (
      id uuid primary key default gen_random_uuid(), company_id uuid,
      legacy_id text, number text, status text default 'pending',
      total numeric, discount_amount numeric, due_date date, notes text,
      customer_name text, issued_at timestamptz,
      created_at timestamptz default now(), updated_at timestamptz default now());
    create table public.activity_log (
      id uuid primary key default gen_random_uuid(), company_id uuid,
      user_id uuid, action text, entity_type public.entity_type,
      entity_id uuid, details jsonb, created_at timestamptz default now(),
      actor_role text, module text, entity_kind text, entity_ref text,
      before_data jsonb, after_data jsonb, ip_hash text, source text);
    alter table public.contracts enable row level security;
    alter table public.invoices enable row level security;
    create policy company_all on public.contracts for all to authenticated
      using (company_id = (select company_id from public.app_users where id = auth.uid()))
      with check (company_id = (select company_id from public.app_users where id = auth.uid()));
    create policy company_all on public.invoices for all to authenticated
      using (company_id = (select company_id from public.app_users where id = auth.uid()))
      with check (company_id = (select company_id from public.app_users where id = auth.uid()));
    grant select, insert, update, delete on all tables in schema public to authenticated;
    create or replace function public.has_app_permission(p_permission text, p_default_roles text[])
    returns boolean language sql stable security definer set search_path = '' as $$
      select exists (select 1 from public.app_users au
        where au.id = (select auth.uid()) and au.status = 'active'
          and (au.role = 'admin'
            or case when au.custom_permissions is not null
                 then p_permission = any (au.custom_permissions)
                 else au.role = any (p_default_roles) end))
    $$;
    create or replace function public.has_any_app_permission(p_permissions text[], p_default_roles text[])
    returns boolean language sql stable security definer set search_path = '' as $$
      select exists (select 1 from public.app_users au
        where au.id = (select auth.uid()) and au.status = 'active'
          and (au.role = 'admin'
            or case when au.custom_permissions is not null
                 then au.custom_permissions && p_permissions
                 else au.role = any (p_default_roles) end))
    $$;
    grant execute on all functions in schema public to authenticated;
  `);
  await db.exec(read('supabase/migrations/20270102150000_change_requests.sql'));
  await db.query(`insert into public.companies(id,name) values($1,'JEELCO')`, [COMPANY]);
  const users = [
    [U.admin, 'admin', null], [U.manager, 'manager', null],
    [U.manager2, 'manager', null],
    [U.creator, 'accountant',
      ['view_dashboard','view_customers','view_invoices','view_contracts',
       'create_invoices','print_invoices','create_contracts','print_contracts']],
  ];
  for (const [id, role, custom] of users) {
    await db.query(
      `insert into public.app_users(id,company_id,full_name,role,status,custom_permissions)
       values($1,$2,$3,$3,'active',$4)`, [id, COMPANY, role, custom]);
  }
  await db.exec(`
    insert into public.contracts(company_id,legacy_id,number,status,total_value,location)
      values ('${COMPANY}','C-DRAFT','CTR-D1','draft',11500,'الرياض'),
             ('${COMPANY}','C-ACTIVE','CTR-A1','active',23000,'جدة'),
             ('${COMPANY}','C-DEL','CTR-D2','draft',5000,'الدمام');
    insert into public.invoices(company_id,legacy_id,number,status,total,issued_at)
      values ('${COMPANY}','INV-1','INV-2027-0001','pending',11500,now());
  `);
  return db;
}

const asUser = async (db, userId, sql, params = []) => {
  await db.exec(`set role authenticated;
    select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec(`reset role;
      select set_config('request.jwt.claim.sub', '', false);`);
  }
};

test('create-only user: creates, direct edit/delete refused by RLS', async () => {
  const db = await setupDb();
  const created = await asUser(db, U.creator,
    `insert into public.contracts(company_id,legacy_id,number,status,total_value)
     values($1,'C-NEW','CTR-N1','draft',1000) returning legacy_id`, [COMPANY]);
  assert.equal(created.rows[0].legacy_id, 'C-NEW');
  const edited = await asUser(db, U.creator,
    `update public.contracts set total_value=1 where legacy_id='C-DRAFT' returning id`);
  assert.equal(edited.rows.length, 0, 'RLS must refuse direct edit');
  const deleted = await asUser(db, U.creator,
    `delete from public.contracts where legacy_id='C-DRAFT' returning id`);
  assert.equal(deleted.rows.length, 0, 'RLS must refuse direct delete');
  const invEdited = await asUser(db, U.creator,
    `update public.invoices set total=1 where legacy_id='INV-1' returning id`);
  assert.equal(invEdited.rows.length, 0);
  await db.close();
});

test('request flow: submit, manager approves once, amendment for active', async () => {
  const db = await setupDb();
  const submitted = await asUser(db, U.creator,
    `select public.submit_change_request('contract','C-ACTIVE','edit',
       'خصم متفق عليه لم يحتسب', '{"total_value":20700}'::jsonb) as r`);
  const request = submitted.rows[0].r;
  assert.equal(request.status, 'pending');
  assert.equal(Number(request.before_snapshot.total_value), 23000);

  // Requester cannot decide; a second manager request cannot self-approve.
  await assert.rejects(asUser(db, U.creator,
    `select public.decide_change_request($1,'approved','')`, [request.id]),
    /Only a manager/);
  const own = await asUser(db, U.manager2,
    `select public.submit_change_request('contract','C-DRAFT','edit',
       'تعديل موقع', '{"location":"الخبر"}'::jsonb) as r`);
  await assert.rejects(asUser(db, U.manager2,
    `select public.decide_change_request($1,'approved','')`, [own.rows[0].r.id]),
    /own request/);

  const decided = await asUser(db, U.manager,
    `select public.decide_change_request($1,'approved','') as r`, [request.id]);
  assert.equal(decided.rows[0].r.status, 'executed');
  assert.equal(decided.rows[0].r.execution_result.amendment, 'AMD-1');
  const contract = await db.query(
    `select total_value, amendments from public.contracts where legacy_id='C-ACTIVE'`);
  assert.equal(Number(contract.rows[0].total_value), 20700);
  assert.equal(contract.rows[0].amendments[0].status, 'approved');
  // Exactly once.
  await assert.rejects(asUser(db, U.manager,
    `select public.decide_change_request($1,'approved','')`, [request.id]),
    /already decided/);
  const audit = await db.query(
    `select count(*)::int n from public.activity_log where module='طلبات الموافقة'`);
  assert.ok(audit.rows[0].n >= 3);
  await db.close();
});

test('rejection changes nothing; delete is soft and restorable', async () => {
  const db = await setupDb();
  const editReq = await asUser(db, U.creator,
    `select public.submit_change_request('contract','C-DRAFT','edit',
       'رفع القيمة', '{"total_value":99999}'::jsonb) as r`);
  await assert.rejects(asUser(db, U.manager,
    `select public.decide_change_request($1,'rejected','')`, [editReq.rows[0].r.id]),
    /rejection reason/);
  const rejected = await asUser(db, U.manager,
    `select public.decide_change_request($1,'rejected','لا يوجد اتفاق موثق') as r`,
    [editReq.rows[0].r.id]);
  assert.equal(rejected.rows[0].r.status, 'rejected');
  let row = await db.query(
    `select total_value from public.contracts where legacy_id='C-DRAFT'`);
  assert.equal(Number(row.rows[0].total_value), 11500);

  const delReq = await asUser(db, U.creator,
    `select public.submit_change_request('contract','C-DEL','delete',
       'مسودة مكررة', '{}'::jsonb) as r`);
  await asUser(db, U.manager,
    `select public.decide_change_request($1,'approved','')`, [delReq.rows[0].r.id]);
  row = await db.query(
    `select deleted_at, status from public.contracts where legacy_id='C-DEL'`);
  assert.ok(row.rows[0].deleted_at, 'soft deleted, row kept');
  await asUser(db, U.manager,
    `select public.restore_change_request_document($1)`, [delReq.rows[0].r.id]);
  row = await db.query(
    `select deleted_at, status from public.contracts where legacy_id='C-DEL'`);
  assert.equal(row.rows[0].deleted_at, null);
  assert.equal(row.rows[0].status, 'draft');
  await db.close();
});

test('issued invoice edit/delete requests refused server-side', async () => {
  const db = await setupDb();
  await assert.rejects(asUser(db, U.creator,
    `select public.submit_change_request('invoice','INV-1','edit',
       'تصحيح مبلغ', '{"total":100}'::jsonb)`),
    /Issued invoices cannot/);
  await assert.rejects(asUser(db, U.creator,
    `select public.submit_change_request('invoice','INV-1','delete',
       'حذف', '{}'::jsonb)`),
    /Issued invoices cannot/);
  await db.close();
});
