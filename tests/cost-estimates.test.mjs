import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const company = '10000000-0000-0000-0000-000000000001';
const otherCompany = '10000000-0000-0000-0000-000000000002';
const editor = '20000000-0000-0000-0000-000000000001';
const outsider = '20000000-0000-0000-0000-000000000002';

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
    create table public.companies(id uuid primary key);
    create table public.app_users(id uuid primary key,company_id uuid,role text,status text,custom_permissions text[]);
    grant select on public.app_users to authenticated;
  `);
  await db.exec(readFileSync(new URL('../supabase/migrations/20261207120000_calculator_estimates.sql', import.meta.url), 'utf8'));
  await db.query('insert into public.companies values($1),($2)', [company, otherCompany]);
  await db.query('insert into auth.users values($1),($2)', [editor, outsider]);
  await db.query("insert into public.app_users values($1,$2,'sales','active',null),($3,$4,'sales','active',null)", [editor,company,outsider,otherCompany]);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [editor]);
  await db.exec('set role authenticated');

  const save = (id, title, status, snapshot, revision) => db.query(
    'select * from public.save_calculator_estimate($1,$2,$3,$4,$5)',
    [id,title,status,JSON.stringify(snapshot),revision]
  );
  const first = (await save(null,'تقدير المصعد','draft',{supplierOffers:[{price:100}]},null)).rows[0];
  assert.equal(first.company_id,company);
  assert.equal(first.data.supplierOffers[0].price,100);
  await assert.rejects(save(first.id,'قديم','draft',{},'2000-01-01T00:00:00Z'),/Estimate changed/);
  const final = (await save(first.id,'تقدير نهائي','final',first.data,first.updated_at)).rows[0];
  assert.equal(final.status,'final');
  await assert.rejects(save(final.id,'تعديل','draft',{},final.updated_at),/Estimate changed/);
  await assert.rejects(db.query('select public.delete_calculator_estimate($1,$2)',[final.id,final.updated_at]),/Estimate changed/);

  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [outsider]);
  const rows = await db.query('select id from public.calculator_estimates');
  assert.equal(rows.rows.length,0);
  await assert.rejects(save(first.id,'محاولة تعديل','draft',{},first.updated_at),/Estimate changed/);
  console.log('PASS independent calculator estimates: snapshots, revision, final lock, tenant RLS');
} finally {
  await db.close();
}
