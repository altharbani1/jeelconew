import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const schema = JSON.parse(readFileSync(new URL('./fixtures/subcontract-schema.json', import.meta.url)));
await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table storage.objects(bucket_id text,name text); grant usage on schema auth,storage to authenticated;
create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
grant select on storage.objects to authenticated;`);
for (const t of schema) {
  await db.exec(`create table public.${t.table_name} (${t.columns.map(c => `${c.name} ${c.type}${c.default ? ' default '+c.default : ''}${c.nullable === 'NO' ? ' not null' : ''}`).join(',')}, primary key (${t.table_name==='jilco_realtime_data'?'collection,record_id':'id'}));
  grant select,insert,update,delete on public.${t.table_name} to authenticated;
  alter table public.${t.table_name} enable row level security;
  create policy legacy_access on public.${t.table_name} for all to authenticated using(true) with check(true);`);
}
await db.exec(`alter table public.subcontract_payments add unique(certificate_id);
alter table public.subcontract_approvals add unique(certificate_id,stage);`);
const tenant='00000000-0000-0000-0000-000000000001', uid='00000000-0000-0000-0000-000000000002';
await db.query('insert into companies(id,name) values($1,$2)',[tenant,'Test company']);
await db.query('insert into app_users(id,company_id,role) values($1,$2,$3)',[uid,tenant,'admin']);
await db.query("insert into subcontractors(id,company_id,name,specialty) values('contractor',$1,'Test','Civil')",[tenant]);
await db.query("insert into subcontracts(id,company_id,number,subcontractor_id,project_legacy_id,contract_date,total_amount,scope_of_work,start_date,end_date,status) values('contract',$1,'SUB-1','contractor','project','2026-09-01',1000,'Work','2026-09-01','2026-10-01','active')",[tenant]);
await db.query("insert into jilco_realtime_data(collection,record_id,company_id,data) values('jilco_projects','project',$1,'{}')",[tenant]);
await db.query("insert into jilco_realtime_data(collection,record_id,company_id,data) values('subcontracts','contract',$1,$2)", [tenant, JSON.stringify({
  projectId: 'project', subcontractorName: 'Test', payments: [{ id:'historical', description:'Legacy payment', amount:25, status:'paid', dueDate:'2026-09-01', paymentDate:'2026-09-01', paymentMethod:'cash' }]
})]);
await db.exec(readFileSync(new URL('../supabase/migrations/20260906131547_repair_relational_subcontracts.sql',import.meta.url),'utf8'));
assert.equal((await db.query("select net_payable::int n from subcontract_certificates where id='historical'")).rows[0].n,25);
assert.equal((await db.query("select data->>'reconciledFromLegacy' v from jilco_realtime_data where record_id='SUB-historical'")).rows[0].v,'true');
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);
await db.exec('set role authenticated');
const action=(name,id,data={})=>db.query('select public.subcontract_certificate_action($1,$2,$3)',[name,id,JSON.stringify(data)]);
const payment={subcontractId:'contract',amount:100,description:'Progress',dueDate:'2026-09-06'};
const pay=()=>db.query("select public.pay_subcontract_certificate('cert','transfer','2026-09-06',null)");
await assert.rejects(db.exec("update app_users set role='accountant'"),/permission denied/);
await assert.rejects(action('create','invalid',{...payment,amount:-1}),/Positive amount/);
await action('create','cert',payment);
await assert.rejects(action('create','excess',{...payment,amount:901}),/exceed/);
await assert.rejects(action('finance','cert'),/Engineering approval/);
await assert.rejects(pay(),/approvals required/);
await action('engineer','cert');
await assert.rejects(action('delete','cert'),/Cannot delete/);
await action('finance','cert');
await pay(); await pay();
assert.equal((await db.query('select count(*)::int n from subcontract_payments')).rows[0].n,2);
assert.equal((await db.query("select count(*)::int n from jilco_realtime_data where collection='jilco_expenses_archive'")).rows[0].n,2);
await assert.rejects(db.query("select public.pay_subcontract_certificate('cert','cash','2026-09-06',null)"),/immutable/);
await assert.rejects(db.exec("update subcontract_certificates set net_payable=999"),/permission denied/);
await assert.rejects(db.exec("delete from jilco_realtime_data where record_id='SUB-cert'"),/cannot be edited/);
await assert.rejects(db.exec("delete from subcontracts where id='contract'"),/empty draft/);
// Prove failure while writing the voucher rolls back both certificate and payment.
await action('create','collision',payment); await action('engineer','collision'); await action('finance','collision');
await db.exec('reset role');
await db.query("insert into jilco_realtime_data(collection,record_id,company_id,data) values('jilco_expenses_archive','SUB-collision',$1,'{}')",[tenant]);
await db.exec('set role authenticated');
await assert.rejects(db.query("select public.pay_subcontract_certificate('collision','cash','2026-09-06',null)"),/duplicate key/);
assert.equal((await db.query("select status from subcontract_certificates where id='collision'")).rows[0].status,'approved');
assert.equal((await db.query("select count(*)::int n from subcontract_payments where certificate_id='collision'")).rows[0].n,0);
await db.exec('reset role');
await db.query("update app_users set role='staff' where id=$1",[uid]); await db.exec('set role authenticated');
await assert.rejects(action('create','staff',payment),/Management permission/);
await assert.rejects(action('finance','collision'),/Finance permission/);
await assert.rejects(db.exec("update subcontracts set total_amount=2000 where id='contract'"),/Management permission/);
await db.exec('reset role');
for (const migration of ['20261012180000_subcontract_documents_and_ledger.sql','20261012193000_subcontract_accounting_foundation.sql','20261013133423_repair_subcontract_accounting.sql','20261013145241_harden_subcontract_financial_cycle.sql','20261013151409_subcontract_record_archiving.sql','20261013153027_subcontract_voucher_archiving.sql','20261015160151_subcontract_detailed_certificates.sql']) {
  await db.exec(readFileSync(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
}
await db.query("update app_users set role='admin' where id=$1",[uid]);
await db.query("insert into accounting_periods(id,company_id,period_start,period_end) values('period',$1,'2026-01-01','2026-12-31')",[tenant]);
// Year boundary: voucher payment posts on the current (Riyadh) date, which
// may be in 2027+ while certificates are dated 2026. Open both years (and
// the current year) so the test does not break every January.
await db.query("insert into accounting_periods(id,company_id,period_start,period_end) values('period-2027',$1,'2027-01-01','2027-12-31')",[tenant]);
const currentYear = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date());
if (!['2026', '2027'].includes(currentYear)) {
  await db.query("insert into accounting_periods(id,company_id,period_start,period_end) values($1,$2,$3,$4)",
    [`period-${currentYear}`, tenant, `${currentYear}-01-01`, `${currentYear}-12-31`]);
}
for (const code of ['5100','1400','2100','2120','1300','1100','1110']) {
  await db.query("insert into chart_of_accounts(id,company_id,code,name,account_type) values($1,$2,$1,$1,'asset')",[code,tenant]);
}
await db.exec('set role authenticated');
await action('create','accounting-cert',payment);
await action('engineer','accounting-cert');
await action('finance','accounting-cert');
assert.equal((await db.query("select count(*)::int n from accounting_journals where source_id='accounting-cert' and status='posted'")).rows[0].n,1);
await db.query("select public.pay_subcontract_certificate('accounting-cert','cash','2026-09-06',null)");
await db.query("select public.pay_subcontract_certificate('accounting-cert','cash','2026-09-06',null)");
assert.equal((await db.query("select count(*)::int n from accounting_journals where id='jp-SUB-accounting-cert'")).rows[0].n,1);
await assert.rejects(db.exec("update accounting_entry_lines set debit=500 where id='line-jc-accounting-cert-gross'"),/immutable/);
await assert.rejects(db.exec("delete from accounting_journals where id='jc-accounting-cert'"),/immutable/);
await db.query("insert into subcontract_vouchers(id,company_id,subcontract_id,number,type,status,amount,voucher_date,description) values('voucher',$1,'contract','PV-test','payment','draft',50,'2026-09-06','Payment')",[tenant]);
await db.query("select public.subcontract_voucher_action('voucher','approve',null)");
await assert.rejects(db.query("select public.post_subcontract_voucher('voucher')"),/approved/);
await db.query("select public.subcontract_voucher_action('voucher','pay','cash')");
assert.equal((await db.query("select credit::int n from subcontract_ledger_entries where id='ledger-voucher'")).rows[0].n,50);
await assert.rejects(db.exec("update subcontract_vouchers set amount=51 where id='voucher'"),/immutable/);
assert.equal((await db.query("select count(*)::int n from accounting_entry_lines where subcontract_id='contract' and cost_center_id is null")).rows[0].n,0);
await assert.rejects(db.query("insert into subcontract_vouchers(id,company_id,subcontract_id,number,type,status,amount,voucher_date,description,payment_method,paid_at) values('direct-paid',$1,'contract','PV-direct','payment','paid',10,'2026-09-06','Direct','cash',now())",[tenant]),/Journal does not match/);
await assert.rejects(db.query("insert into subcontract_vouchers(id,company_id,subcontract_id,number,type,status,amount,voucher_date,description,payment_method,paid_at) values('excess-paid',$1,'contract','PV-excess','payment','paid',9999,'2026-09-06','Excess','cash',now())",[tenant]),/exceeds/);
await assert.rejects(db.query("select public.post_subcontract_certificate('missing')"),/Certificate not found/);
await db.query("insert into subcontract_vouchers(id,company_id,subcontract_id,number,type,status,amount,voucher_date,description) values('reserved',$1,'contract','PV-reserved','payment','approved',10,'2026-09-06','Reserved')",[tenant]);
await db.query("insert into accounting_journals(id,company_id,period_id,number,journal_date,description,source_type,source_id,status) values('jv-reserved',$1,'period','JV-reserved','2026-09-06','Unposted','subcontract_voucher','reserved','draft')",[tenant]);
await assert.rejects(db.query("select public.subcontract_voucher_action('reserved','pay','cash')"),/immutable|does not match/);
await assert.rejects(db.query("select public.assert_subcontract_journal('jv-reserved',$1,'subcontract_voucher','reserved','contract',10,'2026-09-06')",[tenant]),/does not match/);
assert.equal((await db.query("select status from subcontract_vouchers where id='reserved'")).rows[0].status,'approved');
for (const type of ['advance','retention_release']) {
  await assert.rejects(db.query("insert into subcontract_vouchers(id,company_id,subcontract_id,number,type,status,amount,voucher_date,description,payment_method,paid_at) values($1,$2,'contract',$1,$1,'paid',1,'2026-09-06','Limit','cash',now())",[type,tenant]),/exceeds/);
}
assert.equal((await db.query("select count(*)::int n from subcontract_vouchers v join accounting_journals j on j.source_id=v.id and j.source_type='subcontract_voucher' where v.id='voucher' and j.journal_date=v.payment_date")).rows[0].n,1);
await action('create','detailed-cert',{subcontractId:'contract',grossWorkValue:200,vatAmount:30,retentionAmount:20,advanceRecoveryAmount:15,deductionsAmount:5,description:'Detailed certificate',dueDate:'2026-09-10',progressPercentage:40});
assert.equal(Number((await db.query("select net_payable::text n from subcontract_certificates where id='detailed-cert'")).rows[0].n),190);
await action('engineer','detailed-cert'); await action('finance','detailed-cert');
assert.deepEqual((await db.query("select a.code,l.debit::text debit,l.credit::text credit from accounting_entry_lines l join chart_of_accounts a on a.id=l.account_id where l.journal_id='jc-detailed-cert' order by a.code")).rows.map(r=>[r.code,r.debit,r.credit]),[
  ['1300','0.00','15.00'],['1400','30.00','0.00'],['2100','0.00','190.00'],['2120','0.00','20.00'],['5100','200.00','0.00'],['5100','0.00','5.00']
]);
await assert.rejects(action('create','bad-detailed',{subcontractId:'contract',grossWorkValue:100,vatAmount:0,retentionAmount:0,advanceRecoveryAmount:0,deductionsAmount:100,description:'Zero net',dueDate:'2026-09-10'}),/Valid positive certificate amounts/);
await assert.rejects(action('create','bad-progress',{...payment,progressPercentage:101}),/Valid positive certificate amounts/);
await action('create','closed-period-cert',payment);
await action('engineer','closed-period-cert');
await db.exec("update accounting_periods set status='closed' where id='period'");
await assert.rejects(action('finance','closed-period-cert'),/open accounting period/);
assert.equal((await db.query("select finance_approved_at from subcontract_certificates where id='closed-period-cert'")).rows[0].finance_approved_at,null);
const financialBefore = (await db.query("select sum(amount)::text amount,count(*)::int n from subcontract_payments")).rows[0];
const journalsBefore = (await db.query("select sum(debit)::text debit,sum(credit)::text credit,count(*)::int n from accounting_entry_lines")).rows[0];
await db.query("select public.set_subcontract_archive('voucher','voucher',true)");
assert.equal((await db.query("select archived from subcontract_record_archives where record_type='voucher' and record_id='voucher'")).rows[0].archived,true);
assert.deepEqual((await db.query("select sum(debit)::text debit,sum(credit)::text credit,count(*)::int n from accounting_entry_lines")).rows[0],journalsBefore);
await db.query("select public.set_subcontract_archive('voucher','voucher',false)");
assert.equal((await db.query("select archived from subcontract_record_archives where record_type='voucher' and record_id='voucher'")).rows[0].archived,false);
await assert.rejects(db.query("select public.set_subcontract_archive('voucher','missing',true)"),/Voucher not found/);
await db.query("insert into subcontract_vouchers(id,company_id,subcontract_id,number,amount,voucher_date,description) values('delete-draft',$1,'contract','PV-delete',10,'2026-09-06','Draft')",[tenant]);
await db.exec("delete from subcontract_vouchers where id='delete-draft'");
assert.equal((await db.query("select count(*)::int n from subcontract_vouchers where id='delete-draft'")).rows[0].n,0);
await db.query("select public.set_subcontract_archive('contract','contract',true)");
await db.query("select public.set_subcontract_archive('certificate','accounting-cert',true)");
assert.equal((await db.query("select count(*)::int n from subcontract_record_archives where archived")).rows[0].n,2);
assert.deepEqual((await db.query("select sum(amount)::text amount,count(*)::int n from subcontract_payments")).rows[0],financialBefore);
await db.query("select public.set_subcontract_archive('contract','contract',false)");
await db.query("select public.set_subcontract_archive('certificate','accounting-cert',false)");
assert.equal((await db.query("select count(*)::int n from subcontract_record_archives where archived")).rows[0].n,0);
await db.exec('reset role');
await db.query("update app_users set role='staff' where id=$1",[uid]);
await db.exec('set role authenticated');
await assert.rejects(db.query("select public.post_subcontract_certificate('accounting-cert')"),/Finance permission/);
await assert.rejects(db.query("select public.set_subcontract_archive('contract','contract',true)"),/Management permission/);
await assert.rejects(db.query("select public.set_subcontract_archive('voucher','voucher',true)"),/Management permission/);
await assert.rejects(db.exec("update chart_of_accounts set name='forged' where code='2100'"),/Finance permission/);
// Regression (textual): the dashboard body must carry its own create
// actions for managers — header-only buttons can sit off-screen in the
// wrapped/scrolled header, which left the dashboard with no visible way
// to add a contract/subcontractor. Header buttons must stay too.
{
  const moduleSource = readFileSync(new URL('../components/SubcontractModule.tsx', import.meta.url), 'utf8');
  const dashboardStart = moduleSource.indexOf("{activeTab === 'dashboard' && (");
  const dashboardEnd = moduleSource.indexOf('{/* Subcontractors Tab */}');
  assert.ok(dashboardStart > -1 && dashboardEnd > dashboardStart, 'dashboard tab block not found');
  const dashboardBody = moduleSource.slice(dashboardStart, dashboardEnd);
  const header = moduleSource.slice(0, dashboardStart);
  assert.match(dashboardBody, /\{canManage && \(/, 'dashboard actions must be gated on canManage');
  assert.match(dashboardBody, /data-action="dashboard-new-contract" disabled=\{busy\} onClick=\{\(\) => \{ setCurrentSubcontract\(\{ status: 'draft', progressPercentage: 0, payments: \[\], date: riyadhDateString\(\) \}\); setShowSubcontractForm\(true\); \}\}[^>]*><Plus size=\{15\} \/> عقد جديد<\/button>/, 'dashboard «عقد جديد» action missing or handler changed');
  assert.match(dashboardBody, /data-action="dashboard-new-subcontractor" disabled=\{busy\} onClick=\{\(\) => \{ setCurrentSubcontractor\(\{ status: 'active', rating: 3 \}\); setShowSubcontractorForm\(true\); \}\}[^>]*><Plus size=\{15\} \/> مقاول جديد<\/button>/, 'dashboard «مقاول جديد» action missing or handler changed');
  // Header create buttons remain (same handlers, gated by tab + canManage).
  assert.match(header, /\(activeTab === 'subcontractors' \|\| activeTab === 'dashboard'\)[\s\S]*?مقاول جديد<\/button>/, 'header «مقاول جديد» button removed');
  assert.match(header, /\(activeTab === 'contracts' \|\| activeTab === 'dashboard'\)[\s\S]*?عقد جديد<\/button>/, 'header «عقد جديد» button removed');
}
console.log('PASS: tenant guards, atomic approval/payment posting, idempotency, immutable journal lines, restricted finance access, dashboard in-body create actions');
await db.close();
