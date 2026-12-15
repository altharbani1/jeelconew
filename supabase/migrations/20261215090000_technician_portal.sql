begin;
create schema field_private;
revoke all on schema field_private from public,anon,authenticated;

create table field_private.members (
 company uuid not null, account uuid primary key references public.app_users(id) on delete cascade,
 employee text, unique(company,employee)
); -- null employee denotes an explicitly designated engineer
create table field_private.templates (
 company uuid primary key, items jsonb not null
);
create table field_private.reports (
 id uuid primary key default gen_random_uuid(), company uuid not null, visit text not null,
 account uuid not null, employee text not null, asset text not null, contract_id text, items jsonb not null,
 started timestamptz not null default now(), finished timestamptz, answers jsonb,
 evidence uuid, critical boolean, remedy text, repaired_by uuid, repaired_at timestamptz,
 engineer uuid, approved timestamptz, unique(company,visit)
);
create index field_critical on field_private.reports(company,asset) where critical and approved is null;
revoke all on all tables in schema field_private from public,anon,authenticated;
alter table field_private.members enable row level security;
alter table field_private.templates enable row level security;
alter table field_private.reports enable row level security;

create function field_private.office() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.app_users where id=auth.uid() and status='active'
 and role in ('admin','manager','accountant','sales'))
$$;
revoke all on function field_private.office() from public;
grant usage on schema field_private to authenticated;
grant execute on function field_private.office() to authenticated;

-- Restrictive policies intersect the existing tenant and permission policies.
do $$
declare t record;
begin
 for t in select c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in ('r','p')
 and not exists(select from pg_depend d where d.classid='pg_class'::regclass and d.objid=c.oid and d.deptype='e')
 loop
  if not t.relrowsecurity then
   execute format('alter table public.%I enable row level security',t.relname);
   execute format('create policy existing_office_access on public.%I for all to authenticated using ((select field_private.office()))',t.relname);
  end if;
  execute format('create policy field_isolation on public.%I as restrictive for all to authenticated using ((select field_private.office()) %s) with check ((select field_private.office()))',
    t.relname,case when t.relname='app_users' then 'or id=(select auth.uid())' else '' end);
 end loop;
end $$;

-- Existing definer routines bypass RLS. Preserve their signatures and privileges.
do $$
declare f record; guarded text;
begin
 for f in select p.oid,pg_get_functiondef(p.oid) as ddl from pg_proc p
 join pg_language l on l.oid=p.prolang
 where p.pronamespace='public'::regnamespace and p.prosecdef and l.lanname='plpgsql'
 and p.prokind='f' and p.prorettype<>'trigger'::regtype
 and p.proname in ('reserve_maintenance_number','reserve_maintenance_number_for_draft',
 'reserve_warranty_number','reserve_invoice_number','reserve_existing_invoice_number',
 'subcontract_certificate_action','pay_subcontract_certificate')
 loop
  guarded:=regexp_replace(f.ddl,'\mbegin\M',
   'begin if auth.uid() is not null and not field_private.office() then raise insufficient_privilege; end if;', 'i');
  if guarded=f.ddl then raise exception 'Cannot guard %',f.oid; end if;
  execute guarded;
 end loop;
end $$;

create function field_private.active_employee(c uuid, employee text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.jilco_realtime_data e where e.company_id=c and
 e.collection='jilco_hr_employees' and e.record_id=employee and e.data->>'status'='active'
 and (e.data->>'role'='technician' or e.data->>'department' like '%الصيانة%' or e.data->>'department' like '%التركيب%'))
$$;
revoke all on function field_private.active_employee(uuid,text) from public,anon,authenticated;

-- Validate new relationships, never backfill old rows or infer a lift by customer.
create function field_private.valid_links(c uuid, k text, j jsonb) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare
 client text := nullif(j->>'customerId','');
 contract text := nullif(j->>'contractId','');
 owner_id text;
 asset text := coalesce(nullif(j->>'assetId',''),nullif(j->>'elevatorId',''));
 employee text := nullif(j->>'technicianId','');
