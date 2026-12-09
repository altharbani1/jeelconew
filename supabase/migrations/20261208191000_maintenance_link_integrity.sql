-- Restrict the asset collection without changing existing maintenance policies.
create function public.maintenance_permission(p_permission text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.app_users a
    where a.id = (select auth.uid()) and a.status = 'active'
      and (
        a.role = 'admin'
        or case when a.custom_permissions is not null then p_permission = any(a.custom_permissions)
           else (a.role in ('manager', 'technician') and p_permission in
             ('view_maintenance', 'manage_maintenance_tickets', 'manage_maintenance_schedule'))
             or (a.role = 'manager' and p_permission = 'close_maintenance_tickets')
             or (a.role = 'accountant' and p_permission = 'view_maintenance')
           end
      )
  )
$$;
revoke all on function public.maintenance_permission(text) from public, anon;
grant execute on function public.maintenance_permission(text) to authenticated;

create policy maintenance_assets_tenant on public.jilco_realtime_data as restrictive
for all to authenticated
using (collection <> 'jilco_maintenance_assets' or (
  company_id = (select a.company_id from public.app_users a where a.id = (select auth.uid()))
  and (select public.maintenance_permission('view_maintenance'))
))
with check (collection <> 'jilco_maintenance_assets' or (
  company_id = (select a.company_id from public.app_users a where a.id = (select auth.uid()))
  and (select public.maintenance_permission('view_maintenance'))
  and (select public.maintenance_permission('manage_maintenance_schedule'))
));

create policy maintenance_assets_no_delete on public.jilco_realtime_data as restrictive
for delete to authenticated using (collection <> 'jilco_maintenance_assets');

create policy maintenance_assets_update_requires_schedule on public.jilco_realtime_data as restrictive
for update to authenticated using (
  collection <> 'jilco_maintenance_assets' or (select public.maintenance_permission('manage_maintenance_schedule'))
);

create function public.protect_linked_maintenance_work()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.collection = 'jilco_maintenance_tickets' and (
    nullif(old.data->>'visitId','') is not null or exists (
      select 1 from public.jilco_realtime_data r where r.company_id = old.company_id
        and r.collection = 'jilco_maintenance_visits' and r.data->>'ticketId' = old.record_id
    )
  ) then
    raise exception 'ألغِ ربط التذكرة بالزيارة قبل الحذف.' using errcode = '23514';
  end if;
  if old.collection = 'jilco_maintenance_visits' and (
    nullif(old.data->>'ticketId','') is not null or exists (
      select 1 from public.jilco_realtime_data r where r.company_id = old.company_id
        and r.collection = 'jilco_maintenance_tickets' and r.data->>'visitId' = old.record_id
    )
  ) then
    raise exception 'ألغِ ربط الزيارة بالتذكرة قبل الحذف.' using errcode = '23514';
  end if;
  return old;
end;
$$;
revoke all on function public.protect_linked_maintenance_work() from public, anon, authenticated;
create trigger protect_linked_maintenance_work before delete on public.jilco_realtime_data
for each row when (old.collection in ('jilco_maintenance_tickets','jilco_maintenance_visits'))
execute function public.protect_linked_maintenance_work();

create function public.save_maintenance_work_link(
  p_kind text, p_record jsonb, p_expected_link text, p_request_id uuid
)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  actor public.app_users;
  source_collection text;
  other_collection text;
  source_field text;
  other_field text;
  source_id text := nullif(p_record->>'id','');
  link_id text;
  prior jsonb;
  counterpart jsonb;
  old_link text;
  ticket_id text;
  client_id text;
  asset_id text := nullif(p_record->>'assetId','');
  event_id text := 'TKE-LINK-' || p_request_id::text;
  event_type text;
  event_description text;
