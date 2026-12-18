begin;

-- The schedule index starts with date. Dispatch and polling need employee first.
create index field_work_employee_idx on public.jilco_realtime_data
 (company_id,(data->>'technicianId'),collection,record_id)
 where collection in ('jilco_maintenance_visits','jilco_maintenance_tickets') and data->>'technicianId' is not null;

create function public.maintenance_dispatch_staff() returns text[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(m.employee order by m.employee),'{}'::text[])
 from public.app_users actor
 join field_private.members m on m.company=actor.company_id
 join public.app_users t on t.id=m.account and t.company_id=m.company
 join auth.users a on a.id=t.id
 where actor.id=auth.uid() and actor.status='active' and actor.role<>'technician'
 and (public.maintenance_permission('manage_maintenance_tickets') or public.maintenance_permission('manage_maintenance_schedule'))
 and t.role='technician' and t.status='active' and (a.banned_until is null or a.banned_until<=now())
 and field_private.active_employee(m.company,m.employee)
$$;
revoke all on function public.maintenance_dispatch_staff() from public,anon;
grant execute on function public.maintenance_dispatch_staff() to authenticated;

-- Read only assigned rows; changes to report review do not always touch the work row.
create function field_private.queue_revision(c uuid, actor uuid, emp text) returns text
language sql stable security definer set search_path='' as $$
 select md5(jsonb_build_array(emp,jsonb_agg(jsonb_build_array(d.collection,d.record_id,d.xmin::text,q.xmin::text)
   order by d.collection,d.record_id))::text)
 from public.jilco_realtime_data d
 left join field_private.reports q on q.company=c and q.account=actor and q.visit=d.record_id
  and q.ticket=(d.collection='jilco_maintenance_tickets')
 where d.company_id=c and d.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets')
  and d.data->>'technicianId'=emp
$$;
revoke all on function field_private.queue_revision(uuid,uuid,text) from public,anon,authenticated;

-- Notify just the affected accounts. No work data or employee identifiers are
-- published. Reassignments invalidate both the previous and the new queue.
create table public.maintenance_invalidation (
 account uuid primary key,
 revision uuid not null default gen_random_uuid()
);
alter table public.maintenance_invalidation enable row level security;
revoke all on public.maintenance_invalidation from public,anon,authenticated;
grant select on public.maintenance_invalidation to authenticated;
create policy own_technician_queue on public.maintenance_invalidation for select to authenticated
 using (account=(select auth.uid()) and (select exists(
   select from public.app_users where id=auth.uid() and role='technician' and status='active')));

create function field_private.invalidate_queue() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 c uuid; prior_emp text; next_emp text;
begin
 if tg_table_schema='field_private' then
  c:=new.company;
  prior_emp:=old.employee;
  next_emp:=new.employee;
 else
  c:=coalesce(new.company_id,old.company_id);
  prior_emp:=old.data->>'technicianId';
  next_emp:=new.data->>'technicianId';
 end if;
 if prior_emp is null and next_emp is null then return null; end if;
 insert into public.maintenance_invalidation(account)
   select m.account from field_private.members m where m.company=c and m.employee in (prior_emp,next_emp)
   order by m.account
 on conflict(account) do update set revision=excluded.revision
   where maintenance_invalidation.xmin::text<>pg_current_xact_id()::text;
 return null;