begin
 if k<>'jilco_maintenance_visits' and client is null then return false; end if;
 if k='jilco_maintenance_visits' or contract is not null then
  select data->>'customerId' into owner_id from public.jilco_realtime_data
   where company_id=c and collection='jilco_maintenance_contracts' and record_id=contract;
  if owner_id is null or (client is not null and client<>owner_id) then return false; end if;
  client:=owner_id;
 end if;
 if not exists(select from public.customers where company_id=c
    and coalesce(nullif(legacy_id,''),id::text)=client) then return false; end if;
 if k in ('jilco_maintenance_contracts','jilco_maintenance_assets') then return true; end if;
 if k='jilco_maintenance_visits' and nullif(j->>'assetId','') is null and employee is not null then return false; end if;
 if employee is not null and (asset is null or not field_private.active_employee(c,employee)) then return false; end if;
 return asset is null or exists(select from public.jilco_realtime_data
   where company_id=c and collection='jilco_maintenance_assets' and record_id=asset
     and data->>'customerId'=client
     and (contract is null or nullif(data->>'contractId','') is null or data->>'contractId'=contract));
end $$;
revoke all on function field_private.valid_links(uuid,text,jsonb) from public,anon,authenticated;

create function field_private.guard_work() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 c uuid:=coalesce(new.company_id,old.company_id);
 k text:=coalesce(new.collection,old.collection);
 changed boolean:=tg_op='INSERT';
begin
 if tg_op='UPDATE' then
  if (old.company_id,old.collection,old.record_id) is distinct from (new.company_id,new.collection,new.record_id)
     or old.data->'_revision' is distinct from new.data->'_revision' then
   raise exception 'تغيّر السجل على جهاز آخر. حدّث الصفحة قبل الحفظ.' using errcode='40001';
  end if;
  if old.data=new.data then return new; end if;
  new.data:=new.data||jsonb_build_object('_revision',gen_random_uuid());
  changed:=(old.data->>'customerId',old.data->>'contractId',old.data->>'assetId',old.data->>'elevatorId',old.data->>'technicianId')
    is distinct from (new.data->>'customerId',new.data->>'contractId',new.data->>'assetId',new.data->>'elevatorId',new.data->>'technicianId');
 end if;
 if tg_op<>'INSERT' and k='jilco_maintenance_visits' and exists(
    select from field_private.reports r where r.company=c and r.visit=old.record_id
     and (tg_op='DELETE' or (r.finished is not null and (changed or new.data->>'status' is distinct from 'completed'
        or new.data->>'workOrderStatus' is distinct from 'completed')))) then
  raise exception 'لا يمكن حذف زيارة لها تقرير أو تغيير إسناد تقرير مكتمل.';
 end if;
 if tg_op<>'INSERT' and (tg_op='DELETE' or old.data->>'customerId' is distinct from new.data->>'customerId'
    or (k='jilco_maintenance_assets' and old.data->>'contractId' is distinct from new.data->>'contractId')) then
  if k='jilco_maintenance_contracts' and exists(select from public.jilco_realtime_data d
     where d.company_id=c and d.collection in ('jilco_maintenance_visits','jilco_maintenance_assets','jilco_maintenance_tickets')
     and d.data->>'contractId'=old.record_id) then
   raise exception 'العقد مرتبط بسجلات صيانة.';
  elsif k='jilco_maintenance_assets' and exists(select from public.jilco_realtime_data d
     where d.company_id=c and d.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets')
     and coalesce(d.data->>'assetId',d.data->>'elevatorId')=old.record_id
     and (tg_op='DELETE' or d.data->>'contractId' is not null and d.data->>'contractId'<>new.data->>'contractId'
       or old.data->>'customerId' is distinct from new.data->>'customerId')) then
   raise exception 'المصعد مرتبط بسجلات صيانة.';
  end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 if k in ('jilco_maintenance_visits','jilco_maintenance_tickets') and
    (changed or old.data->>'ticketId' is distinct from new.data->>'ticketId'
     or old.data->>'visitId' is distinct from new.data->>'visitId') and exists(
     select from public.jilco_realtime_data other where other.company_id=c and
      ((k='jilco_maintenance_visits' and other.collection='jilco_maintenance_tickets' and other.record_id=new.data->>'ticketId')
      or (k='jilco_maintenance_tickets' and other.collection='jilco_maintenance_visits' and other.record_id=new.data->>'visitId'))
      and ((nullif(other.data->>'assetId','')<>nullif(new.data->>'assetId',''))
       or (nullif(other.data->>'contractId','')<>nullif(new.data->>'contractId','')))) then
    raise exception 'البلاغ والزيارة يشيران إلى مصعد أو عقد مختلف.';
 end if;
 if changed then
  perform 1 from public.jilco_realtime_data d where d.company_id=c and
   ((d.collection='jilco_maintenance_contracts' and d.record_id=new.data->>'contractId')
    or (d.collection='jilco_maintenance_assets' and d.record_id=coalesce(new.data->>'assetId',new.data->>'elevatorId'))
    or (d.collection='jilco_hr_employees' and d.record_id=new.data->>'technicianId')) for share;
  perform 1 from public.customers where company_id=c and coalesce(nullif(legacy_id,''),id::text)=new.data->>'customerId' for share;
  if not field_private.valid_links(c,k,new.data) then
   raise exception 'تحقق من العميل والعقد والمصعد والفني قبل الحفظ.' using errcode='23503';
  end if;
 end if;
 return new;
