// Platform fixes package B (2027-01-02): subcontract archives key shape,
// activity log write/read + redaction, logo/stamp reference resolution,
// masked login directory, sales template without contract edit/delete.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  resolveAssetValue, configForSave, maskPhone, mergeActivityLogs,
  redactLogText, storagePathFromValue,
} from '../lib/companyAssets.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// --- Pure helpers -----------------------------------------------------------
const COMPANY = '10000000-0000-0000-0000-00000000000a';
const expiredRootUrl =
  'https://example.supabase.co/storage/v1/object/sign/jilco-assets/jilco_stamp_123.png?token=expired';
assert.equal(storagePathFromValue(expiredRootUrl), 'jilco_stamp_123.png');
// Signing the old root path fails (object moved); company folder succeeds.
const resolved = await resolveAssetValue(expiredRootUrl, COMPANY, async path =>
  path === `${COMPANY}/jilco_stamp_123.png` ? 'https://signed.example/stamp' : null);
assert.equal(resolved.url, 'https://signed.example/stamp');
assert.equal(resolved.ref, `storage:jilco-assets/${COMPANY}/jilco_stamp_123.png`);
// Unresolvable object: clean null for display, reference preserved.
const missing = await resolveAssetValue(expiredRootUrl, COMPANY, async () => null);
assert.equal(missing.url, null);
assert.equal(missing.ref, `storage:jilco-assets/${COMPANY}/jilco_stamp_123.png`);
// Saving never persists a signed URL and never erases an unresolved ref.
assert.equal(configForSave({ logo: expiredRootUrl }, COMPANY).logo,
  `storage:jilco-assets/${COMPANY}/jilco_stamp_123.png`);
assert.equal(configForSave({ logo: null, logoRef: missing.ref }, COMPANY).logo, missing.ref);
assert.equal(maskPhone('966542684507'), '054•••••07');
assert.ok(!redactLogText('iban SA0380000000608010167519 token=abc123').includes('SA0380'));
assert.ok(!redactLogText('password: hunter2').includes('hunter2'));
// Empty server response must not erase locally recorded activity.
const local = [{ userId: 'u1', action: 'تسجيل دخول', details: 'x', timestamp: '2027-01-02T05:00:00Z' }];
assert.equal(mergeActivityLogs([], local).length, 1);
assert.equal(mergeActivityLogs(local, local).length, 1, 'dedupe same event');

// --- Source contracts -------------------------------------------------------
const subcontractService = read('services/subcontractService.ts');
assert.ok(!subcontractService.includes("'record_id,archived,id'"),
  'archives select must not request non-existent id');
assert.ok(subcontractService.includes("subcontract_record_archives: ['record_type', 'record_id']"),
  'archives tiebreak is the composite key');
const types = read('types.ts');
const salesBlock = types.slice(types.indexOf('  sales: ['), types.indexOf('  accountant: ['));
assert.ok(!salesBlock.includes("'edit_contracts'"), 'sales template: no edit contracts');
assert.ok(!salesBlock.includes("'delete_contracts'"), 'sales template: no delete contracts');
assert.ok(salesBlock.includes("'create_contracts'"), 'sales template: create kept');
const managerBlock = types.slice(types.indexOf('  manager: ['), types.indexOf('  sales: ['));
assert.ok(managerBlock.includes("'edit_contracts'"), 'manager template unchanged');

// --- Database (PGlite rebuild from migrations) ------------------------------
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
const mine = '20270102170000_subcontract_activity_assets.sql';
assert.ok(files.includes(mine), 'package B migration present');
for (const f of files.filter(f => f !== mine)) {
  try { await db.exec(readFileSync(new URL(f, migDir), 'utf8')); }
  catch (e) { throw new Error(`migration ${f} failed: ${e.message}`); }
}

const U = {
  manager: '20000000-0000-0000-0000-000000000002',
  sales: '20000000-0000-0000-0000-000000000004',
};
await db.query(`insert into public.companies(id,name) values($1,'Company A')`, [COMPANY]);
for (const [role, id] of Object.entries(U)) {
  await db.query(`insert into auth.users(id,email,last_sign_in_at) values($1,$2,now())`,
    [id, `${role}@test.local`]);
}
// Manager custom list saved before view_activity_log existed.
await db.query(
  `insert into public.app_users(id,company_id,full_name,email,role,status,custom_permissions)
   values($1,$2,'المدير','manager@test.local','manager','active',array['view_dashboard','view_users','view_subcontracts','view_customers']),
          ($3,$2,'مبيعات','sales@test.local','sales','active',null)`,
  [U.manager, COMPANY, U.sales]);
await db.query(
  `insert into public.login_phone_identities(app_user_id,company_id,phone_normalized)
   values($1,$2,'966542684507')`, [U.manager, COMPANY]);
await db.query(
  `insert into public.finance_login_otp_events(app_user_id,phone_hash,event_type,outcome)
   values($1,$2,'session','session_confirmed')`, [U.manager, 'a'.repeat(64)]);
await db.query(
  `insert into public.jilco_realtime_data(collection,record_id,company_id,data)
   values('jilco_config_db',$1,$2,$3::jsonb)`,
  [`singleton_config:${COMPANY}`, COMPANY,
   JSON.stringify({ logo: expiredRootUrl, stamp: expiredRootUrl })]);
await db.query(
  `insert into public.subcontract_record_archives(company_id,record_type,record_id,archived,changed_by)
   values($1,'voucher','v-1',true,$2),($1,'contract','c-1',false,$2)`,
  [COMPANY, U.manager]);

