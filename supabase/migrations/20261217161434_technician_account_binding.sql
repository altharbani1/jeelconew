begin;

create function field_private.bind_employee(c uuid, target uuid, emp text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.jilco_realtime_data where company_id=c and collection='jilco_hr_employees'
    and record_id=emp for share;
  if not found or not field_private.active_employee(c,emp) or not exists(
    select from public.app_users where id=target and company_id=c and role='technician'
  ) then raise exception 'Invalid technician employee'; end if;
  insert into field_private.members values(c,target,emp)
  on conflict(account) do update set employee=excluded.employee where field_private.members.company=c;
  if not found then raise insufficient_privilege; end if;
end $$;
revoke all on function field_private.bind_employee(uuid,uuid,text) from public,anon,authenticated;

-- Release inactive assignments only. Reports keep both original identifiers.
create function field_private.release_member() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='inactive' or new.role is distinct from old.role or new.company_id is distinct from old.company_id then
    delete from field_private.members where account=old.id and company=old.company_id;
  end if;
  return new;
end $$;
revoke all on function field_private.release_member() from public,anon,authenticated;
create trigger release_field_member after update of status,role,company_id on public.app_users
for each row execute function field_private.release_member();

delete from field_private.members m using public.app_users u
where m.account=u.id and m.company=u.company_id and m.employee is not null
and (u.status='inactive' or u.role<>'technician');

create or replace function user_access_private.apply_profile_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare change jsonb := new.raw_app_meta_data->'managed_profile'; company uuid; permissions text[];
begin
  if change is null then return new; end if;
  if tg_op='UPDATE' then
    if old.raw_app_meta_data->'managed_profile' is not distinct from change then return new; end if;
  end if;
  select company_id into company from public.app_users where id=(change->>'actor')::uuid and role='admin' and status='active' for share;
  if company is null then raise exception 'Active company administrator required'; end if;
  if jsonb_typeof(change->'permissions')='array' then
    permissions := array(select jsonb_array_elements_text(change->'permissions'));
  end if;
  insert into public.app_users(id,company_id,email,full_name,role,status,custom_permissions)
    values(new.id,company,new.email,change->>'name',change->>'role',change->>'status',permissions)
    on conflict(id) do update set email=excluded.email,full_name=excluded.full_name,
      role=excluded.role,status=excluded.status,
      custom_permissions=case when change ? 'permissions' then excluded.custom_permissions else public.app_users.custom_permissions end
    where public.app_users.company_id=excluded.company_id;
  if not found then raise exception 'User not found in company'; end if;
  if change->>'role'='technician' then
    if tg_op='INSERT' then
      perform field_private.bind_employee(company,new.id,change->>'employee');
    elsif change->>'status'='active' and not exists(
      select from field_private.members m where m.account=new.id and m.company=(select company_id from public.app_users where id=new.id)
      and field_private.active_employee(m.company,m.employee)
    ) then raise exception 'Technician must be linked'; end if;
  end if;
  return new;
end $$;

create or replace function public.field_work(action text default 'list', payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u public.app_users%rowtype; c uuid; emp text; reviewer boolean;
 r field_private.reports%rowtype; v jsonb; vid text:=payload->>'visit';
 checks jsonb; a jsonb:=payload->'answers'; folder uuid; critical_found boolean;
 target uuid; target_role text; target_status text; mode text:=coalesce(payload->>'mode','link'); result jsonb; asset_key text;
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
  select role,status into strict target_role,target_status from public.app_users
    where company_id=c and id=target for update;
  if target_role='technician' then
    if mode in ('disable','remove') then
      update public.app_users set status='inactive' where id=target;
      update auth.users set banned_until=now()+interval '100 years' where id=target and (banned_until is null or banned_until<=now());
    elsif (mode='link' and target_status='active') or (mode='activate' and target_status='inactive') then
      perform field_private.bind_employee(c,target,payload->>'employee');
      if mode='activate' then
        update public.app_users set status='active' where id=target;
        update auth.users set banned_until=null where id=target and
          banned_until>now()+interval '80 years' and isfinite(banned_until);
      end if;
    else raise insufficient_privilege; end if;
  elsif target_role in ('admin','manager') and target_status='active' then
    if mode='remove' then
      delete from field_private.members where company=c and account=target;
    elsif mode='engineer' and payload->>'employee' is null then
      insert into field_private.members values(c,target,null)
      on conflict(account) do update set employee=null where field_private.members.company=c;
    else raise insufficient_privilege; end if;
  else raise insufficient_privilege; end if;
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
   result:=result||jsonb_build_object('users',(select jsonb_agg(jsonb_build_object('id',t.id,'name',t.full_name,'role',t.role,'status',t.status,
    'employee',m.employee,'linked',m.account is not null)) from public.app_users t
    left join field_private.members m on m.account=t.id and m.company=c
    where t.company_id=c and (t.role='technician' or (t.status='active' and t.role in ('admin','manager')))));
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
commit;
