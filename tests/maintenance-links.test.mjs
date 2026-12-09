import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';

const db = new PGlite();
const company = randomUUID();
const actor = randomUUID();
const rpc = (kind, record, oldLink = null, request = randomUUID()) =>
  db.query('select public.save_maintenance_work_link($1,$2,$3,$4)', [kind, JSON.stringify(record), oldLink, request]);
const get = async id => (await db.query('select data from public.jilco_realtime_data where record_id=$1', [id])).rows[0]?.data;
const seed = (collection, data, tenant = company) => db.query(
  'insert into public.jilco_realtime_data values($1,$2,$3,$4,now())',
  [tenant, collection, data.id, JSON.stringify(data)],
);

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    create table public.app_users(id uuid primary key, company_id uuid, role text, status text, full_name text, custom_permissions text[]);
    create table public.jilco_realtime_data(company_id uuid,collection text,record_id text,data jsonb,updated_at timestamptz, unique(collection, record_id));
  `);
  await db.query("insert into public.app_users values($1,$2,'manager','active','Manager',null)", [actor, company]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  await db.exec(readFileSync(new URL('../supabase/migrations/20261208191000_maintenance_link_integrity.sql', import.meta.url), 'utf8'));
  await seed('jilco_maintenance_contracts', { id: 'contract', customerId: 'customer' });
  await seed('jilco_maintenance_visits', { id: 'first', contractId: 'contract' });
  await seed('jilco_maintenance_visits', { id: 'second', contractId: 'contract' });
  await seed('jilco_maintenance_visits', { id: 'foreign', contractId: 'contract' }, randomUUID());
  const ticket = { id: 'ticket', customerId: 'customer', status: 'open' };
  const request = randomUUID();
  await rpc('ticket', { ...ticket, visitId: 'first' }, null, request);
  await rpc('ticket', { ...ticket, visitId: 'first' }, null, request);
  assert.equal((await get('first')).ticketId, 'ticket');
  assert.equal((await get('TKE-LINK-' + request)).actorId, actor);
  await assert.rejects(rpc('ticket', { ...ticket, visitId: 'second' }), /تغيّر ربط/);
  await assert.rejects(rpc('ticket', { ...ticket, visitId: 'foreign' }, 'first'), /غير موجود/);
  assert.equal((await get('ticket')).visitId, 'first');
  await rpc('ticket', { ...ticket, visitId: 'second' }, 'first');
  assert.equal((await get('first')).ticketId, undefined);
  assert.equal((await get('second')).ticketId, 'ticket');
  await rpc('visit', { id: 'second', contractId: 'contract' }, 'ticket');
  assert.equal((await get('ticket')).visitId, undefined);
  await db.exec("update public.app_users set role='accountant'");
  await assert.rejects(rpc('ticket', { ...ticket, visitId: 'first' }), /صلاحية/);
  await db.exec("update public.app_users set role='manager'; alter table public.jilco_realtime_data add check (record_id not like 'TKE-LINK-blocked%')");
  await rpc('visit', { id: 'new', contractId: 'contract', ticketId: 'ticket' });
  assert.equal((await get('ticket')).visitId, 'new');
  console.log('PASS: atomic link, relink, unlink, tenant guard, actor audit, retry and stale link checks');
} finally {
  await db.close();
}