begin
  select * into actor from public.app_users a where a.id = (select auth.uid());
  if actor.company_id is null or not public.maintenance_permission('view_maintenance') then
    raise exception 'لا تملك صلاحية الصيانة.' using errcode = '42501';
  end if;
  if source_id is null or p_request_id is null or jsonb_typeof(p_record) <> 'object'
      or p_kind is null or p_kind not in ('ticket','visit') then
    raise exception 'بيانات أمر العمل غير صالحة.' using errcode = '22023';
  end if;
  if p_kind = 'ticket' then
    source_collection := 'jilco_maintenance_tickets';
    other_collection := 'jilco_maintenance_visits';
    source_field := 'visitId';
    other_field := 'ticketId';
    if not public.maintenance_permission('manage_maintenance_tickets') then
      raise exception 'لا تملك صلاحية تعديل هذه التذكرة.' using errcode = '42501';
    end if;
  else
    source_collection := 'jilco_maintenance_visits';
    other_collection := 'jilco_maintenance_tickets';
    source_field := 'ticketId';
    other_field := 'visitId';
    if not public.maintenance_permission('manage_maintenance_schedule') then
      raise exception 'لا تملك صلاحية تعديل الزيارة.' using errcode = '42501';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor.company_id::text || ':maintenance-work-link',0));
  if exists (select 1 from public.jilco_realtime_data r where r.company_id = actor.company_id
    and r.collection = 'jilco_maintenance_ticket_events' and r.record_id = event_id
    and r.data->>'actorId' = actor.id::text and r.data->'metadata'->>'sourceId' = source_id
    and r.data->'metadata'->>'sourceKind' = p_kind) then
    return;
  end if;
  select r.data into prior from public.jilco_realtime_data r
    where r.company_id = actor.company_id and r.collection = source_collection and r.record_id = source_id
    for update;
  old_link := nullif(prior->>source_field,'');
  link_id := nullif(p_record->>source_field,'');
  if old_link is distinct from nullif(p_expected_link,'') then
    raise exception 'تغيّر ربط التذكرة أو الزيارة. حدّث الصفحة وأعد المحاولة.' using errcode = '40001';
  end if;
  if p_kind = 'ticket'
    and (p_record->>'status' = 'closed' or prior->>'status' = 'closed')
    and p_record->>'status' is distinct from prior->>'status'
    and (not public.maintenance_permission('close_maintenance_tickets')
      or (p_record->>'status' = 'closed' and prior->>'status' is distinct from 'resolved')) then
    raise exception 'يتطلب إغلاق التذكرة المحلولة صلاحية الإغلاق.' using errcode = '42501';
  end if;
  if p_kind = 'ticket' and p_record->>'status' in ('resolved','closed')
    and p_record->>'status' is distinct from prior->>'status'
    and nullif(btrim(p_record->>'resolution'),'') is null then
    raise exception 'وثّق الإجراء المنفذ قبل الحل أو الإغلاق.' using errcode = '23514';
  end if;
  if old_link is distinct from link_id
    and not (public.maintenance_permission('manage_maintenance_tickets')
      and public.maintenance_permission('manage_maintenance_schedule')) then
    raise exception 'ربط البلاغ بالزيارة يتطلب صلاحية إدارة التذاكر والجدولة.' using errcode = '42501';
  end if;
  if asset_id is not null and (prior->>'assetId' is distinct from asset_id or
      prior->>'customerId' is distinct from p_record->>'customerId' or
      prior->>'contractId' is distinct from p_record->>'contractId') then
    if p_kind = 'ticket' then
      client_id := p_record->>'customerId';
    else
      select r.data->>'customerId' into client_id from public.jilco_realtime_data r
        where r.company_id = actor.company_id and r.collection = 'jilco_maintenance_contracts'
          and r.record_id = p_record->>'contractId';
    end if;
    if client_id is null or not exists (
      select 1 from public.jilco_realtime_data r where r.company_id = actor.company_id
        and r.collection = 'jilco_maintenance_assets' and r.record_id = asset_id
        and r.data->>'customerId' = client_id
    ) then
      raise exception 'المصعد المختار غير مسجل لهذا العميل.' using errcode = '23514';
    end if;
  end if;
  if link_id is not null then
    select r.data into counterpart from public.jilco_realtime_data r
      where r.company_id = actor.company_id and r.collection = other_collection and r.record_id = link_id
      for update;
    if counterpart is null then
      raise exception 'السجل المرتبط غير موجود.' using errcode = '23503';
    end if;
    if nullif(counterpart->>other_field,'') is not null and counterpart->>other_field <> source_id then
      raise exception 'السجل مرتبط بالفعل بأمر عمل آخر.' using errcode = '23505';
    end if;
    select r.data->>'customerId' into client_id from public.jilco_realtime_data r
      where r.company_id = actor.company_id and r.collection = 'jilco_maintenance_contracts'
      and r.record_id = (case when p_kind = 'ticket' then counterpart else p_record end)->>'contractId';
    if client_id is null or client_id is distinct from
      ((case when p_kind = 'ticket' then p_record else counterpart end)->>'customerId') then
      raise exception 'يجب أن يتبع البلاغ والزيارة العميل نفسه.' using errcode = '23514';
    end if;
    if counterpart->>other_field is distinct from source_id and not (
      public.maintenance_permission('manage_maintenance_tickets')
      and public.maintenance_permission('manage_maintenance_schedule')) then
      raise exception 'إصلاح الربط يتطلب صلاحية إدارة التذاكر والجدولة.' using errcode = '42501';
    end if;
  end if;

  if prior is null then
    insert into public.jilco_realtime_data(company_id,collection,record_id,data,updated_at)
    values (actor.company_id,source_collection,source_id,p_record,now());
  else
    update public.jilco_realtime_data set data = p_record, updated_at = now()
      where company_id = actor.company_id and collection = source_collection and record_id = source_id;
    if not found then raise exception 'تعذر حفظ السجل.' using errcode = '42501'; end if;
  end if;
  if old_link is distinct from link_id then
    update public.jilco_realtime_data as r set data = r.data - other_field, updated_at = now()
    where r.company_id = actor.company_id and r.collection = other_collection
      and r.record_id = old_link and r.data->>other_field = source_id;
  end if;
  if link_id is not null and counterpart->>other_field is distinct from source_id then
    update public.jilco_realtime_data as r
      set data = jsonb_set(r.data, array[other_field], to_jsonb(source_id)), updated_at = now()
      where r.company_id = actor.company_id and r.collection = other_collection and r.record_id = link_id;
    if not found then raise exception 'تعذر ربط السجلين.' using errcode = '42501'; end if;
  end if;

  ticket_id := case when p_kind = 'ticket' then source_id else coalesce(link_id,old_link) end;
  if ticket_id is not null then
    event_type := case when p_kind = 'ticket' and prior is null then 'created'
      when p_kind = 'ticket' and prior->>'status' is distinct from p_record->>'status' then 'status_changed'
      when prior->>'technicianId' is distinct from p_record->>'technicianId' then 'assigned' else 'updated' end;
    event_description := case when old_link is distinct from link_id then
      case when link_id is null then 'أُلغي ربط البلاغ بالزيارة' else 'حُفظ ربط البلاغ بالزيارة' end
      when event_type = 'created' then 'أُنشئت التذكرة'
      when event_type = 'status_changed' then 'حُدّثت حالة التذكرة'
      when event_type = 'assigned' then 'حُدّث إسناد الفني'
      when p_kind = 'visit' then 'حُدّثت زيارة البلاغ' else 'حُدّثت بيانات التذكرة' end;
    insert into public.jilco_realtime_data(company_id,collection,record_id,data,updated_at)
    values (actor.company_id, 'jilco_maintenance_ticket_events', event_id,
      jsonb_strip_nulls(jsonb_build_object(
        'id',event_id,'ticketId',ticket_id,'type',event_type,'description',event_description,
        'actorId',actor.id,'actorName',actor.full_name,'createdAt',now(),
        'fromStatus',case when p_kind = 'ticket' then prior->>'status' end,
        'toStatus',case when p_kind = 'ticket' then p_record->>'status' end,
        'metadata',jsonb_build_object('sourceId',source_id,'sourceKind',p_kind,
          'previousLinkId',old_link,'newLinkId',link_id,'technicianId',p_record->>'technicianId')
      )), now());
  end if;
end;
$$;
revoke all on function public.save_maintenance_work_link(text,jsonb,text,uuid) from public, anon;
grant execute on function public.save_maintenance_work_link(text,jsonb,text,uuid) to authenticated;
