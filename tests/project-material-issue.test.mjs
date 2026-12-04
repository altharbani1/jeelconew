import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const migration = readFileSync(new URL('../supabase/migrations/20261204145459_issue_project_material.sql', import.meta.url), 'utf8');
const companyA = '10000000-0000-0000-0000-00000000000a';
const companyB = '10000000-0000-0000-0000-00000000000b';
const manager = '00000000-0000-0000-0000-000000000001';
const admin = '00000000-0000-0000-0000-000000000002';
const inactive = '00000000-0000-0000-0000-000000000003';
const restrictedManager = '00000000-0000-0000-0000-000000000004';
const accountant = '00000000-0000-0000-0000-000000000005';
const otherCompanyManager = '00000000-0000-0000-0000-000000000006';

async function asUser(id) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec('set role authenticated');
}

async function resetRole() {
  await db.exec('reset role');
}

async function issue(projectId, productId, quantity, note, transactionId) {
  return (await db.query(
    'select public.issue_project_material($1,$2,$3,$4,$5) result',
    [projectId, productId, quantity, note, transactionId]
  )).rows[0].result;
}

async function stock(productId) {
  return (await db.query(`select (data->>'currentQuantity')::numeric quantity
    from public.jilco_realtime_data
    where collection='jilco_supplier_products' and record_id=$1`, [productId])).rows[0]?.quantity;
}

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;

    create table public.app_users (
      id uuid primary key,
      company_id uuid not null,
      role text not null,
      status text not null default 'active',
      custom_permissions text[]
    );
    alter table public.app_users enable row level security;
    create policy app_users_self on public.app_users for select to authenticated
      using (id = (select auth.uid()));
    grant select on public.app_users to authenticated;

    create table public.jilco_realtime_data (
      collection text not null,
      record_id text not null,
      data jsonb not null default '{}'::jsonb,
      updated_at timestamptz not null default now(),
      company_id uuid not null,
      primary key(collection, record_id)
    );
    alter table public.jilco_realtime_data enable row level security;
    create policy same_company_records on public.jilco_realtime_data for all to authenticated
      using (company_id = (select company_id from public.app_users where id = (select auth.uid())))
      with check (company_id = (select company_id from public.app_users where id = (select auth.uid())));
    grant select, insert, update, delete on public.jilco_realtime_data to authenticated;
  `);

  await db.query(`insert into public.app_users(id,company_id,role,status,custom_permissions) values
    ($1,$2,'manager','active',null),
    ($3,$2,'admin','active',array[]::text[]),
    ($4,$2,'manager','inactive',null),
    ($5,$2,'manager','active',array['view_projects']::text[]),
    ($6,$2,'accountant','active',null),
    ($7,$8,'manager','active',null)`, [manager, companyA, admin, inactive, restrictedManager, accountant, otherCompanyManager, companyB]);

  await db.query(`insert into public.jilco_realtime_data(collection,record_id,company_id,data) values
    ('jilco_projects','project-a',$1,'{"id":"project-a","name":"Project A"}'),
    ('jilco_projects','project-b',$2,'{"id":"project-b","name":"Project B"}'),
    ('jilco_supplier_products','product-a',$1,'{"id":"product-a","name":"Cable","unit":"m","purchasePrice":12.5,"currentQuantity":10}'),
    ('jilco_supplier_products','product-empty',$1,'{"id":"product-empty","name":"Empty product","purchasePrice":8,"currentQuantity":0}'),
    ('jilco_supplier_products','product-manual',$1,'{"id":"product-manual","name":"Manual adjustment product","purchasePrice":2,"currentQuantity":10}'),
    ('jilco_supplier_products','product-concurrent',$1,'{"id":"product-concurrent","name":"Concurrent stock","purchasePrice":5,"currentQuantity":5}'),
    ('jilco_supplier_products','product-bad-stock',$1,'{"id":"product-bad-stock","name":"Invalid stock","purchasePrice":5,"currentQuantity":"Infinity"}'),
    ('jilco_supplier_products','product-b',$2,'{"id":"product-b","name":"Other tenant stock","purchasePrice":4,"currentQuantity":10}')`, [companyA, companyB]);

  await db.exec(migration);
  await asUser(manager);

  const first = await issue('project-a', 'product-a', 3, 'تركيب الكابل', 'issue-1');
  assert.deepEqual(first.transaction, {
    id: 'issue-1',
    productId: 'product-a',
    productName: 'Cable',
    date: first.transaction.date,
    type: 'out',
    quantity: 3,
    referenceSource: 'project',
    referenceId: 'project-a',
    referenceName: 'Project A',
    notes: 'تركيب الكابل',
    unitCost: 12.5
  });
  assert.deepEqual(Object.keys(first.transaction).sort(), [
    'date', 'id', 'notes', 'productId', 'productName', 'quantity',
    'referenceId', 'referenceName', 'referenceSource', 'type', 'unitCost'
  ]);
  assert.equal(first.product.currentQuantity, 7);
  assert.equal(await stock('product-a'), '7');
  assert.equal((await db.query(`select data->>'unitCost' cost from public.jilco_realtime_data
    where collection='jilco_inventory_transactions' and record_id='issue-1'`)).rows[0].cost, '12.5');

  await assert.rejects(issue('project-a', 'product-a', 8, '', 'issue-insufficient'), /insufficient inventory/i);
  await assert.rejects(issue('project-a', 'product-a', 0, '', 'issue-zero'), /finite positive/i);
  await assert.rejects(issue('project-a', 'product-a', -1, '', 'issue-negative'), /finite positive/i);
  await assert.rejects(issue('project-a', 'product-a', 'NaN', '', 'issue-nan'), /finite positive/i);
  await assert.rejects(issue('project-a', 'product-a', 'Infinity', '', 'issue-infinity'), /finite positive/i);
  await assert.rejects(issue('missing-project', 'product-a', 1, '', 'issue-no-project'), /project not found/i);
  await assert.rejects(issue('project-a', 'missing-product', 1, '', 'issue-no-product'), /product not found/i);
  await assert.rejects(issue('project-b', 'product-a', 1, '', 'issue-cross-project'), /project not found/i);
  await assert.rejects(issue('project-a', 'product-b', 1, '', 'issue-cross-product'), /product not found/i);
  await assert.rejects(issue('project-a', 'product-empty', 0.1, '', 'issue-empty-stock'), /insufficient inventory/i);
  await assert.rejects(issue('project-a', 'product-bad-stock', 1, '', 'issue-bad-stock'), /finite non-negative/i);
  assert.equal(await stock('product-a'), '7', 'invalid requests must preserve product stock');

  const replay = await issue('project-a', 'product-a', 3, 'تركيب الكابل', 'issue-1');
  assert.deepEqual(replay.transaction, first.transaction, 'an identical retry returns the original transaction');
  assert.equal(replay.product.currentQuantity, 7);
  await assert.rejects(issue('project-a', 'product-a', 2, 'different request', 'issue-1'), /different issue/i);
  assert.equal(await stock('product-a'), '7', 'duplicate transaction ids must roll back the stock update');

  const concurrentAttempts = await Promise.allSettled([
    issue('project-a', 'product-concurrent', 4, 'First concurrent issue', 'issue-concurrent-1'),
    issue('project-a', 'product-concurrent', 4, 'Second concurrent issue', 'issue-concurrent-2')
  ]);
  assert.equal(concurrentAttempts.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(concurrentAttempts.filter(result => result.status === 'rejected').length, 1);
  assert.equal(await stock('product-concurrent'), '1', 'row locking must prevent overspending stock');

  await resetRole();
  await db.exec(`create function public.fail_inventory_transaction() returns trigger language plpgsql as $$
    begin
      if current_setting('test.fail_inventory_insert', true) = 'on' then
        raise exception 'injected transaction insert failure';
      end if;
      return new;
    end $$;
    create trigger fail_inventory_transaction before insert on public.jilco_realtime_data
      for each row when (new.collection = 'jilco_inventory_transactions')
      execute function public.fail_inventory_transaction();`);
  await asUser(manager);
  await db.query("select set_config('test.fail_inventory_insert','on',false)");
  await assert.rejects(issue('project-a', 'product-a', 2, '', 'issue-rollback'), /injected transaction insert failure/);
  assert.equal(await stock('product-a'), '7', 'insert failure must roll back stock decrement');
  assert.equal((await db.query(`select count(*)::int n from public.jilco_realtime_data
    where collection='jilco_inventory_transactions' and record_id='issue-rollback'`)).rows[0].n, 0);
  await db.query("select set_config('test.fail_inventory_insert','off',false)");

  await asUser(restrictedManager);
  await assert.rejects(db.query(`insert into public.jilco_realtime_data(collection,record_id,company_id,data)
    values('jilco_inventory_transactions','direct-project-issue',$1,
      '{"id":"direct-project-issue","referenceSource":"project","referenceId":"project-a"}')`, [companyA]), /row-level security|violates.*policy/i);
  await asUser(accountant);
  await db.query(`insert into public.jilco_realtime_data(collection,record_id,company_id,data)
    values('jilco_inventory_transactions','accountant-manual',$1,
      '{"id":"accountant-manual","referenceSource":"manual","type":"out","quantity":1}')`, [companyA]);
  await db.query(`update public.jilco_realtime_data set data=jsonb_set(data,'{currentQuantity}','9'::jsonb)
    where collection='jilco_supplier_products' and record_id='product-manual'`);
  assert.equal(await stock('product-manual'), '9', 'existing accountant manual inventory writes remain available');

  await asUser(inactive);
  await assert.rejects(issue('project-a', 'product-a', 1, '', 'issue-inactive'), /active project manager or admin/i);
  await asUser(restrictedManager);
  await assert.rejects(issue('project-a', 'product-a', 1, '', 'issue-no-inventory-access'), /project and inventory access/i);
  await asUser(accountant);
  await assert.rejects(issue('project-a', 'product-a', 1, '', 'issue-accountant'), /active project manager or admin/i);
  await asUser(otherCompanyManager);
  await assert.rejects(issue('project-a', 'product-a', 1, '', 'issue-other-tenant'), /project not found/i);

  await asUser(admin);
  const adminIssue = await issue('project-a', 'product-a', 1, null, 'issue-admin');
  assert.equal(adminIssue.product.currentQuantity, 6);
  assert.equal(adminIssue.transaction.notes, '');

  await resetRole();
  await db.query("update public.jilco_realtime_data set data=jsonb_set(data,'{purchasePrice}','99'::jsonb) where collection='jilco_supplier_products' and record_id='product-a'");
  const savedCost = (await db.query(`select data->>'unitCost' cost from public.jilco_realtime_data
    where collection='jilco_inventory_transactions' and record_id='issue-admin'`)).rows[0].cost;
  assert.equal(savedCost, '12.5', 'transaction keeps the purchase-price snapshot from issue time');

  console.log('PASS: project material issue validates access and stock and commits inventory changes atomically');
} finally {
  await db.close();
}