end $$;
revoke all on function field_private.invalidate_queue() from public,anon,authenticated;
create trigger invalidate_dispatch after insert or update of data on public.jilco_realtime_data
 for each row when (new.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets'))
 execute function field_private.invalidate_queue();
create trigger invalidate_removed_dispatch after delete on public.jilco_realtime_data
 for each row when (old.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets'))
 execute function field_private.invalidate_queue();
create trigger invalidate_report after update on field_private.reports
 for each row execute function field_private.invalidate_queue();
do $$
begin
 if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables)
   and not exists(select from pg_publication_tables where pubname='supabase_realtime'
     and schemaname='public' and tablename='maintenance_invalidation') then
  alter publication supabase_realtime add table public.maintenance_invalidation;
 end if;
end $$;

-- Reciprocal links are saved in two statements by the office RPC. Validate final
-- state at commit, including direct table writes. A single visit owns dispatch.
create function field_private.check_work_pair() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 is_ticket boolean:=new.collection='jilco_maintenance_tickets';
 t jsonb; v jsonb; tid text; vid text;
begin
 if tg_op='UPDATE' and exists (
   select from public.jilco_realtime_data d where d.company_id=new.company_id
     and ((is_ticket and d.collection='jilco_maintenance_visits' and d.record_id=old.data->>'visitId'
       and d.data->>'ticketId'=new.record_id and old.data->>'visitId' is distinct from new.data->>'visitId')
      or (not is_ticket and d.collection='jilco_maintenance_tickets' and d.record_id=old.data->>'ticketId'
       and d.data->>'visitId'=new.record_id and old.data->>'ticketId' is distinct from new.data->>'ticketId'))
 ) then raise exception 'يجب فك الربط من الطرفين.' using errcode='23514'; end if;
 if is_ticket then
  tid:=new.record_id;
  select data into t from public.jilco_realtime_data where company_id=new.company_id and collection=new.collection and record_id=tid;
  vid:=nullif(t->>'visitId','');
  if vid is null then return null; end if;
  select data into v from public.jilco_realtime_data where company_id=new.company_id and collection='jilco_maintenance_visits' and record_id=vid for share;
 else
  vid:=new.record_id;
  select data into v from public.jilco_realtime_data where company_id=new.company_id and collection=new.collection and record_id=vid;
  tid:=nullif(v->>'ticketId','');
  if tid is null then return null; end if;
  select data into t from public.jilco_realtime_data where company_id=new.company_id and collection='jilco_maintenance_tickets' and record_id=tid for share;
 end if;
 if t->>'visitId' is distinct from vid or v->>'ticketId' is distinct from tid
    or coalesce(nullif(t->>'assetId',''),t->>'elevatorId') is distinct from v->>'assetId'
    or nullif(t->>'technicianId','') is distinct from nullif(v->>'technicianId','')
    or (t->>'contractId' is not null and t->>'contractId' is distinct from v->>'contractId')
    or not exists(select from public.jilco_realtime_data k where k.company_id=new.company_id
      and k.collection='jilco_maintenance_contracts' and k.record_id=v->>'contractId' and k.data->>'customerId'=t->>'customerId')
    or (coalesce(t->>'status' in ('resolved','closed'),false) <> coalesce(v->>'status'='completed',false))
    or (coalesce(t->>'status'='cancelled',false) <> coalesce(v->>'status'='cancelled',false))
 then raise exception 'تحقق من تطابق البلاغ والزيارة والمصعد والفني والحالة.' using errcode='23514'; end if;
 return null;
end $$;
revoke all on function field_private.check_work_pair() from public,anon,authenticated;
create constraint trigger check_work_pair after insert or update on public.jilco_realtime_data
 deferrable initially deferred for each row
 when ((new.collection='jilco_maintenance_visits' and new.data->>'ticketId' is not null)
    or (new.collection='jilco_maintenance_tickets' and new.data->>'visitId' is not null))
 execute function field_private.check_work_pair();
create constraint trigger check_old_work_pair after update on public.jilco_realtime_data
 deferrable initially deferred for each row
 when ((old.collection='jilco_maintenance_visits' and old.data->>'ticketId' is not null and new.data->>'ticketId' is null)
    or (old.collection='jilco_maintenance_tickets' and old.data->>'visitId' is not null and new.data->>'visitId' is null))
 execute function field_private.check_work_pair();

create or replace function field_private.jobs(c uuid,actor uuid,emp text) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',d.record_id,'visit',not x.ticket,
  'number',case when d.data->>'number' ~ '^[[:alnum:]/ -]{1,30}$' and d.data->>'number'<>d.record_id
    then d.data->>'number' else (case when x.ticket then 'TKT-' else 'WO-' end)||ref.reference end,
  'customer',cl.full_name,'project',coalesce(nullif(k.data->>'projectName',''),a.data->>'projectName'),
  'building',coalesce(a.data->>'buildingName',k.data->>'buildingName',k.data->>'projectName'),
  'asset',nullif(a.data->>'name',a.record_id),
  'assetNumber',coalesce(nullif(d.data->>'elevatorNumber',''),nullif(a.data->>'serialNumber',''),k.data->>'machineNumber'),
  'assetType',coalesce(a.data->>'elevatorType',k.data->>'elevatorType'),
  'location',coalesce(nullif(d.data->>'location',''),nullif(d.data->>'elevatorLocation',''),nullif(a.data->>'location',''),k.data->>'location'),
  'description',coalesce(nullif(d.data->>'description',''),linked.data->>'description',d.data->>'workOrderNotes'),
  'instructions',coalesce(d.data->>'engineerInstructions',d.data->>'workOrderNotes'),
  'phone',case when (q.finished is null or q.correction is not null) and d.data->>'technicianContactAllowed'='true' then cl.phone end,
  'assignedAt',ref.assigned,'date',coalesce(nullif(d.data->>'scheduledDate',''),left(x.due,10)),
  'time',coalesce(nullif(d.data->>'startTime',''),substring(x.due from 12 for 5)),
  'priority',case when d.data->>'priority' in ('low','high','critical') then d.data->>'priority' else 'medium' end,
  'status',case when q.completed is not null then 'completed' when q.approved is not null then 'approved'
    when q.correction is not null then 'correction' when q.finished is not null then 'review'
    when q.started is not null then 'in_progress' else 'assigned' end,
  'correction',q.correction,
  'report',case when q.id is not null then jsonb_build_object('id',q.id,'items',q.items,'started',q.started,
    'finished',q.finished,'approved',q.approved,'completed',q.completed,'corrected_at',q.corrected_at,
    'correction',q.correction,'critical',q.critical,'notes',q.notes,'faults',q.faults,'performed',q.performed,
    'answers',q.answers,'condition',q.condition,'remedy',q.remedy) end
 ) order by q.completed nulls first, d.data->>'scheduledDate',ref.reference),'[]'::jsonb)
 from public.jilco_realtime_data d
 join field_private.dispatch ref on ref.company=c and ref.kind=d.collection and ref.record=d.record_id
 cross join lateral (select d.collection='jilco_maintenance_tickets' ticket,
  coalesce(d.data->>'slaResolutionDueDate',d.data->>'slaDueDate') due) x
 join public.jilco_realtime_data a on a.company_id=c and a.collection='jilco_maintenance_assets'
  and a.record_id=coalesce(nullif(d.data->>'assetId',''),d.data->>'elevatorId')
 left join public.jilco_realtime_data k on k.company_id=c and k.collection='jilco_maintenance_contracts'
  and k.record_id=coalesce(nullif(d.data->>'contractId',''),a.data->>'contractId') and k.data->>'customerId'=a.data->>'customerId'
 join public.customers cl on cl.company_id=c and coalesce(nullif(cl.legacy_id,''),cl.id::text)=a.data->>'customerId'
 left join public.jilco_realtime_data linked on not x.ticket and linked.company_id=c and linked.collection='jilco_maintenance_tickets'
  and linked.record_id=d.data->>'ticketId' and linked.data->>'visitId'=d.record_id
  and linked.data->>'technicianId'=emp and linked.data->>'customerId'=a.data->>'customerId'
 left join field_private.reports q on q.company=c and q.visit=d.record_id and q.ticket=x.ticket
  and q.account=actor and q.employee=emp and q.asset=a.record_id
  and q.contract_id is not distinct from (d.data->>'contractId')
 where d.company_id=c and d.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets')
 and (not x.ticket or nullif(d.data->>'visitId','') is null)
 and d.data->>'technicianId'=emp and field_private.valid_links(c,d.collection,d.data)
 and (q.finished is not null or (not x.ticket and d.data->>'status' in ('pending','rescheduled','missed')
  and coalesce(d.data->>'workOrderStatus','') not in ('completed','cancelled'))
  or (x.ticket and d.data->>'status' not in ('closed','resolved','cancelled')))
