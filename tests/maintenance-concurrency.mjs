// Run explicitly with a local PostgreSQL installation: PATH=/path/to/pg/bin:$PATH node tests/maintenance-concurrency.mjs
// Initializes a new disposable cluster with a Unix socket and no TCP listener.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID as uuid } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const temp = mkdtempSync('/tmp/maintenance-pg-');
const data = join(temp, 'data');
// libpq environment settings can override normal routing, including hostaddr.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('PG')));
const psql = ['-X', '-Aqt', '-h', temp, '-p', '55482', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
const fixture = readFileSync(new URL('./maintenance-scale-fixture.sql', import.meta.url), 'utf8');
const migration = name => readFileSync(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
const base = [
  '20261208191000_maintenance_link_integrity',
  '20261215090000_technician_portal',
  '20261217120000_technician_portal_policy_repair',
  '20261217161434_technician_account_binding',
  '20261217163818_technician_auth_profile_sync',
  '20261217170000_field_lifecycle',
];
const command = (file, args) => execFileSync(file, args, { encoding: 'utf8', stdio: 'pipe', env });
const sql = (database, statement) => execFileSync('psql', [...psql, '-d', database],
  { input: statement, encoding: 'utf8', stdio: 'pipe', env }).trim();
const parallel = (database, statement) => new Promise(resolve => {
  const start = performance.now();
  const proc = spawn('psql', [...psql, '-d', database, '-v', 'VERBOSITY=verbose'], { env });
  let stderr = '';
  proc.stderr.on('data', chunk => { stderr += chunk; });
  proc.on('close', code => resolve({ code, stderr, ms: performance.now() - start }));
  proc.stdin.end(statement);
});

let started = false;
try {
  command('initdb', ['-D', data, '-A', 'trust']);
  command('pg_ctl', ['-D', data, '-l', join(temp, 'server.log'), '-o', `-h '' -p 55482 -k ${temp} -c unix_socket_permissions=0700`, 'start']);
  started = true;
  sql('postgres', 'create database before; create database after;');
  const [company, admin, tech] = Array.from({ length: 3 }, uuid);
  for (const database of ['before', 'after']) {
    sql(database, database === 'before' ? fixture : fixture.replace('create role authenticated; create role anon;', ''));
    for (const name of base) {
      if (name === '20261217161434_technician_account_binding') {
        sql(database, `alter table app_users add column email text;
          create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,banned_until timestamptz);
          alter table customers add column full_name text, add column phone text;`);
      }
      sql(database, migration(name));
    }
    if (database === 'after') sql(database, migration('20261218010000_dispatch_integrity'));
    sql(database, `
      insert into app_users(id,company_id,role,status,full_name) values
        ('${admin}','${company}','admin','active','Admin'),('${tech}','${company}','technician','active','Technician');
      insert into auth.users(id) values('${admin}'),('${tech}');
      insert into jilco_realtime_data values('${company}','jilco_hr_employees','A','{"role":"technician","status":"active"}',now());
      insert into field_private.members(company,account,employee) values('${company}','${tech}','A');
      insert into customers values(gen_random_uuid(),'${company}','client','Synthetic client',null);
      insert into jilco_realtime_data values
        ('${company}','jilco_maintenance_contracts','contract','{"customerId":"client","status":"active"}',now()),
        ('${company}','jilco_maintenance_assets','lift','{"customerId":"client","contractId":"contract","name":"Lift","status":"active"}',now());
      insert into jilco_realtime_data values ('${company}','jilco_maintenance_tickets','ticket',
        '{"customerId":"client","contractId":"contract","assetId":"lift","status":"open"}',now());
      -- Make fixture scope explicit so counts are meaningful.
      analyze;
    `);
    const actor = `set role authenticated; select set_config('request.jwt.claim.sub','${admin}',false);`;
    const visit = id => ({ id, contractId: 'contract', assetId: 'lift', technicianId: 'A',
      status: 'pending', scheduledDate: '2027-01-18' });
    const save = (visit, key) => `select public.save_maintenance_work_link('visit','${JSON.stringify(visit)}',null,'${key}');`;
    const requests = Array.from({ length: 16 }, (_, i) => save(visit('batch-' + i), uuid()));
    const batch = await Promise.all(requests.map(request => parallel(database, actor + request)));
    assert.equal(batch.filter(x => x.code === 0).length, 16, batch.map(x => x.stderr).join('\n'));

    // Race to dispatch the same ticket through two different visits.
    const [winner, loser] = await Promise.all(['candidate-a', 'candidate-b'].map(id => parallel(database,
      actor + save({ ...visit(id), ticketId: 'ticket', visitType: 'corrective' }, uuid()))));
    assert.equal([winner, loser].filter(x => x.code === 0).length, 1, winner.stderr + loser.stderr);
    assert.equal(sql(database, `select count(*) from jilco_realtime_data
      where collection='jilco_maintenance_visits' and data->>'ticketId'='ticket';`), '1');
    assert.equal(sql(database, `select count(*) from jilco_realtime_data v join jilco_realtime_data t
      on t.company_id=v.company_id and t.collection='jilco_maintenance_tickets'
      and t.record_id=v.data->>'ticketId' and t.data->>'visitId'=v.record_id
      where v.collection='jilco_maintenance_visits';`), '1');

    // Concurrent editors race using the same source revision.
    const revision = sql(database, "select data->>'_revision' from jilco_realtime_data where record_id='batch-0';");
    const edits = await Promise.all(['Site A', 'Site B'].map(location => parallel(database,
      actor + save({ ...visit('batch-0'), ...(revision ? { _revision: revision } : {}), location }, uuid()))));
    assert.equal(edits.filter(x => x.code === 0).length, 1, edits.map(x => x.stderr).join('\n'));
    assert.match(edits.find(x => x.code !== 0).stderr, /40001/);

    // Two clients retry a single corrective dispatch with the same request id.
    sql(database, `insert into jilco_realtime_data values('${company}','jilco_maintenance_tickets','retry-ticket',
      '{"customerId":"client","contractId":"contract","assetId":"lift","status":"open"}',now());`);
    const retried = save({ ...visit('retry-visit'), ticketId: 'retry-ticket', visitType: 'corrective' }, uuid());
    const retries = await Promise.all([1, 2].map(() => parallel(database, actor + retried)));
    assert.equal(retries.filter(x => x.code === 0).length, 2, retries.map(x => x.stderr).join('\n'));
    assert.equal(sql(database, `select count(*) from jilco_realtime_data
      where collection='jilco_maintenance_visits' and data->>'ticketId'='retry-ticket';`), '1');
    console.log(JSON.stringify({ phase: database, concurrentAssignments: batch.length, success: 16,
      elapsedPerClientMs: batch.map(x => Math.round(x.ms)).sort((a,b) => a-b),
      linkedDispatchWinners: 1, conflictingSaves: 1, idempotentRetries: 2 }));
  }
} finally {
  if (started) command('pg_ctl', ['-D', data, '-m', 'fast', 'stop']);
  rmSync(temp, { recursive: true, force: true });
}
