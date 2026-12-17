import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { readFileSync } from 'node:fs';

const db = new PGlite();
const [company,other,admin,tech,second,foreign,engineer,manager] = Array.from({length:8},()=>uuid());
const query = async (sql, ...args) => (await db.query(sql,args)).rows;
const login = id => query("select set_config('request.jwt.claim.sub',$1,false)",id);
const work = async (action='list',payload={}) =>
  (await query('select field_work($1,$2) as result',action,JSON.stringify(payload)))[0].result;
const storage = path => query("insert into storage.objects values('visit-proof',$1)",path);
const migration = name => readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
try {
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql as $$
      select current_setting('request.jwt.claim.sub',true)::uuid $$;
    create table app_users(id uuid primary key,company_id uuid,role text,status text,full_name text, custom_permissions text[]);
    create table projects(id uuid primary key,company_id uuid,name text);
    create table jilco_realtime_data(company_id uuid,collection text,record_id text,data jsonb,updated_at timestamptz,unique(collection,record_id));
    create table customers(id uuid primary key,company_id uuid,legacy_id text);
    create table payroll(salary int); insert into payroll values(9000);
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,unique(bucket_id,name));
    insert into storage.objects values('company','prices');
    create schema user_access_private;
    create function user_access_private.admin_company() returns uuid language sql stable security definer set search_path='' as $$
      select company_id from public.app_users where id=(select auth.uid()) and role='admin' and status='active' $$;
    alter table storage.objects enable row level security;
    alter table app_users enable row level security;
    create policy "Users can access their company data" on app_users for select to authenticated
      using(company_id=(select company_id from public.app_users where id=(select auth.uid())));
    create policy app_users_self_guard on app_users as restrictive for select to authenticated
      using(id=(select auth.uid()) or company_id=(select user_access_private.admin_company()));
    create policy managed_admin_read on app_users for select to authenticated
      using(company_id=(select user_access_private.admin_company()));
    alter table projects enable row level security;
    create policy project_tenant on projects for select to authenticated
      using(company_id=(select company_id from public.app_users where id=(select auth.uid())));
    alter table jilco_realtime_data enable row level security;
    create policy legacy on jilco_realtime_data for all to authenticated
      using(company_id=(select company_id from public.app_users where id=(select auth.uid())))
      with check(company_id=(select company_id from public.app_users where id=(select auth.uid())));
    grant usage on schema auth,storage to authenticated;
    grant select,insert,update,delete on all tables in schema public,storage to authenticated;
    create function public.reserve_invoice_number(y int) returns int language plpgsql security definer as $$ begin return y; end $$;
  `);
  await db.exec(migration('20261208191000_maintenance_link_integrity'));
  await query("insert into customers values(gen_random_uuid(),$1,'client'),(gen_random_uuid(),$2,'different')",company,other);
  // Imported, incomplete history remains intact but must never enter the assigned queue.
  await query("insert into jilco_realtime_data values($1,'jilco_maintenance_visits','legacy',$2,now()),($3,'jilco_maintenance_visits','other',$2,now())",company,JSON.stringify({contractId:'lost',status:'pending',technicianId:'A'}),other);
  await db.exec(migration('20261215090000_technician_portal'));
  await db.exec(migration('20261217120000_technician_portal_policy_repair'));
  assert.deepEqual(await query("select policyname from pg_policies where schemaname='public' and tablename='app_users' and policyname='Users can access their company data'"),[]);
  assert.equal((await query("select policyname from pg_policies where schemaname='public' and tablename='app_users' and policyname='field_isolation'")).length,1);
  for (const [id,role] of [[tech,'technician'],[second,'technician'],[foreign,'technician'],[admin,'admin'],[manager,'manager'],[engineer,'manager']])
    await query("insert into app_users values($1,$2,$3,'active','Test',null)",id,id===foreign?other:company,role);
  await db.exec(`
    alter table app_users add column email text;
    create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,banned_until timestamptz);
    insert into auth.users(id) select id from app_users;
  `);
  await db.exec(migration('20261217161434_technician_account_binding'));
  await db.exec(migration('20261217163818_technician_auth_profile_sync'));
  await db.exec("alter table customers add column full_name text, add column phone text; update customers set full_name='Client name', phone='private phone'");
  await db.exec(migration('20261217170000_field_lifecycle'));
  await db.exec('create trigger managed_profile_sync after insert or update of raw_app_meta_data on auth.users for each row execute function user_access_private.apply_profile_change()');
  await query("insert into projects values(gen_random_uuid(),$1,'secret project'),(gen_random_uuid(),$2,'foreign project')",company,other);
  await db.exec('set role authenticated');
  await login(tech);
  assert.deepEqual((await query('select id from app_users')).map(x=>x.id),[tech]);
  assert.deepEqual(await query('select * from projects'),[]);
  await login(admin);
  assert.equal((await query('select id from app_users')).length,5);
  assert.equal((await query("select * from projects where name='secret project'")).length,1);
  assert.deepEqual(await query("select * from projects where name='foreign project'"),[]);
  await db.exec('reset role');
  const seed = (collection,id,data,tenant=company) => query('insert into jilco_realtime_data values($1,$2,$3,$4,now())',tenant,'jilco_'+collection,id,JSON.stringify(data));
  for(const id of ['A','B']) await seed('hr_employees',id,{status:'active',role:'technician',salary:6000});
  const account=uuid();
  const create = (id,employee) => query('insert into auth.users(id,raw_app_meta_data) values($1,$2)',id,
    JSON.stringify({managed_profile:{employee,role:'technician',actor:admin,status:'active',name:'Test'}}));
  await assert.rejects(create(account));
  await assert.rejects(create(account,'missing'));
  // Auth Admin first inserts a bare row, then attaches trusted app metadata.
  await query("insert into auth.users(id,raw_app_meta_data) values($1,'{}')",account);
  const attach = (employee, revision) => query('update auth.users set raw_app_meta_data=$2 where id=$1',account,
    JSON.stringify({managed_profile:{employee,revision,role:'technician',actor:admin,status:'active',name:'Test'}}));
  await assert.rejects(attach('missing',1));
  assert.deepEqual(await query('select id from app_users where id=$1',account),[]);
  await attach('A',2);
  await attach('B',3);
  assert.deepEqual(await query('select employee from field_private.members where account=$1',account),[{employee:'A'}]);
  const duplicate=uuid();
  await assert.rejects(create(duplicate,'A'), e=>e.code==='23505');
  assert.deepEqual(await query('select id from auth.users where id=$1',duplicate),[]);
  assert.deepEqual(await query('select id from app_users where id=$1',duplicate),[]);
  await db.exec('set role authenticated');
  await login(admin);
  const manage=(mode,employee)=>work('assign',{account,mode,employee});
  await manage('disable');
  assert.equal((await work()).users.find(u=>u.id===account).status,'inactive');
  await login(account);
  await assert.rejects(work());
  await login(admin);
  await work('assign',{account:tech,employee:'A'});
  await assert.rejects(manage('activate','A'));
  await manage('activate','B');
  await manage('remove');
  await db.exec('reset role');
  assert.equal((await query('select banned_until>now() banned from auth.users where id=$1',account))[0].banned,true);
  const visit = {contractId:'contract',status:'pending',technicianId:'A',assetId:'lift',laborCost:900,partsUsed:[{price:30}]};
  await seed('maintenance_contracts','contract',{location:'Site',amount:4500,customerId:'client'});
  await seed('maintenance_assets','lift',{customerId:'client',contractId:'contract',name:'Main elevator',serialNumber:'E-12'});
  await assert.rejects(seed('maintenance_visits','orphan',{...visit,contractId:'missing'}),e=>e.code==='23503');
  await assert.rejects(seed('maintenance_visits','bad-employee',{...visit,technicianId:'wrong'}));
  await seed('maintenance_contracts','different-contract',{customerId:'client'});
  await assert.rejects(seed('maintenance_visits','wrong-contract',{...visit,contractId:'different-contract'}));
  await assert.rejects(seed('maintenance_visits','bad-lift',{...visit,assetId:null}));
  await assert.rejects(seed('maintenance_contracts','foreign-client',{customerId:'different'}));
  await assert.rejects(query("delete from customers where legacy_id='client'"));
  await assert.rejects(query("delete from jilco_realtime_data where record_id='contract'"));
  await seed('maintenance_visits','unassigned',{contractId:'contract',status:'pending'});
  await query("update jilco_realtime_data set data=data||$1::jsonb where record_id='unassigned'",JSON.stringify({location:'new'}));
  await assert.rejects(query("update jilco_realtime_data set data=$1 where record_id='unassigned'",JSON.stringify({contractId:'contract',status:'pending'})),e=>e.code==='40001');
  assert.equal((await query("select data from jilco_realtime_data where record_id='legacy'"))[0].data.contractId,'lost');
  await seed('maintenance_visits','one',{...visit,id:'one',technicianId:null});
  await seed('maintenance_visits','two',visit);
  await seed('maintenance_visits','theirs',{...visit,technicianId:'B'});

  await seed('maintenance_tickets','ticket',{...visit,customerId:'client',status:'awaiting_parts',number:'TKT-398',description:'noise'});
  await seed('maintenance_tickets','hidden',{...visit,customerId:'client',technicianId:'B',status:'open'});
  await db.exec('set role anon');
  await assert.rejects(work());
  await db.exec('set role authenticated');
  await login(admin);
  assert.equal((await query('select * from payroll')).length,1);
  await query('select reserve_invoice_number(1)');
  await assert.rejects(work('assign',{account:foreign,employee:'A'}));
  await work('assign',{account:tech,employee:'A'});
  await assert.rejects(work('assign',{account:second,employee:'A'}));
  await work('assign',{account:second,employee:'B'});
  await work('assign',{account:engineer,mode:'engineer'});
  await work('template',{items:['Doors']});
  const dispatch = record => query("select public.save_maintenance_work_link('visit',$1,null,$2)",JSON.stringify(record),uuid());
  await dispatch({...visit,id:'one'});
  await assert.rejects(query("update jilco_realtime_data set data=data||'{\"status\":\"completed\"}'::jsonb where record_id='one'"),/اعتماد/);
  await assert.rejects(dispatch({...visit,id:'one',technicianId:'B'}),e=>e.code==='40001');
  await assert.rejects(dispatch({...visit,id:'no-parent',contractId:'absent'}));
  await assert.rejects(query("insert into jilco_realtime_data values($1,'jilco_maintenance_visits','one',$2,now()) on conflict(collection,record_id) do update set data=excluded.data",company,JSON.stringify({...visit,id:'one'})),e=>e.code==='40001');
  await login(tech);
  assert.deepEqual((await work()).jobs.map(j=>j.id).sort(),['one','ticket','two']);
  const assigned=(await work()).jobs;
  assert.match(assigned.find(j=>j.id==='one').number,/^WO-[0-9]+$/);
  assert.equal(assigned.find(j=>j.id==='ticket').number,'TKT-398');
  assert(assigned.every(j=>j.customer==='Client name' && j.asset==='Main elevator' && j.assetNumber==='E-12' && !j.phone));
  assert.doesNotMatch(JSON.stringify(await work()),/salary|price|laborCost|partsUsed|amount|4500/);
  assert.equal((await query('select * from app_users')).length,1);
  for (const table of ['payroll','jilco_realtime_data','storage.objects'])
    assert.deepEqual(await query('select * from '+table),[]);
  await assert.rejects(query('select * from field_private.reports'));
  await assert.rejects(query("select public.save_maintenance_work_link('visit',$1,null,$2)",JSON.stringify({...visit,id:'one'}),uuid()));
  await assert.rejects(query("insert into storage.objects values('company','new')"));
  assert.deepEqual(await query("update jilco_realtime_data set data='{}' returning *"),[]);
  assert.deepEqual(await query("delete from jilco_realtime_data returning *"),[]);
  await assert.rejects(query('select reserve_invoice_number(1)'));
  await assert.rejects(query("insert into payroll values(1)"));
  await assert.rejects(work('assign',{account:tech,employee:'B'}));
  await assert.rejects(work('template',{items:['override']}));
  await assert.rejects(work('start',{visit:'other'}));
  await assert.rejects(work('start',{visit:'legacy'}));
  await assert.rejects(work('start',{visit:'theirs'}));
  await assert.rejects(storage('bad'));
  await work('start',{visit:'one'});
  const stale = (await work()).jobs.find(j=>j.id==='one').report.id;
  await login(admin);
  await query("update jilco_realtime_data set data=data||'{\"technicianId\":\"B\"}'::jsonb where record_id='one'");
  await login(tech);
  await assert.rejects(storage(stale+'/'+uuid()+'/photo.jpg'));
  assert(!(await work()).jobs.some(j=>j.id==='one'));
  await login(second);
  await work('start',{visit:'one'});
  await login(admin);
  await query("update jilco_realtime_data set data=data||'{\"technicianId\":\"A\"}'::jsonb where record_id='one'");
  await login(tech);
  const ids=[];
  for (const key of ['one','two']) {
    await work('start',{visit:key});
    await assert.rejects(work('start',{visit:key}));
    const report=(await work()).jobs.find(j=>j.id===key).report;
    assert.deepEqual(report.items,['Doors']);
    const id=report.id, evidence=uuid(), path=id+'/'+evidence+'/';
    ids.push(id);
    const answers=[{result:key==='one'?'critical':'pass',notes:'Test fault',measure:'5'}];
    const payload={visit:key,id,evidence,answers,performed:"Inspection",condition:"stopped",approved:true,critical:false};
    await login(second);
    await assert.rejects(storage(path+'photo.jpg'));
    await assert.rejects(work('finish',payload));
    await login(tech);
    await storage(path+'photo.jpg');
    await assert.rejects(work('finish',payload));
    await storage(path+'signature.png');
    await assert.rejects(work('finish',payload));
    await storage(path+'before.jpg');
    await assert.rejects(work('finish',{...payload,performed:''}));
    await assert.rejects(work('finish',{...payload,answers:[]}));
    await assert.rejects(work('finish',{...payload,answers:[{...answers[0],result:'unknown'}]}));
    await work('finish',payload);
    await assert.rejects(work('finish',payload));
    await assert.rejects(work('approve',{id}));
    await assert.rejects(storage(id+'/'+uuid()+'/photo.jpg'));
    assert.deepEqual(await query("delete from storage.objects returning *"),[]);
    assert.deepEqual(await query("update storage.objects set name='changed' returning *"),[]);
    await login(second);
    assert.deepEqual(await query('select * from storage.objects'),[]);
    await login(tech);
  }
  const id=ids[0];
  for(const actor of [manager,foreign,admin,second]){
    await login(actor);
    assert.deepEqual((await work()).reports,[]);
    await assert.rejects(work('approve',{id}));
    assert.deepEqual(await query("select * from storage.objects where bucket_id='visit-proof'"),[]);
  }
  await login(engineer);
  assert.equal((await work()).reports.length,2);
  assert.equal((await query("select * from storage.objects where bucket_id='visit-proof'")).length,6);
  await assert.rejects(work('approve',{id}),/critical/);
  await assert.rejects(work('approve',{id:ids[1]}),/critical/);
  await assert.rejects(work('repair',{id,remedy:' '}));
  await work('repair',{id,remedy:'Verified correction'});
  await assert.rejects(work('approve',{id:ids[1]}),/critical/);
  await assert.rejects(work('complete',{id}));
  await work('approve',{id});
  await work('approve',{id:ids[1]});
  await login(tech);
  assert.equal((await work()).jobs.find(j=>j.id==='one').status,'approved');
  await assert.rejects(work('complete',{id}));
  await login(engineer);
  for (const id of ids) await work('complete',{id});
  await login(tech);
  assert.equal((await work()).jobs.find(j=>j.id==='one').status,'completed');
  const ticket={visit:'ticket',ticket:true};
  await work('start',ticket);
  const ticketId=(await work()).jobs.find(j=>j.id==='ticket').report.id;
  for(const result of ['critical','pass']){
    const evidence=uuid();
    for (const file of ['before.jpg','photo.jpg','signature.png']) await storage(ticketId+'/'+evidence+'/'+file);
    await work('finish',{...ticket,id:ticketId,evidence,performed:'Repair',condition:'stopped',
      answers:[{result,measure:'',notes:'test'}]});
    assert.equal((await work()).jobs.find(j=>j.id==='ticket').status,'review');
    await login(engineer);
    await assert.rejects(work('approve',{id:ticketId}),/critical/);
    if(result==='critical'){
      await work('correction',{id:ticketId,correction:'Check again'});
      await login(tech);
      assert.equal((await work()).jobs.find(j=>j.id==='ticket').status,'correction');
    }
  }
  await work('repair',{id:ticketId,remedy:'Checked again'});
  await work('approve',{id:ticketId});
  await work('complete',{id:ticketId});
  await login(tech);
  assert.equal((await work()).jobs.find(j=>j.id==='ticket').status,'completed');
  await login(engineer);
  await assert.rejects(work('approve',{id}));
  await db.exec('reset role');
  const row=(await query("select data from jilco_realtime_data where record_id='one'"))[0].data;
  assert.equal(row.laborCost,900);
  assert.equal(row.status,'completed');
  await assert.rejects(query("update jilco_realtime_data set data=data||'{\"status\":\"pending\"}'::jsonb where record_id='one'"));
  await assert.rejects(query("delete from jilco_realtime_data where record_id='one'"));
  assert.equal((await query("select data from jilco_realtime_data where record_id='one'"))[0].data.status,'completed');
  await query("update jilco_realtime_data set data='{}' where record_id='A'");
  await db.exec('set role authenticated');
  await login(tech);
  assert.deepEqual((await work()).jobs,[]);
  assert.deepEqual(await query('select * from storage.objects'),[]);
  await db.exec('reset role');
  await query("update app_users set status='inactive' where id=$1",tech);
  await db.exec('set role authenticated');
  await login(tech);
  await assert.rejects(work());
  assert.deepEqual(await query('select * from storage.objects'),[]);
  console.log('Field workflow and isolation passed');
} finally { await db.close(); }