await db.exec(readFileSync(new URL(mine, migDir), 'utf8'));
// Idempotent re-apply.
await db.exec(readFileSync(new URL(mine, migDir), 'utf8'));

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

// Subcontract archives: no id column; client-shaped query works.
await asSuper();
assert.equal(await count(`select count(*) n from information_schema.columns
  where table_schema='public' and table_name='subcontract_record_archives'
    and column_name='id'`), 0, 'archives has no id column');
await asUser(U.manager);
const archives = (await db.query(
  `select record_id, archived from public.subcontract_record_archives
   where company_id=$1 and record_type='voucher'
   order by changed_at desc, record_type desc, record_id desc`, [COMPANY])).rows;
assert.equal(archives.length, 1);
assert.equal(archives[0].archived, true);

// Config references rewritten to durable company-folder refs.
await asSuper();
const cfg = (await one(`select data from public.jilco_realtime_data
  where collection='jilco_config_db'`)).data;
assert.equal(cfg.logo, `storage:jilco-assets/${COMPANY}/jilco_stamp_123.png`);
assert.equal(cfg.stamp, `storage:jilco-assets/${COMPANY}/jilco_stamp_123.png`);

// Manager custom list regained view_activity_log; stored list otherwise kept.
const perms = (await one(`select custom_permissions from public.app_users where id=$1`,
  [U.manager])).custom_permissions;
assert.ok(perms.includes('view_activity_log') && perms.includes('view_dashboard'));

// Activity: login via log_activity + document write via audit trigger,
// readable by manager, invisible to sales.
await asUser(U.manager);
await db.query(`select public.log_activity('تسجيل دخول','الأمان','تم تسجيل الدخول بنجاح للنظام',null)`);
await db.query(`insert into public.customers(legacy_id,company_id,full_name,phone)
  values('cust-b',$1,'عميل','0500000000')`, [COMPANY]);
const managerLogs = (await db.query(
  `select action, module from public.activity_log order by created_at desc`)).rows;
assert.ok(managerLogs.some(r => r.action === 'تسجيل دخول'), 'login recorded and readable');
assert.ok(managerLogs.some(r => r.module === 'customers'), 'document write audited');
await asSuper();
assert.ok((await one(`select last_login_at from public.app_users where id=$1`,
  [U.manager])).last_login_at, 'last_login_at stamped');
await asUser(U.sales);
assert.equal(await count(`select count(*) n from public.activity_log`), 0,
  'sales without view_activity_log reads nothing');

// Redaction on any insert path (change-request snapshots included).
await asSuper();
await db.query(`insert into public.activity_log(company_id,user_id,action,module,details,before_data,source)
  values($1,$2,'طلب تعديل','طلبات الموافقة',
    '{"text":"token=abc123 iban SA0380000000608010167519"}'::jsonb,
    '{"iban":"SA0380000000608010167519","password":"hunter2","amount":10}'::jsonb,
    'change_request')`, [COMPANY, U.manager]);
const redacted = await one(`select details, before_data from public.activity_log
  where source='change_request'`);
assert.ok(!JSON.stringify(redacted).includes('SA0380000000608010167519'), 'IBAN redacted');
assert.ok(!JSON.stringify(redacted).includes('hunter2'), 'password redacted');
assert.ok(!JSON.stringify(redacted).includes('abc123'), 'token redacted');
assert.equal(redacted.before_data.amount, 10, 'non-sensitive data kept');

// OTP session confirmation records a sign-in without the phone number.
await db.query(`select public.confirm_finance_login_otp_session($1,$2,null)`,
  [U.manager, 'b'.repeat(64)]);
const otpLog = await one(`select details from public.activity_log
  where source='server_function' order by created_at desc limit 1`);
assert.ok(otpLog && !JSON.stringify(otpLog).includes('966542684507'), 'OTP login logged, phone absent');

// Masked directory: manager sees masked phone + last login; sales denied.
await asUser(U.manager);
const directory = (await db.query(`select * from public.user_login_directory()`)).rows;
const managerRow = directory.find(r => r.user_id === U.manager);
assert.equal(managerRow.masked_phone, '054•••••07');
assert.ok(managerRow.last_login_at, 'directory last login present');
assert.ok(!JSON.stringify(directory).includes('966542684507'), 'full phone never returned');
await asUser(U.sales);
await assert.rejects(db.query(`select * from public.user_login_directory()`),
  /permission/, 'sales cannot read login directory');

// Sales on role defaults: create allowed, edit/delete contracts denied
// server-side (template + policy defaults aligned; custom lists untouched).
await asSuper();
await db.query(`insert into public.contracts(company_id,legacy_id,number,status,total_value)
  values($1,'C-B','CTR-B1','draft',1000)`, [COMPANY]);
await asUser(U.sales);
const created = await db.query(`insert into public.contracts(company_id,legacy_id,number,status,total_value)
  values($1,'C-B2','CTR-B2','draft',1000) returning legacy_id`, [COMPANY]);
assert.equal(created.rows[0].legacy_id, 'C-B2', 'sales can still create contracts');
const edited = await db.query(`update public.contracts set total_value=2000 where legacy_id='C-B'`);
assert.equal(edited.affectedRows, 0, 'sales cannot edit contracts by default');
const deleted = await db.query(`delete from public.contracts where legacy_id='C-B'`);
assert.equal(deleted.affectedRows, 0, 'sales cannot delete contracts by default');

console.log('platform-fixes-2027: all assertions passed');
