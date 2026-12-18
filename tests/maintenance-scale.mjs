// Run explicitly with node tests/maintenance-scale.mjs [--baseline] [--largest].
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';

const baselineOnly = process.argv.includes('--baseline');
const workloads = process.argv.includes('--largest')
  ? [[10_000, 100_000, 500]]
  : [[100, 1_000, 100], [1_000, 10_000, 100], [10_000, 100_000, 500]];
const migration = prefix => readFileSync(new URL(`../supabase/migrations/${prefix}.sql`, import.meta.url), 'utf8');
const target = '20261218010000_dispatch_integrity';
const fixture = readFileSync(new URL('./maintenance-scale-fixture.sql', import.meta.url), 'utf8');
const quantiles = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = p => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return { p50: percentile(.50), p95: percentile(.95) };
};

for (const [assets, visits, techs] of workloads) {
  const db = new PGlite();
  const [company, tech, admin] = Array.from({ length: 3 }, uuid);
  const query = async (sql, ...args) => (await db.query(sql, args)).rows;
  const authenticate = actor => query("select set_config('request.jwt.claim.sub',$1,false)", actor);
  const work = async (action = 'list') => (await query("select public.field_work($1,'{}'::jsonb) as result", action))[0].result;
  try {
    await db.exec(fixture);
    // The baseline already has the maintenance board indexes.
    await db.exec(migration('20261012170000_redesign_maintenance_visits'));
    await db.exec(migration('20261208191000_maintenance_link_integrity'));
    await db.exec(migration('20261215090000_technician_portal'));
    await db.exec(migration('20261217120000_technician_portal_policy_repair'));
    await db.exec(`
      alter table app_users add column email text;
      create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,banned_until timestamptz);
      alter table customers add column full_name text, add column phone text;
    `);
    await db.exec(migration('20261217161434_technician_account_binding'));
    await db.exec(migration('20261217163818_technician_auth_profile_sync'));
    await db.exec(migration('20261217170000_field_lifecycle'));
    await query(`insert into app_users(id,company_id,role,status,full_name)
      values($1,$3,'technician','active','Technician 1'),($2,$3,'admin','active','Manager')`, tech, admin, company);
    await query(`insert into app_users(id,company_id,role,status,full_name)
      select gen_random_uuid(),$1,'technician','active','Technician '||n from generate_series(2,$2::int) n`, company, techs);
    await query(`insert into jilco_realtime_data
      select $1,'jilco_hr_employees','emp-'||n,'{"status":"active","role":"technician"}'::jsonb,now()
      from generate_series(1,$2::int) n`, company, techs);
    await query(`insert into field_private.members(company,account,employee)
      select $1,id,'emp-'||split_part(full_name,' ',2) from app_users where role='technician'`, company);
    await query("insert into customers values(gen_random_uuid(),$1,'client','Synthetic client',null)", company);
    await query(`insert into jilco_realtime_data values($1,'jilco_maintenance_contracts','contract',
      '{"customerId":"client","projectName":"Synthetic site","location":"Test location","status":"active"}',now())`, company);
    await query(`insert into jilco_realtime_data
      select $1,'jilco_maintenance_assets','lift-'||n,jsonb_build_object('name','Elevator '||n,
        'customerId','client','contractId','contract','serialNumber','E-'||n,'status','active'),now()
      from generate_series(1,$2::int) n`, company, assets);
    // Ninety percent historical and ten percent pending, round robin among workers.
    // Select assignments from pending rows to keep this scenario sparse and comparable.
    await query(`insert into jilco_realtime_data
      select $1,'jilco_maintenance_visits','visit-'||n,jsonb_build_object('contractId','contract',
        'assetId','lift-'||(1+(n-1)%$3::int),'technicianId',
        case when n%10=0 then 'emp-'||(1+(n/10-1)%$4::int) else null end,
        'status',case when n%10=0 then 'pending' else 'completed' end,'scheduledDate','2027-01-18'),now()
      from generate_series(1,$2::int) n`, company, visits, assets, techs);
    await query(`insert into jilco_realtime_data values($1,'jilco_maintenance_tickets','ticket',
      '{"customerId":"client","contractId":"contract","assetId":"lift-1",
       "technicianId":"emp-1","status":"open","description":"Synthetic fault"}',now())`, company);

    const measure = async phase => {
      await db.exec('analyze');
      const relationBytes = (await query(`select pg_total_relation_size('public.jilco_realtime_data') as main,
        pg_total_relation_size('field_private.dispatch') as dispatch`))[0];
      const body = (await query(`select prosrc from pg_proc where oid='field_private.jobs(uuid,uuid,text)'::regprocedure`))[0].prosrc;
      // Bind SQL function arguments with a one-row CTE so we can inspect inner plan nodes.
      const plan = (await query(`explain (analyze,buffers,format json)
        with args(c,actor,emp) as (values ($1::uuid,$2::uuid,$3::text))
        select ( ${body.trim().replace(/;\s*$/, '')} ) from args`, company, tech, 'emp-1'))[0]['QUERY PLAN'][0];
      const relevant = [];
      const walk = node => {
        if (node.Alias === 'd') relevant.push({
          node: node['Node Type'], index: node['Index Name'],
          estimated: node['Plan Rows'], actual: node['Actual Rows'],
          filtered: node['Rows Removed by Filter'] ?? 0,
          hit: node['Shared Hit Blocks'], reads: node['Shared Read Blocks'],
        });
        for (const child of node.Plans ?? []) walk(child);
      };
      walk(plan.Plan);
      await db.exec('set role authenticated');
      await authenticate(tech);
      const samples = [];
      const jobCount = Math.ceil(Math.floor(visits / 10) / techs) + 1;
      const warmed = await work();
      assert.equal(warmed.jobs.length, jobCount);
      for (let run = 0; run < 25; run++) {
        const start = performance.now();
        const result = await work();
        samples.push(performance.now() - start);
        assert.equal(result.jobs.length, jobCount);
      }
      let unchangedPoll;
      if (phase === 'after') {
        const samples = [];
        let response;
        for (let run = 0; run < 25; run++) {
          const start = performance.now();
          response = await work('changes');
          samples.push(performance.now() - start);
          assert.equal(response.revision, warmed.revision);
        }
        unchangedPoll = { latencyMs: quantiles(samples), responseBytes: Buffer.byteLength(JSON.stringify(response)) };
      }
      const rssMiB = Number((process.memoryUsage().rss / 1024 ** 2).toFixed(1));
      await db.exec('reset role');
      console.log(JSON.stringify({ phase, assets, visits, techs, jobs: jobCount,
        rpcPerList: 1, latencyMs: quantiles(samples), explainMs: plan['Execution Time'], relevant,
        responseBytes: Buffer.byteLength(JSON.stringify(warmed)), unchangedPoll, rssMiB, relationBytes }));
    };
    await measure('before');
    if (!baselineOnly) {
      await db.exec(migration(target));
      await measure('after');
    }
  } finally {
    await db.close();
  }
}