end $$;
revoke all on function field_private.guard_work() from public,anon,authenticated;
-- AFTER INSERT avoids treating an upsert of an existing legacy row as a new assignment.
create trigger field_insert after insert on public.jilco_realtime_data for each row
when (new.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets','jilco_maintenance_contracts','jilco_maintenance_assets'))
execute function field_private.guard_work();
create trigger field_change before update or delete on public.jilco_realtime_data for each row
when (old.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets','jilco_maintenance_contracts','jilco_maintenance_assets'))
execute function field_private.guard_work();

create function field_private.guard_client() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (new.company_id,coalesce(nullif(new.legacy_id,''),new.id::text))
  is not distinct from (old.company_id,coalesce(nullif(old.legacy_id,''),old.id::text)) then return new; end if;
 if exists(select from public.jilco_realtime_data d where d.company_id=old.company_id
  and d.collection in ('jilco_maintenance_contracts','jilco_maintenance_assets','jilco_maintenance_tickets')
  and d.data->>'customerId'=coalesce(nullif(old.legacy_id,''),old.id::text)) then
   raise exception 'العميل مرتبط بسجلات صيانة.' using errcode='23503';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function field_private.guard_client() from public,anon,authenticated;
create trigger field_client before update of company_id,legacy_id,id or delete on public.customers
 for each row execute function field_private.guard_client();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('visit-proof','visit-proof',false,4194304,array['image/jpeg','image/png']);
create function field_private.proof(path text, writing boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
 select from field_private.reports r
 join public.app_users u on u.company_id=r.company and u.id=auth.uid() and u.status='active'
 join field_private.members m on m.company=r.company and m.account=u.id
 where split_part(path,'/',1)=r.id::text
 and path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(photo[.]jpg|signature[.]png)$'
 and (case when writing then r.finished is null else split_part(path,'/',2)=r.evidence::text end)
 and ((u.role='technician' and r.account=u.id and r.employee=m.employee and field_private.active_employee(r.company,m.employee) and exists(
 select from public.jilco_realtime_data v where v.company_id=r.company and v.collection='jilco_maintenance_visits'
 and v.record_id=r.visit and v.data->>'technicianId'=m.employee))
 or (not writing and u.role in ('admin','manager') and m.employee is null)))
$$;
revoke all on function field_private.proof(text,boolean) from public;
grant execute on function field_private.proof(text,boolean) to authenticated;
create policy field_storage_scope on storage.objects as restrictive for all to authenticated
 using (case when bucket_id='visit-proof' then field_private.proof(name,false) else (select field_private.office()) end)
 with check (case when bucket_id='visit-proof' then field_private.proof(name,true) else (select field_private.office()) end);
create policy field_upload on storage.objects for insert to authenticated with check(bucket_id='visit-proof');
create policy field_download on storage.objects for select to authenticated using(bucket_id='visit-proof');
create policy field_no_update on storage.objects as restrictive for update to public using(bucket_id<>'visit-proof') with check(bucket_id<>'visit-proof');
create policy field_no_delete on storage.objects as restrictive for delete to public using(bucket_id<>'visit-proof');
create policy field_no_anon on storage.objects as restrictive for all to anon using(bucket_id<>'visit-proof');

create function public.field_work(action text default 'list', payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u public.app_users%rowtype; c uuid; emp text; reviewer boolean;
 r field_private.reports%rowtype; v jsonb; vid text:=payload->>'visit';
 checks jsonb; a jsonb:=payload->'answers'; folder uuid; critical_found boolean;
 target uuid; result jsonb; asset_key text;
begin
 select * into strict u from public.app_users where id=auth.uid() and status='active' for share;
 c:=u.company_id;
 if c is null or u.role is null or u.role not in ('admin','manager','technician') then raise insufficient_privilege; end if;
 select employee into emp from field_private.members where company=c and account=u.id for share;
 reviewer:=found and emp is null and u.role in ('admin','manager');
 if u.role='technician' and not field_private.active_employee(c,emp) then emp:=null; end if;
 select items into checks from field_private.templates where company=c;
 checks:=coalesce(checks,'["الأبواب / Doors / دروازے","الفرامل / Brakes / بریک","دوائر الأمان / Safety circuits / حفاظتی سرکٹس"]');
 if action='assign' and u.role='admin' then
  target:=(payload->>'account')::uuid;
  if payload->>'mode'='remove' then
   delete from field_private.members where company=c and account=target;
   return '{}';
  end if;
  if not exists(select from public.app_users t where t.id=target and t.company_id=c and t.status='active'
    and ((t.role in ('manager','admin') and payload->>'mode'='engineer' and payload->>'employee' is null)
    or (t.role='technician' and field_private.active_employee(c,payload->>'employee'))))
  then raise insufficient_privilege; end if;
  insert into field_private.members values(c,target,payload->>'employee')
  on conflict(account) do update set employee=excluded.employee where field_private.members.company=c;
  return '{}';
 elsif action='template' and (reviewer or u.role='admin') then
  checks:=payload->'items';
  if coalesce(jsonb_array_length(checks),0) not between 1 and 40 or exists(
   select from jsonb_array_elements(checks) x where jsonb_typeof(x)<>'string' or length(trim(x#>>'{}')) not between 1 and 140)
  then raise exception 'invalid template'; end if;
  insert into field_private.templates values(c,checks) on conflict(company) do update set items=excluded.items;
  return '{}';
 elsif action='list' then
  result:=jsonb_build_object('reviewer',reviewer,'items',checks,
   'reports',coalesce((select jsonb_agg(to_jsonb(q) order by q.started desc) from field_private.reports q
    where q.company=c and reviewer and q.finished is not null),'[]'));
  if u.role='admin' then
   result:=result||jsonb_build_object('users',(select jsonb_agg(jsonb_build_object('id',t.id,'name',t.full_name,'role',t.role,
    'employee',m.employee,'linked',m.account is not null)) from public.app_users t
    left join field_private.members m on m.account=t.id and m.company=c
    where t.company_id=c and t.status='active' and t.role in ('admin','manager','technician')));
  elsif u.role='technician' then
   result:=result||jsonb_build_object('linked',emp is not null,'jobs',coalesce((
    select jsonb_agg(jsonb_build_object('id',d.record_id,'visit',d.collection='jilco_maintenance_visits',
     'date',d.data->>'scheduledDate','time',d.data->>'startTime','location',coalesce(nullif(d.data->>'location',''),d.data->>'elevatorLocation',contract.data->>'location'),
     'asset',d.data->>'assetId','description',case when d.collection='jilco_maintenance_tickets' then d.data->>'description' end,
     'report',case when q.id is not null and q.contract_id is not distinct from (d.data->>'contractId')
      and q.asset=coalesce(nullif(d.data->>'assetId',''),'contract:'||(d.data->>'contractId')) then jsonb_build_object('id',q.id,'items',q.items) end) order by d.data->>'scheduledDate')
    from public.jilco_realtime_data d
    left join public.jilco_realtime_data contract on contract.company_id=c and contract.collection='jilco_maintenance_contracts'
      and contract.record_id=d.data->>'contractId'
    left join field_private.reports q on q.company=c and q.visit=d.record_id
     and d.collection='jilco_maintenance_visits' and q.account=u.id and q.employee=emp
    where d.company_id=c and d.data->>'technicianId'=emp and field_private.valid_links(c,d.collection,d.data) and
    ((d.collection='jilco_maintenance_visits' and q.finished is null and d.data->>'status' in ('pending','rescheduled','missed')
      and coalesce(d.data->>'workOrderStatus','') not in ('cancelled','completed'))
    or (d.collection='jilco_maintenance_tickets' and d.data->>'status' not in ('closed','resolved','cancelled')))),'[]'));
  end if;
  return result;
 end if;
 if action in ('repair','approve') and reviewer then
  select * into strict r from field_private.reports where company=c and id=(payload->>'id')::uuid
   and finished is not null and approved is null and account<>u.id for update;
  if action='repair' and r.critical and r.remedy is null and jsonb_typeof(payload->'remedy')='string' and length(trim(payload->>'remedy')) between 5 and 2000 then
   update field_private.reports set remedy=trim(payload->>'remedy'),repaired_by=u.id,repaired_at=now() where id=r.id;
  elsif action='approve' then
   perform pg_advisory_xact_lock(hashtextextended('field-review:'||c,0));
   if exists(select from field_private.reports x where x.company=c and x.critical
    and (x.asset=r.asset or (x.contract_id=r.contract_id and (x.asset like 'contract:%' or r.asset like 'contract:%')))
    and x.approved is null and (x.remedy is null or (x.id<>r.id and (not r.critical or (x.finished,x.id)<(r.finished,r.id)))))
   then raise exception 'critical'; end if;
   update field_private.reports set engineer=u.id,approved=now() where id=r.id;
  else raise insufficient_privilege; end if;
  return '{}';
 end if;
 if u.role<>'technician' or emp is null or action is null or action not in ('start','finish') then raise insufficient_privilege; end if;
 select data into strict v from public.jilco_realtime_data where company_id=c and collection='jilco_maintenance_visits'
  and record_id=vid and data->>'technicianId'=emp and data->>'status' in ('pending','rescheduled','missed')
  and coalesce(data->>'workOrderStatus','') not in ('completed','cancelled') for update;
 if not field_private.valid_links(c,'jilco_maintenance_visits',v) then raise insufficient_privilege; end if;
 asset_key:=v->>'assetId';
 if action='start' then
  insert into field_private.reports(company,visit,account,employee,asset,contract_id,items) values(c,vid,u.id,emp,asset_key,v->>'contractId',checks)
   on conflict(company,visit) do update set account=u.id,employee=emp,started=now(),items=checks,asset=asset_key,contract_id=v->>'contractId',id=gen_random_uuid()
   where reports.finished is null and (reports.account<>u.id or reports.employee<>emp or reports.asset<>asset_key or reports.contract_id is distinct from (v->>'contractId'));
  if not found then raise exception 'already started'; end if;
  v:=v||jsonb_build_object('actualStartAt',now(),'workOrderStatus','in_progress');
 else
  select * into strict r from field_private.reports where company=c and visit=vid and employee=emp and account=u.id
   and id=(payload->>'id')::uuid and finished is null and asset=asset_key and contract_id is not distinct from (v->>'contractId') for update;
  if jsonb_typeof(a) is distinct from 'array' or jsonb_array_length(a)<>jsonb_array_length(r.items)
    or length(a::text)>64000 or exists(select from jsonb_array_elements(a) x where
     (x-'result'-'measure'-'notes')<>'{}' or coalesce(x->>'result','') not in ('pass','fail','critical') or jsonb_typeof(x->'measure') is distinct from 'string'
     or length(x->>'measure')>80 or length(x->>'notes')>800 or jsonb_typeof(x->'notes') is distinct from 'string' or (x->>'result'='critical' and trim(x->>'notes')=''))
  then raise exception 'invalid inspection'; end if;
  critical_found:=exists(select from jsonb_array_elements(a) x where x->>'result'='critical');
  folder:=(payload->>'evidence')::uuid;
  if (select count(*) from storage.objects where bucket_id='visit-proof' and name in
   (r.id||'/'||folder||'/photo.jpg',r.id||'/'||folder||'/signature.png'))<>2 then raise exception 'missing proof'; end if;
  perform pg_advisory_xact_lock(hashtextextended('field-review:'||c,0));
  update field_private.reports set answers=a,finished=now(),critical=critical_found,evidence=folder where id=r.id;
  v:=v||jsonb_build_object('actualEndAt',now(),'actualDurationMinutes',round(extract(epoch from now()-r.started)/60),
   'completedDate',(now() at time zone 'Asia/Riyadh')::date,'status','completed','workOrderStatus','completed',
   'workOrderResult',case when critical_found then 'خلل حرج — يمنع التشغيل' else 'بانتظار مراجعة المهندس' end);
 end if;
 update public.jilco_realtime_data set data=v,updated_at=now() where company_id=c and collection='jilco_maintenance_visits' and record_id=vid;
 return '{}';
end $$;
revoke all on function public.field_work(text,jsonb) from public,anon;
grant execute on function public.field_work(text,jsonb) to authenticated;
commit;
