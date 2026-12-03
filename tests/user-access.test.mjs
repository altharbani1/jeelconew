import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const admin = '00000000-0000-0000-0000-000000000001';
const employee = '00000000-0000-0000-0000-000000000002';
const company = '10000000-0000-0000-0000-000000000001';
const metadata = permissions => JSON.stringify({ managed_profile: { actor: admin, name: 'Employee', role: 'sales', status: 'inactive', permissions, revision: crypto.randomUUID() } });
try {
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    create table auth.users(id uuid primary key, email text, raw_app_meta_data jsonb, banned_until timestamptz);
    create table app_users(id uuid primary key,company_id uuid,role text,email text,full_name text);
    create table documents(id int);
    insert into documents values(1);
    alter table documents enable row level security;
    create policy members on documents to authenticated using(true);
    grant select on documents to authenticated;
  `);
  await db.exec(readFileSync(new URL('../supabase/migrations/20261203150000_managed_user_access.sql', import.meta.url), 'utf8'));
  await db.exec(readFileSync(new URL('../supabase/migrations/20261203170000_fix_managed_user_creation.sql', import.meta.url), 'utf8'));
  await db.query("insert into app_users(id,company_id,role) values($1,$2,'admin')", [admin,company]);
  await assert.rejects(db.query("update app_users set status='inactive' where id=$1", [admin]));
  await assert.rejects(db.query("delete from app_users where id=$1", [admin]));
  await db.query('insert into auth.users(id,email,raw_app_meta_data) values($1,$2,$3::jsonb)', [employee,'employee@example.test',metadata([])]);
  const staged = '00000000-0000-0000-0000-000000000003';
  await db.query('insert into auth.users(id,email) values($1,$2)', [staged,'staged@example.test']);
  await db.query('update auth.users set raw_app_meta_data=$1::jsonb where id=$2',[metadata([]),staged]);
  assert.equal((await db.query('select status from app_users where id=$1',[staged])).rows[0].status,'inactive');
  let profile = (await db.query('select * from app_users where id=$1',[employee])).rows[0];
  assert.equal(profile.status,'inactive');
  assert.deepEqual(profile.custom_permissions,[]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[employee]);
  await db.exec('set role authenticated');
  assert.equal((await db.query('select * from documents')).rows.length,0);
  await db.exec('reset role');
  const change = JSON.parse(metadata(null));
  change.managed_profile.status='active';
  await db.query('update auth.users set raw_app_meta_data=$1::jsonb where id=$2',[JSON.stringify(change),employee]);
  assert.equal((await db.query('select custom_permissions from app_users where id=$1',[employee])).rows[0].custom_permissions,null);
  await db.exec('set role authenticated');
  assert.equal((await db.query('select * from documents')).rows.length,1);
  await db.exec('reset role');
  const invalid = JSON.parse(metadata([]));
  invalid.managed_profile.actor=employee;
  await assert.rejects(db.query("update auth.users set email='changed@example.test',raw_app_meta_data=$1::jsonb where id=$2",[JSON.stringify(invalid),employee]));
  assert.equal((await db.query('select email from auth.users where id=$1',[employee])).rows[0].email,'employee@example.test');
  console.log('PASS account disable, re-enable, empty permissions, last admin protection and atomic rollback');
} finally {
  await db.close();
}