$$;
-- The office RPC and direct writes run as authenticated. Definer operations
-- (field_work and its reviewed transitions) have their own authorization.
create function field_private.office_write() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
 ticket boolean:=coalesce(new.collection,old.collection)='jilco_maintenance_tickets';
 linked_change boolean;
begin
 if tg_op='UPDATE' and old.collection is distinct from new.collection then raise insufficient_privilege; end if;
 if current_user='authenticated' then
  linked_change:=tg_op<>'DELETE' and (
    (new.data->>'ticketId',new.data->>'visitId') is distinct from (old.data->>'ticketId',old.data->>'visitId')
    or (not ticket and new.data->>'ticketId' is not null and
        (new.data->>'technicianId',new.data->>'status',new.data->>'workOrderStatus') is distinct from
        (old.data->>'technicianId',old.data->>'status',old.data->>'workOrderStatus')));
  if not public.maintenance_permission('view_maintenance')
    or ((ticket or linked_change) and not public.maintenance_permission('manage_maintenance_tickets'))
    or ((not ticket or linked_change) and not public.maintenance_permission('manage_maintenance_schedule'))
  then raise insufficient_privilege; end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function field_private.office_write() from public,anon,authenticated;
create trigger office_work_write before insert or update on public.jilco_realtime_data
 for each row when (new.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets'))
 execute function field_private.office_write();
create trigger office_work_delete before delete on public.jilco_realtime_data
 for each row when (old.collection in ('jilco_maintenance_visits','jilco_maintenance_tickets'))
 execute function field_private.office_write();
create trigger protect_maintenance_collection before update of collection on public.jilco_realtime_data
 for each row when (old.collection is distinct from new.collection and new.collection in
   ('jilco_maintenance_contracts','jilco_maintenance_assets','jilco_maintenance_visits','jilco_maintenance_tickets'))
 execute function field_private.office_write();

create or replace function field_private.guard_work() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 c uuid:=coalesce(new.company_id,old.company_id);
 k text:=coalesce(new.collection,old.collection);
 linked_visit jsonb;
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
 if tg_op<>'DELETE' and k in ('jilco_maintenance_visits','jilco_maintenance_tickets') then
  if tg_op='INSERT' or (new.data->>'status',new.data->>'workOrderStatus') is distinct from
       (old.data->>'status',old.data->>'workOrderStatus') then
   if k='jilco_maintenance_visits' then
    if coalesce(new.data->>'status','') not in ('pending','rescheduled','missed','completed','cancelled')
      or coalesce(new.data->>'workOrderStatus','not_started') not in ('not_started','in_progress','on_hold','completed','cancelled')
      or ((new.data->>'status'='completed') <> coalesce(new.data->>'workOrderStatus'='completed',false))
      or ((new.data->>'status'='cancelled') <> coalesce(new.data->>'workOrderStatus'='cancelled',false))
    then raise exception 'حالة الزيارة وأمر العمل غير متطابقتين.' using errcode='23514'; end if;
   else
    if coalesce(new.data->>'status','') not in ('open','in_progress','on_hold','awaiting_parts','awaiting_customer','resolved','closed','cancelled')
      or new.data->>'workOrderStatus' is not null
    then raise exception 'حالة التذكرة غير صالحة.' using errcode='23514'; end if;
    if new.data->>'status' is distinct from old.data->>'status'
       and (new.data->>'status'='closed' or old.data->>'status'='closed')
       and (not public.maintenance_permission('close_maintenance_tickets')
         or (new.data->>'status'='closed' and old.data->>'status' is distinct from 'resolved'))
    then raise insufficient_privilege; end if;
   end if;
  end if;
  if k='jilco_maintenance_tickets' and new.data->>'visitId' is not null and old.data->>'visitId' is distinct from new.data->>'visitId' then
   select data into linked_visit from public.jilco_realtime_data where company_id=c and collection='jilco_maintenance_visits'
     and record_id=new.data->>'visitId' for share;
   if found and tg_op='UPDATE' then
    new.data:=(new.data-'technicianId')||jsonb_strip_nulls(jsonb_build_object('technicianId',linked_visit->>'technicianId'));
    changed:=true;
   end if;
  end if;
  if changed and nullif(new.data->>'technicianId','') is not null then
   if (k='jilco_maintenance_visits' and coalesce(new.data->>'status','') not in ('pending','rescheduled','missed'))
    or (k='jilco_maintenance_tickets' and coalesce(new.data->>'status','') not in ('open','in_progress','on_hold','awaiting_parts','awaiting_customer'))
    or new.data->>'workOrderStatus' in ('completed','cancelled')
   then raise exception 'لا يمكن إسناد أمر عمل غير مفتوح.' using errcode='23514'; end if;
   perform 1 from public.jilco_realtime_data a where a.company_id=c and a.collection='jilco_maintenance_assets'
     and a.record_id=coalesce(nullif(new.data->>'assetId',''),new.data->>'elevatorId')
     and coalesce(a.data->>'status','active')='active' for share;
   if not found then raise exception 'اختر مصعدًا نشطًا.' using errcode='23503'; end if;
   perform 1 from field_private.members m
    join public.app_users t on t.id=m.account and t.company_id=c
    join auth.users a on a.id=t.id
    where m.company=c and m.employee=new.data->>'technicianId' and t.role='technician' and t.status='active'
      and (a.banned_until is null or a.banned_until<=now()) for share of m,t,a;
   if not found then raise exception 'اختر فنيًا مرتبطًا بحساب نشط.' using errcode='23503'; end if;
  end if;
  if nullif(new.data->>'assetId','')<>nullif(new.data->>'elevatorId','') then
   raise exception 'معرّفات المصعد غير متطابقة.';
  end if;
  if (new.data->>'ticketId',new.data->>'visitId') is distinct from (old.data->>'ticketId',old.data->>'visitId')
    and exists(select from field_private.reports r where r.company=c and r.ticket=(k='jilco_maintenance_tickets') and r.visit=new.record_id)
  then raise exception 'لا يمكن تغيير الربط بعد بدء التقرير.'; end if;
 end if;
 -- Assigned orders cannot be closed directly by the office before review.
 if tg_op<>'DELETE' and k in ('jilco_maintenance_visits','jilco_maintenance_tickets')
    and coalesce(nullif(new.data->>'technicianId',''),nullif(old.data->>'technicianId','')) is not null
    and (new.data->>'status' in ('completed','resolved','closed') or new.data->>'workOrderStatus'='completed')
    and (tg_op='INSERT' or coalesce(old.data->>'status','') not in ('completed','resolved','closed'))
    and not exists(select from field_private.reports r where r.company=c and r.visit=new.record_id
      and r.ticket=(k='jilco_maintenance_tickets') and r.completed is not null and r.approved is not null)
    and not (k='jilco_maintenance_tickets' and exists(
      select from field_private.reports r join public.jilco_realtime_data v on v.company_id=c
       and v.collection='jilco_maintenance_visits' and v.record_id=r.visit and v.data->>'ticketId'=new.record_id
      where r.company=c and not r.ticket and r.visit=new.data->>'visitId' and r.approved is not null and r.completed is not null))
 then raise exception 'يجب اعتماد التقرير الهندسي وإكمال أمر العمل أولاً'; end if;
 if tg_op<>'INSERT' and k in ('jilco_maintenance_visits','jilco_maintenance_tickets') and exists(
    select from field_private.reports r where r.company=c and r.visit=old.record_id
      and r.ticket=(k='jilco_maintenance_tickets')
      and (tg_op='DELETE' or (changed and r.finished is not null)
        or (r.completed is null and r.performed is not null and
          (new.data->>'status' in ('completed','closed','resolved','cancelled')
           or new.data->>'workOrderStatus' in ('completed','cancelled')))
        or (r.finished is null and (new.data->>'status' in ('completed','closed','resolved')
           or new.data->>'workOrderStatus'='completed'))
        or ((r.completed is not null or (r.finished is not null and r.performed is null))
            and case when r.ticket then coalesce(new.data->>'status','') not in ('resolved','closed')
                else new.data->>'status' is distinct from 'completed' or new.data->>'workOrderStatus' is distinct from 'completed' end))
 ) then
   raise exception 'Protected field report';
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


-- Mirror authoritative visit assignments and reviewed states atomically.
create function field_private.sync_visit_ticket() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 c uuid:=new.company_id; tid text:=new.data->>'ticketId'; t jsonb; r field_private.reports%rowtype;
 target text; event_id text;
begin
 select data into t from public.jilco_realtime_data where company_id=c and collection='jilco_maintenance_tickets'
   and record_id=tid and data->>'visitId'=new.record_id for update;
 if not found then return null; end if;
 target:=t->>'status';
 if new.data->>'status'='completed' and old.data->>'status' is distinct from 'completed' then
  select * into strict r from field_private.reports where company=c and not ticket and visit=new.record_id
    and completed is not null and approved is not null and employee=new.data->>'technicianId';
  target:='resolved';
  t:=t||jsonb_build_object('resolution',r.performed,'resolvedAt',now(),'resolvedDate',(now() at time zone 'Asia/Riyadh')::date);
 elsif new.data->>'status'='cancelled' and old.data->>'status' is distinct from 'cancelled' then
  if not public.maintenance_permission('manage_maintenance_tickets') or not public.maintenance_permission('manage_maintenance_schedule')
    then raise insufficient_privilege; end if;
  target:='cancelled';
 elsif new.data->>'workOrderStatus'='in_progress' and old.data->>'workOrderStatus' is distinct from 'in_progress' then
  target:='in_progress';
  t:=t||jsonb_build_object('firstResponseAt',coalesce(t->>'firstResponseAt',now()::text));
 end if;
 if t->>'technicianId' is distinct from new.data->>'technicianId' or t->>'status' is distinct from target then
  update public.jilco_realtime_data set data=(t-'technicianId')||jsonb_strip_nulls(jsonb_build_object(
    'technicianId',new.data->>'technicianId','status',target,'lastUpdatedAt',now())),updated_at=now()
    where company_id=c and collection='jilco_maintenance_tickets' and record_id=tid;
 end if;
 if r.id is not null then
  if public.maintenance_permission('close_maintenance_tickets') then
   target:='closed';
   update public.jilco_realtime_data set data=data||jsonb_build_object('status',target,'closedAt',now()),updated_at=now()
     where company_id=c and collection='jilco_maintenance_tickets' and record_id=tid;
  end if;
  event_id:='field-complete-'||r.id;
  insert into public.jilco_realtime_data(company_id,collection,record_id,data,updated_at)
   values(c,'jilco_maintenance_ticket_events',event_id,jsonb_build_object('id',event_id,'ticketId',tid,
    'type','status_changed','description','اكتملت الزيارة المعتمدة','actorId',auth.uid(),'createdAt',now(),
    'fromStatus',t->>'status','toStatus',target),now());
 end if;
 return null;
end $$;
revoke all on function field_private.sync_visit_ticket() from public,anon,authenticated;
create trigger sync_visit_ticket after update on public.jilco_realtime_data for each row
 when (new.collection='jilco_maintenance_visits' and new.data->>'ticketId' is not null)
 execute function field_private.sync_visit_ticket();

create or replace function public.field_work(action text default 'list', payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u public.app_users%rowtype; c uuid; emp text; reviewer boolean;
 r field_private.reports%rowtype; v jsonb; vid text:=payload->>'visit';
 checks jsonb; a jsonb:=payload->'answers'; folder uuid; critical_found boolean;
 is_ticket boolean:=coalesce(payload->'ticket'='true'::jsonb,false);
 kind text:=case when is_ticket then 'jilco_maintenance_tickets' else 'jilco_maintenance_visits' end;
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
 elsif action='changes' and u.role='technician' then
  return jsonb_build_object('revision',field_private.queue_revision(c,u.id,emp));
 elsif action='list' then
  result:=jsonb_build_object('reviewer',reviewer,'items',checks,
   'reports',coalesce((select jsonb_agg(to_jsonb(q)||jsonb_build_object(
       'number',case when d.data->>'number' ~ '^[[:alnum:]/ -]{1,30}$' and d.data->>'number'<>d.record_id
         then d.data->>'number' else (case when q.ticket then 'TKT-' else 'WO-' end)||ref.reference end,
       'assetName',a.data->>'name','engineerName',e.full_name) order by q.started desc)
    from field_private.reports q
    left join field_private.dispatch ref on ref.company=q.company and ref.record=q.visit
      and ref.kind=case when q.ticket then 'jilco_maintenance_tickets' else 'jilco_maintenance_visits' end
    left join public.jilco_realtime_data d on d.company_id=c and d.collection=ref.kind and d.record_id=q.visit
    left join public.jilco_realtime_data a on a.company_id=c and a.collection='jilco_maintenance_assets' and a.record_id=q.asset
    left join public.app_users e on e.company_id=c and e.id=q.engineer
    where q.company=c and reviewer and q.finished is not null),'[]'));
  if u.role='admin' then
   result:=result||jsonb_build_object('users',(select jsonb_agg(jsonb_build_object('id',t.id,'name',t.full_name,'role',t.role,'status',t.status,
    'employee',m.employee,'linked',m.account is not null)) from public.app_users t
    left join field_private.members m on m.account=t.id and m.company=c
    where t.company_id=c and (t.role='technician' or (t.status='active' and t.role in ('admin','manager')))));
  elsif u.role='technician' then
   result:=result||jsonb_build_object('revision',field_private.queue_revision(c,u.id,emp),'linked',emp is not null,'technicianName',u.full_name,
    'logo',field_private.company_logo(c),'jobs',field_private.jobs(c,u.id,emp));
  end if;
  return result;
 end if;
 if action in ('repair','approve','correction','complete') and reviewer then
  select * into strict r from field_private.reports where company=c and id=(payload->>'id')::uuid
   and finished is not null and completed is null and correction is null and account<>u.id for update;
  kind:=case when r.ticket then 'jilco_maintenance_tickets' else 'jilco_maintenance_visits' end;
  if action='complete' and r.approved is not null then
   update field_private.reports set completed=now() where id=r.id;
   update public.jilco_realtime_data set updated_at=now(),data=data||case when r.ticket then
     jsonb_build_object('status','resolved','resolvedAt',now(),'resolution',r.performed,'lastUpdatedAt',now())
    else jsonb_build_object('status','completed','workOrderStatus','completed',
      'completedDate',(now() at time zone 'Asia/Riyadh')::date,'workOrderResult','معتمد') end
    where company_id=c and collection=kind and record_id=r.visit and data->>'technicianId'=r.employee;
   if not found then raise insufficient_privilege; end if;
  elsif r.approved is not null then raise insufficient_privilege;
  elsif action='correction' and r.performed is not null and jsonb_typeof(payload->'correction')='string'
    and length(trim(payload->>'correction')) between 1 and 2000 then
   update field_private.reports set correction=trim(payload->>'correction'),corrected_at=now() where id=r.id;
  elsif action='repair' and r.critical and r.remedy is null and jsonb_typeof(payload->'remedy')='string' and length(trim(payload->>'remedy')) between 5 and 2000 then
   update field_private.reports set remedy=trim(payload->>'remedy'),repaired_by=u.id,repaired_at=now() where id=r.id;
  elsif action='approve' then
   perform pg_advisory_xact_lock(hashtextextended('field-review:'||c,0));
   if exists(select from field_private.reports x where x.company=c and x.critical
    and (x.asset=r.asset or (x.contract_id=r.contract_id and (x.asset like 'contract:%' or r.asset like 'contract:%')))
    and x.approved is null and (x.remedy is null or (x.id<>r.id and (not r.critical or (x.finished,x.id)<(r.finished,r.id)))))
   then raise exception 'critical'; end if;
   update field_private.reports set engineer=u.id,approved=now(),completed=case when performed is null then now() end where id=r.id;
  else raise insufficient_privilege; end if;
  return '{}';
 end if;
 if u.role<>'technician' or emp is null or action is null or action not in ('start','finish') then raise insufficient_privilege; end if;
 select data into strict v from public.jilco_realtime_data where company_id=c and collection=kind
  and record_id=vid and data->>'technicianId'=emp and ((not is_ticket and data->>'status' in ('pending','rescheduled','missed')) or (is_ticket and data->>'status' in ('open','in_progress','on_hold','awaiting_parts','awaiting_customer')))
  and coalesce(data->>'workOrderStatus','') not in ('completed','cancelled') for update;
 if is_ticket and nullif(v->>'visitId','') is not null then raise insufficient_privilege; end if;
 if not field_private.valid_links(c,kind,v) then raise insufficient_privilege; end if;
 asset_key:=coalesce(nullif(v->>'assetId',''),v->>'elevatorId');
 if action='start' then
  insert into field_private.reports(company,ticket,visit,account,employee,asset,contract_id,items) values(c,is_ticket,vid,u.id,emp,asset_key,v->>'contractId',checks)
   on conflict(company,ticket,visit) do update set account=u.id,employee=emp,started=now(),items=checks,asset=asset_key,contract_id=v->>'contractId',id=gen_random_uuid()
   where reports.finished is null and (reports.account<>u.id or reports.employee<>emp or reports.asset<>asset_key or reports.contract_id is distinct from (v->>'contractId'));
  if not found then raise exception 'already started'; end if;
  v:=v||jsonb_build_object('actualStartAt',now())||case when is_ticket then
   jsonb_build_object('status','in_progress','firstResponseAt',coalesce(v->>'firstResponseAt',now()::text),'lastUpdatedAt',now())
   else jsonb_build_object('workOrderStatus','in_progress') end;
 else
  select * into strict r from field_private.reports where company=c and ticket=is_ticket and visit=vid and employee=emp and account=u.id
   and id=(payload->>'id')::uuid and (finished is null or correction is not null) and asset=asset_key and contract_id is not distinct from (v->>'contractId') for update;
  if jsonb_typeof(a) is distinct from 'array' or jsonb_array_length(a)<>jsonb_array_length(r.items)
    or length(a::text)>64000 or exists(select from jsonb_array_elements(a) x where
     (x-'result'-'measure'-'notes')<>'{}' or coalesce(x->>'result','') not in ('pass','fail','critical') or jsonb_typeof(x->'measure') is distinct from 'string'
     or length(x->>'measure')>80 or length(x->>'notes')>800 or jsonb_typeof(x->'notes') is distinct from 'string' or (x->>'result' in ('critical','fail') and trim(x->>'notes')=''))
  then raise exception 'invalid inspection'; end if;
  critical_found:=exists(select from jsonb_array_elements(a) x where x->>'result'='critical');
  if jsonb_typeof(payload->'performed') is distinct from 'string' or length(trim(payload->>'performed')) not between 1 and 2000
    or coalesce(payload->>'condition','') not in ('working','limited','stopped')
    or ((critical_found or coalesce(r.critical,false)) and payload->>'condition' is distinct from 'stopped')
    or exists(select from jsonb_each(payload) where key in ('faults','notes')
      and (jsonb_typeof(value)<>'string' or length(value#>>'{}')>2000))
  then raise exception 'invalid summary'; end if;
  folder:=(payload->>'evidence')::uuid;
  if folder is null or folder=r.evidence or (select count(*) from storage.objects where bucket_id='visit-proof' and name in
   (r.id||'/'||folder||'/before.jpg',r.id||'/'||folder||'/photo.jpg',r.id||'/'||folder||'/signature.png'))<>3 then raise exception 'missing proof'; end if;
  perform pg_advisory_xact_lock(hashtextextended('field-review:'||c,0));
  update field_private.reports set answers=a,finished=now(),critical=critical_found or coalesce(r.critical,false),
   evidence=folder,correction=null,remedy=null,repaired_by=null,repaired_at=null,performed=trim(payload->>'performed'),
   faults=payload->>'faults',notes=payload->>'notes',condition=payload->>'condition' where id=r.id;
  v:=v||jsonb_build_object('actualEndAt',now(),'actualDurationMinutes',round(extract(epoch from now()-r.started)/60),
   'workOrderResult',case when critical_found or r.critical then 'خلل حرج — يمنع التشغيل' else 'بانتظار مراجعة المهندس' end);
 end if;
 update public.jilco_realtime_data set data=v,updated_at=now() where company_id=c and collection=kind and record_id=vid;
 return '{}';
end $$;
commit;
