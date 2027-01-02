// Governance track B database tests (B-01..B-05, B-07, B-11, B-13..B-15,
// B-18, B-19): rebuild from empty on PGlite, seed two companies, plant the
// permissive live policies the audit found, then apply the gov-b migrations.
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
  try { await db.exec(readFileSync(new URL(f, migDir), 'utf8')); }
  catch (e) { throw new Error(`migration ${f} failed: ${e.message}`); }
};
const splitAt = files.findIndex(f => f.includes('gov_b_companies_permissions'));
assert.ok(splitAt > 0, 'gov-b migrations present');
for (const f of files.slice(0, splitAt)) await apply(f);

const A = '10000000-0000-0000-0000-00000000000a';
const B = '10000000-0000-0000-0000-00000000000b';
const U = {
  admin: '20000000-0000-0000-0000-000000000001',
  manager: '20000000-0000-0000-0000-000000000002',
  accountant: '20000000-0000-0000-0000-000000000003',
  sales: '20000000-0000-0000-0000-000000000004',
  technician: '20000000-0000-0000-0000-000000000005',
};
await db.query(`insert into public.companies(id,name) values($1,'Company A'),($2,'Company B')`, [A, B]);
for (const [role, id] of Object.entries(U)) {
  await db.query(`insert into auth.users(id,email) values($1,$2)`, [id, `${role}@test.local`]);
  await db.query(
    `insert into public.app_users(id,company_id,full_name,email,role,status)
     values($1,$2,$3,$4,$5,'active')`, [id, A, role, `${role}@test.local`, role]);
}
// Plant the audit's live permissive policies (B-01) before gov-b runs.
await db.exec(`
create policy "Allow all for authenticated" on public.companies
  for all to authenticated using (true) with check (true);
create policy "Allow all profiles" on public.company_profiles
  for all to authenticated using (true) with check (true);
insert into public.customers(legacy_id, company_id, full_name, phone)
  values ('cust-1', '${A}', 'عميل تجريبي', '0500000000');
insert into public.jilco_realtime_data(collection, record_id, company_id, data)
  values ('jilco_hr_employees', 'hr-1', '${A}', '{"name":"موظف"}'::jsonb),
         ('jilco_config_db', 'singleton_config:${A}', '${A}', '{"name":"A"}'::jsonb),
         ('jilco_specs_db', 'specs', '${A}', '{"items":[]}'::jsonb);
`);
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

// B-01: permissive policies gone; sales sees only own company, cannot
// modify or delete another company; admin manages own company.
await asSuper();
assert.equal(await count(`select count(*) n from pg_policies
  where schemaname='public' and tablename in ('companies','company_profiles')
    and (qual='true' or with_check='true')`), 0, 'B-01 true policies removed');
await asUser(U.sales);
assert.equal(await count(`select count(*) n from public.companies`), 1, 'B-01 sales own company only');
assert.equal((await db.query(`update public.companies set name='x' where id=$1`, [B])).affectedRows, 0, 'B-01 sales cannot update other company');
assert.equal((await db.query(`delete from public.companies where id=$1`, [B])).affectedRows, 0, 'B-01 sales cannot delete other company');
await asUser(U.admin);
assert.equal((await db.query(`update public.companies set name='Company A2' where id=$1`, [A])).affectedRows, 1, 'B-01 admin own company');

// B-02: API permission matrix.
await asUser(U.accountant);
assert.equal(await count(`select count(*) n from public.customers`), 1, 'B-02 accountant picker read');
await assert.rejects(db.query(
  `insert into public.customers(legacy_id,company_id,full_name) values('cust-2',$1,'x')`, [A]),
  /row-level security/, 'B-02 accountant cannot write customers');
await asUser(U.sales);
assert.equal(await count(`select count(*) n from public.jilco_realtime_data where collection='jilco_hr_employees'`), 0, 'B-02 sales cannot read HR');
await assert.rejects(db.query(
  `insert into public.jilco_realtime_data(collection,record_id,company_id,data)
   values('jilco_unknown_collection','r1',$1,'{}'::jsonb)`, [A]),
  /row-level security/, 'B-02 unknown collection rejected');
assert.equal((await db.query(
  `update public.jilco_realtime_data set data='{"name":"hacked"}'::jsonb
   where collection='jilco_config_db'`)).affectedRows, 0,
  'B-02 sales cannot write company config');
await asUser(U.manager);
assert.equal((await db.query(
  `update public.jilco_realtime_data set data='{"name":"A3"}'::jsonb where collection='jilco_config_db'`)).affectedRows, 1,
  'B-02 manager writes config');

// B-03: audit trigger redacts, append-only, permissioned read.
await asUser(U.manager);
await db.query(`update public.customers set full_name='عميل محدث' where legacy_id='cust-1'`);
await asSuper();
const audit = await one(`select after_data from public.activity_log
  where entity_kind='customers' order by created_at desc limit 1`);
assert.ok(audit, 'B-03 audit row written');
assert.ok(!JSON.stringify(audit.after_data).includes('0500000000'), 'B-03 phone redacted');
await asUser(U.sales);
assert.equal(await count(`select count(*) n from public.activity_log`), 0, 'B-03 sales cannot read audit');
await asUser(U.manager);
assert.ok(await count(`select count(*) n from public.activity_log`) > 0, 'B-03 manager reads audit');
await assert.rejects(db.query(`update public.activity_log set action='x'`), /permission denied|row-level/, 'B-03 append-only');
await assert.rejects(db.query(`delete from public.activity_log`), /permission denied|row-level/, 'B-03 no delete');
const logged = await one(`select public.log_activity('test_action','اختبار','تفاصيل',null) id`);
assert.ok(logged.id, 'B-03 log_activity derives actor');

