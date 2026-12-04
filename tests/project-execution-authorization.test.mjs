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
  assert.equal((await db.query('select public.create_project_execution($1,$2) created', [JSON.stringify(project), JSON.stringify(phases)])).rows[0].created, true);
  assert.equal((await db.query('select public.create_project_execution($1,$2) created', [JSON.stringify(project), JSON.stringify(phases)])).rows[0].created, true, 'same actor and exact payload retries idempotently');
  await assert.rejects(db.query('select public.create_project_execution($1,$2)', [JSON.stringify({ ...project, contractId: 'contract-foreign' }), JSON.stringify(phases)]), /source contract|contract/i);
});

await asUser(tech, async () => {
  const patch = {
    progressPercentage: 35, actualStartDate: '2026-12-01',
    checklist: [{ id: 'c1', title: 'Inspection', completed: true, completedBy: outsider, completedAt: '2000-01-01T00:00:00Z' }]
  };
  const saved = (await db.query('select public.update_project_execution($1,$2,$3) data', ['jilco_phases', 'PH-1', JSON.stringify(patch)])).rows[0].data;
  assert.equal(saved.checklist[0].completedBy, tech, 'checklist actor is server stamped');
  assert.notEqual(saved.checklist[0].completedAt, '2000-01-01T00:00:00Z');
  await assert.rejects(db.query('select public.update_project_execution($1,$2,$3)', ['jilco_phases', 'PH-1', JSON.stringify({ approvals: [{ id: 'a', status: 'approved' }] })]), /execution fields only|permission/i);
  await assert.rejects(db.query('select public.update_project_execution($1,$2,$3)', ['jilco_projects', 'PRJ-1', JSON.stringify({ status: 'completed' })]), /not found|permission/i);
  await assert.rejects(db.query('select public.create_project_execution($1,$2)', [JSON.stringify({ id: 'PRJ-T', status: 'not_started' }), JSON.stringify([{ id: 'PH-T', projectId: 'PRJ-T' }])]), /manager or admin|permission/i);
});

await asUser(manager, async () => {
  await db.query('select public.update_project_execution($1,$2,$3)', ['jilco_phases', 'PH-1', JSON.stringify({ status: 'completed', progressPercentage: 100 })]);
  await assert.rejects(db.query('select public.update_project_execution($1,$2,$3)', ['jilco_projects', 'PRJ-1', JSON.stringify({ status: 'completed' })]), /handover checklist/i);
  const path = `${company}/PRJ-1/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.pdf`;
  await db.query('insert into storage.objects(bucket_id,name) values($1,$2)', ['project-documents', path]);
  await assert.rejects(db.query('insert into storage.objects(bucket_id,name) values($1,$2)', ['project-documents', `30000000-0000-0000-0000-000000000001/PRJ-1/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.pdf`]), /row-level security/i);
  const closePatch = {
    status: 'completed',
    checklist: [{ id: 'handover', title: 'All works checked', completed: true }],
    approvals: [{ id: 'delivery', kind: 'delivery', title: 'Delivery', status: 'approved', decidedBy: outsider, decidedAt: '2000-01-01' }],
    attachments: [{ id: 'pdf-1', type: 'pdf', storagePath: path }],
    handoverDocumentId: 'pdf-1'
  };
  const saved = (await db.query('select public.update_project_execution($1,$2,$3) data', ['jilco_projects', 'PRJ-1', JSON.stringify(closePatch)])).rows[0].data;
  assert.equal(saved.status, 'completed');
  assert.equal(saved.approvals[0].decidedBy, manager, 'approval identity comes from auth.uid()');
  assert.notEqual(saved.approvals[0].decidedAt, '2000-01-01');
  const overwrite = await db.query('update storage.objects set name=$1 where bucket_id=$2 returning name', [`${company}/PRJ-1/cccccccc-cccc-4ccc-8ccc-cccccccccccc.pdf`, 'project-documents']);
  assert.deepEqual(overwrite.rows, [], 'RLS filters project documents out of UPDATE');
  await assert.rejects(db.query('select public.update_project_execution($1,$2,$3)', ['jilco_phases', 'PH-1', JSON.stringify({ status: 'in_progress' })]), /reopen a phase/i);
  await assert.rejects(db.query('select public.update_project_execution($1,$2,$3)', ['jilco_phases', 'PH-1', JSON.stringify({ blocker: { description: 'New blocker' } })]), /add a blocker/i);
  assert.equal((await db.query("select count(*)::int n from storage.buckets where id='project-documents' and public=false and file_size_limit=10485760")).rows[0].n, 1);
});

await asUser(outsider, async () => {
  await assert.rejects(db.query('select public.update_project_execution($1,$2,$3)', ['jilco_projects', 'PRJ-1', JSON.stringify({ notes: 'cross tenant' })]), /not found|permission/i);
});

console.log('PASS: project execution RLS, contract tenant link, approval attribution, closure and private storage');
