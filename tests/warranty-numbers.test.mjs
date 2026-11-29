import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const company = '10000000-0000-0000-0000-000000000001';
const user = '20000000-0000-0000-0000-000000000001';
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.companies(id uuid primary key);
    create table public.app_users(id uuid primary key, company_id uuid);
    create table public.jilco_realtime_data(company_id uuid, collection text, data jsonb);`);
  await db.query('insert into public.companies values ($1)', [company]);
  await db.query('insert into public.app_users values ($1,$2)', [user, company]);
  await db.exec(readFileSync(new URL('../supabase/migrations/20261129133000_short_warranty_numbers.sql', import.meta.url), 'utf8'));
  await db.exec(readFileSync(new URL('../supabase/migrations/20261129140000_warranty_number_start.sql', import.meta.url), 'utf8'));
  const reserve = async year => (await db.query('select public.reserve_warranty_number($1) as number', [year])).rows[0].number;
  await assert.rejects(reserve(2026), /Authentication required/);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  assert.equal(await reserve(2026), 'WR-26-04586');
  await db.query("insert into public.jilco_realtime_data values ($1,'jilco_warranties_archive',$2)", [company, JSON.stringify({ certificateNumber: 'WR-26-04587' })]);
  assert.equal(await reserve(2026), 'WR-26-04588');
  assert.equal(await reserve(2027), 'WR-27-00001');
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.warranty_number_counters'), /permission denied/);
  assert.equal(await reserve(2026), 'WR-26-04589');
  await assert.rejects(reserve(1999), /Invalid certificate year/);
  console.log('PASS: short warranty reservations, yearly reset, collision skip and private counter');
} finally {
  await db.close();
}
