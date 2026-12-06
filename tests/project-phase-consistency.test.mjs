import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const migration = readFileSync(new URL('../supabase/migrations/20261204150929_project_execution_authorization.sql', import.meta.url), 'utf8');
await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function storage.foldername(text) returns text[] language sql immutable as $$ select string_to_array(regexp_replace($1, '/[^/]*$', ''), '/') $$;
create table public.app_users(id uuid primary key, company_id uuid, role text);
create table public.contracts(id uuid primary key, company_id uuid, legacy_id text unique);
create table public.jilco_realtime_data(collection text not null, record_id text not null, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now(), company_id uuid, primary key(collection,record_id));
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(bucket_id text not null, name text not null, primary key(bucket_id,name));
grant usage on schema auth, storage to authenticated;
grant execute on function auth.uid() to authenticated;
grant execute on function storage.foldername(text) to authenticated;
grant select,insert,update,delete on public.app_users,public.contracts,public.jilco_realtime_data,storage.objects to authenticated;
grant select on storage.buckets to authenticated;
alter table public.app_users enable row level security;
alter table public.contracts enable row level security;
alter table public.jilco_realtime_data enable row level security;
alter table storage.objects enable row level security;
create policy app_users_self on public.app_users for select to authenticated using(id=(select auth.uid()));
create policy company_contracts on public.contracts for all to authenticated using(company_id=(select company_id from public.app_users where id=(select auth.uid()))) with check(company_id=(select company_id from public.app_users where id=(select auth.uid())));
create policy company_records on public.jilco_realtime_data for all to authenticated using(company_id=(select company_id from public.app_users where id=(select auth.uid()))) with check(company_id=(select company_id from public.app_users where id=(select auth.uid())));
create policy broad_storage_test on storage.objects for all to authenticated using(true) with check(true);`);
await db.exec(migration);

const company = '10000000-0000-0000-0000-000000000001';
const manager = '20000000-0000-0000-0000-000000000001';
const tech = '20000000-0000-0000-0000-000000000002';
const outsider = '20000000-0000-0000-0000-000000000003';
await db.query('insert into public.app_users values ($1,$2,$3),($4,$2,$5),($6,$7,$5)', [manager, company, 'manager', tech, 'technician', outsider, '30000000-0000-0000-0000-000000000001']);
await db.query('insert into public.contracts(id,company_id,legacy_id) values($1,$2,$3)', ['40000000-0000-0000-0000-000000000001', company, 'contract-legacy-1']);
await db.query('insert into public.contracts(id,company_id,legacy_id) values($1,$2,$3)', ['40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'contract-foreign']);

async function asUser(userId, run) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [userId]);
  await db.exec('set role authenticated');
  try { return await run(); }
  finally { await db.exec('reset role'); }
}

const project = {
  id: 'PRJ-1', contractId: 'contract-legacy-1', status: 'not_started',
  checklist: [], approvals: [], attachments: []
};
const phases = [{
  id: 'PH-1', projectId: 'PRJ-1', status: 'not_started', progressPercentage: 0,
  checklist: [{ id: 'c1', title: 'Inspection', completed: false }], approvals: []
}];

await asUser(manager, async () => {
  await db.query('select public.create_project_execution($1,$2)',[JSON.stringify(project),JSON.stringify(phases)]);
});
await db.exec(readFileSync(new URL('../supabase/migrations/20261206130000_project_phase_consistency.sql', import.meta.url),'utf8'));
const patch = async (collection,id,value) => db.query('select public.update_project_execution($1,$2,$3) data',[collection,id,JSON.stringify(value)]);
await asUser(manager, async () => {
  const before = { checklist: phases[0].checklist };
  const first = await patch('jilco_phases','PH-1',{ checklist: [{...phases[0].checklist[0], completed:true}], __expected:before });
  assert.equal(first.rows[0].data.checklist[0].completed,true);
  await assert.rejects(patch('jilco_phases','PH-1',{checklist:phases[0].checklist,__expected:before}), /جلسة أخرى/);
  await assert.rejects(patch('jilco_phases','PH-1',{checklist:[]}), /جلسة أخرى/);
  await assert.rejects(patch('jilco_phases','PH-1',{progressPercentage:101}), /between/);
  await assert.rejects(patch('jilco_phases','PH-1',{progressPercentage:'NaN'}), /numeric/);
  await assert.rejects(patch('jilco_phases','PH-1',{startDate:'2026-12-20',endDate:'2026-12-01'}), /precedes/);
  await assert.rejects(patch('jilco_phases','PH-1',{status:'invalid'}), /status/);
  const complete = await patch('jilco_phases','PH-1',{status:'completed',progressPercentage:0});
  assert.equal(complete.rows[0].data.progressPercentage,100);
});
console.log('PASS project checklist CAS, stale writes, progress bounds, dates, status and completed normalization');
await db.close();