// B-04: backups admin-only, immutable, pruned.
await asUser(U.manager);
await assert.rejects(db.query(
  `insert into public.jilco_backups(key,data,owner_id,company_id,version)
   values($1,'x',$2,$3,1)`, [`company_${A}`, U.manager, A]),
  /row-level security/, 'B-04 manager cannot create backup');
await asUser(U.admin);
await db.query(`insert into public.jilco_backups(key,data,owner_id,created_by,company_id,version,encrypted)
  values($1,'cipher',$2,$2,$3,1,true)`, [`company_${A}`, U.admin, A]);
await assert.rejects(db.query(`update public.jilco_backups set data='y'`), /permission denied|row-level/, 'B-04 immutable');
await asSuper();
for (let v = 2; v <= 12; v++) {
  await db.query(`insert into public.jilco_backups(key,data,owner_id,company_id,version)
    values($1,'cipher',$2,$3,$4)`, [`company_${A}`, U.admin, A, v]);
}
await asUser(U.admin);
await db.query(`select public.prune_company_backups(10)`);
await asSuper();
assert.equal(await count(`select count(*) n from public.jilco_backups where company_id=$1`, [A]), 10, 'B-04 prune keeps 10');

// B-07: atomic reservation, idempotency, recipient rate limit.
await asSuper();
const reserve = (key, phone = '966500000001') => one(
  `select * from public.reserve_whatsapp_document_send($1,$2,'admin',$3,null,'INV-1','الفاتورة','saved',null,'abc',$4)`,
  [A, U.admin, phone, key]);
const first = await reserve('key-000000000001');
assert.equal(first.result_status, 'reserved', 'B-07 reserved');
await db.query(`select public.finish_whatsapp_document_send($1,'sent','wamid.1',null)`, [first.send_id]);
assert.equal((await reserve('key-000000000001')).result_status, 'already_sent', 'B-07 idempotent');
for (let i = 2; i <= 5; i++) await reserve(`key-00000000000${i}`);
assert.equal((await reserve('key-000000000006')).result_status, 'rate_limited', 'B-07 recipient limit');

// B-11: private buckets with limits; company-folder storage policy.
const bucket = await one(`select public, file_size_limit from storage.buckets where id='jilco-assets'`);
assert.equal(bucket.public, false, 'B-11 bucket private');
assert.ok(Number(bucket.file_size_limit) > 0, 'B-11 size limit');
await asUser(U.manager);
await assert.rejects(db.query(
  `insert into storage.objects(bucket_id,name) values('jilco-assets',$1)`, [`${B}/logo.png`]),
  /row-level security/, 'B-11 other company folder rejected');

// B-13/B-14: JSON guard, version bump, delete archive, composite index.
await asUser(U.manager);
await assert.rejects(db.query(
  `insert into public.jilco_realtime_data(collection,record_id,company_id,data)
   values('jilco_expenses_archive','exp-1',$1,'[]'::jsonb)`, [A]),
  /object|check|guard/i, 'B-13 financial collection must be object');
await db.query(`insert into public.jilco_realtime_data(collection,record_id,company_id,data)
  values('jilco_expenses_archive','exp-2',$1,'{"amount":10}'::jsonb)`, [A]);
const v1 = await one(`select version from public.jilco_realtime_data where record_id='exp-2'`);
await db.query(`update public.jilco_realtime_data set data='{"amount":11}'::jsonb where record_id='exp-2'`);
const v2 = await one(`select version from public.jilco_realtime_data where record_id='exp-2'`);
assert.ok(Number(v2.version) > Number(v1.version), 'B-14 version increments');
await db.query(`delete from public.jilco_realtime_data where record_id='exp-2'`);
await asSuper();
assert.equal(await count(`select count(*) n from public.deleted_records_archive where record_ref='exp-2'`), 1, 'B-13 delete archived');
assert.ok(await count(`select count(*) n from pg_indexes where schemaname='public'
  and indexdef ilike '%(company_id, legacy_id)%'`) > 0, 'B-13 composite legacy index');

// B-15: foreign-key indexes exist.
assert.ok(await count(`select count(*) n from pg_indexes where schemaname='public'
  and tablename='quote_items' and indexdef ilike '%(quote_id%'`) > 0, 'B-15 FK index');

// B-18: retention pruning removes old OTP events.
await db.exec(`insert into public.finance_login_otp_events(phone_hash,event_type,outcome,created_at)
  values ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','request','sent', now() - interval '200 days')`);
await db.query(`select public.prune_retention_logs()`);
assert.equal(await count(`select count(*) n from public.finance_login_otp_events where phone_hash='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'`), 0, 'B-18 pruned');

// B-19: anon has no table grants; authenticated cannot truncate.
assert.equal(await count(`select count(*) n from information_schema.role_table_grants
  where grantee='anon' and table_schema='public'`), 0, 'B-19 anon revoked');
assert.equal(await count(`select count(*) n from information_schema.role_table_grants
  where grantee='authenticated' and table_schema='public' and privilege_type='TRUNCATE'`), 0, 'B-19 no truncate');

// B-05: reconciled table exists with RLS.
const sub = await one(`select relrowsecurity from pg_class where relname='subcontract_payment_corrections'`);
assert.equal(sub.relrowsecurity, true, 'B-05 corrections table reconciled');

console.log('gov-b-database: B-01..B-05,B-07,B-11,B-13..B-15,B-18,B-19 ok');
console.log('PASS');
