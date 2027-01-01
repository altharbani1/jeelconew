-- Project finance links, readable project numbers, JSON guards, and
-- technician-only visibility for assigned project execution records.
-- Additive/idempotent: no existing business rows are deleted or rewritten.
begin;

alter table public.invoices
  add column if not exists project_legacy_id text,
  add column if not exists project_name text;

create index if not exists invoices_company_project_idx
  on public.invoices (company_id, project_legacy_id)
  where nullif(btrim(coalesce(project_legacy_id, '')), '') is not null;

create unique index if not exists jilco_projects_company_number_uidx
  on public.jilco_realtime_data (company_id, (data->>'number'))
  where collection = 'jilco_projects'
    and nullif(btrim(coalesce(data->>'number', '')), '') is not null;

create or replace function public.guard_invoice_project_reference()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company_id uuid := new.company_id;
begin
  if nullif(btrim(coalesce(new.project_legacy_id, '')), '') is null then
    new.project_legacy_id := null;
    return new;
  end if;
  if v_company_id is null then
    select au.company_id into v_company_id
    from public.app_users au
    where au.id = (select auth.uid());
  end if;
  if v_company_id is null then
    raise exception 'Authenticated company user required' using errcode = '42501';
  end if;
  perform 1
  from public.jilco_realtime_data
  where collection = 'jilco_projects'
    and record_id = new.project_legacy_id
    and company_id = v_company_id
  for share;
  if not found then
    raise exception 'المشروع المرتبط بالفاتورة غير موجود في الشركة.' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_invoice_project_reference on public.invoices;
create trigger guard_invoice_project_reference
before insert or update of project_legacy_id, company_id on public.invoices
for each row execute function public.guard_invoice_project_reference();

create or replace function public.guard_project_finance_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  d jsonb := new.data;
  k text;
  item jsonb;
  amount numeric;
  before_tax numeric;
  tax_amount numeric;
  total_amount numeric;
begin
  if new.collection <> 'jilco_projects' then
    return new;
  end if;
  if jsonb_typeof(d) <> 'object' then
    raise exception 'Project data must be an object' using errcode = '22023';
  end if;

  if d ? 'number' and d->'number' <> 'null'::jsonb then
    if jsonb_typeof(d->'number') <> 'string'
       or d->>'number' !~ '^PRJ-[0-9]{4}-[0-9]{3,}$' then
      raise exception 'Project number must use PRJ-YYYY-###' using errcode = '22023';
    end if;
  end if;

  foreach k in array array['customerId','customerPhone','contractId','contractNumber','managerId','managerName'] loop
    if d ? k and d->k <> 'null'::jsonb and jsonb_typeof(d->k) <> 'string' then
      raise exception 'Project % must be text', k using errcode = '22023';
    end if;
  end loop;

  if nullif(d->>'customerId', '') is not null then
    perform 1 from public.customers
    where company_id = new.company_id
      and (legacy_id = d->>'customerId' or id::text = d->>'customerId')
    for share;
    if not found then
      raise exception 'عميل المشروع غير موجود في الشركة.' using errcode = '23503';
    end if;
  end if;

  foreach k in array array['contractValueBeforeTax','contractTaxAmount','contractTotalValue','totalExpectedCost'] loop
    if d ? k and d->k <> 'null'::jsonb then
      if jsonb_typeof(d->k) <> 'number' then
        raise exception 'Project % must be numeric', k using errcode = '22023';
      end if;
      amount := (d->>k)::numeric;
      if amount < 0 then
        raise exception 'Project % cannot be negative', k using errcode = '22023';
      end if;
    end if;
  end loop;

  before_tax := nullif(d->>'contractValueBeforeTax', '')::numeric;
  tax_amount := nullif(d->>'contractTaxAmount', '')::numeric;
  total_amount := nullif(d->>'contractTotalValue', '')::numeric;
  if before_tax is not null and tax_amount is not null
     and abs(tax_amount - round(before_tax * 0.15, 2)) > 0.02 then
    raise exception 'Project contract tax must be 15%% of the before-tax value' using errcode = '22023';
  end if;
  if before_tax is not null and tax_amount is not null and total_amount is not null
     and abs(total_amount - (before_tax + tax_amount)) > 0.02 then
    raise exception 'Project contract total must equal before-tax value plus tax' using errcode = '22023';
  end if;

  if d ? 'targetMargin' and d->'targetMargin' <> 'null'::jsonb then
    if jsonb_typeof(d->'targetMargin') <> 'number'
       or (d->>'targetMargin')::numeric < 0
       or (d->>'targetMargin')::numeric > 100 then
      raise exception 'Project target margin must be between 0 and 100' using errcode = '22023';
    end if;
  end if;

  if d ? 'costBudget' and d->'costBudget' <> 'null'::jsonb then
    if jsonb_typeof(d->'costBudget') <> 'object' then
      raise exception 'Project cost budget must be an object' using errcode = '22023';
    end if;
    for k, item in select key, value from jsonb_each(d->'costBudget') loop
      if k not in ('purchases','materials','subcontracts','labor','expenses')
         or jsonb_typeof(item) <> 'number'
         or item::text::numeric < 0 then
        raise exception 'Invalid project cost budget entry %', k using errcode = '22023';
      end if;
    end loop;
  end if;

  if d ? 'teamMemberIds' and d->'teamMemberIds' <> 'null'::jsonb then
    if jsonb_typeof(d->'teamMemberIds') <> 'array'
       or exists (
         select 1 from jsonb_array_elements(d->'teamMemberIds') member
         where jsonb_typeof(member) <> 'string' or nullif(member #>> '{}', '') is null
       )
       or (select count(*) from jsonb_array_elements_text(d->'teamMemberIds'))
          <> (select count(distinct value) from jsonb_array_elements_text(d->'teamMemberIds')) then
      raise exception 'Project team members must be unique user ids' using errcode = '22023';
    end if;
  end if;

  if d ? 'laborAllocations' and d->'laborAllocations' <> 'null'::jsonb then
    if jsonb_typeof(d->'laborAllocations') <> 'array' then
      raise exception 'Project labor allocations must be an array' using errcode = '22023';
    end if;
    for item in select value from jsonb_array_elements(d->'laborAllocations') loop
      if jsonb_typeof(item) <> 'object'
         or nullif(item->>'id', '') is null
         or nullif(item->>'employeeId', '') is null
         or coalesce(item->>'month', '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
         or jsonb_typeof(item->'amount') <> 'number'
         or (item->>'amount')::numeric < 0
         or (item ? 'days' and item->'days' <> 'null'::jsonb
             and (jsonb_typeof(item->'days') <> 'number' or (item->>'days')::numeric < 0 or (item->>'days')::numeric > 31))
         or (item ? 'hours' and item->'hours' <> 'null'::jsonb
             and (jsonb_typeof(item->'hours') <> 'number' or (item->>'hours')::numeric < 0))
         or (item ? 'paidAmount' and item->'paidAmount' <> 'null'::jsonb
             and (jsonb_typeof(item->'paidAmount') <> 'number'
                  or (item->>'paidAmount')::numeric < 0
                  or (item->>'paidAmount')::numeric > (item->>'amount')::numeric + 0.01)) then
        raise exception 'Invalid project labor allocation' using errcode = '22023';
      end if;
    end loop;
  end if;

  if d ? 'activityLog' and d->'activityLog' <> 'null'::jsonb then
    if jsonb_typeof(d->'activityLog') <> 'array' then
      raise exception 'Project activity log must be an array' using errcode = '22023';
    end if;
    for item in select value from jsonb_array_elements(d->'activityLog') loop
      if jsonb_typeof(item) <> 'object'
         or nullif(item->>'id', '') is null
         or nullif(item->>'at', '') is null
         or nullif(item->>'action', '') is null then
        raise exception 'Invalid project activity entry' using errcode = '22023';
      end if;
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists guard_project_finance_fields on public.jilco_realtime_data;
create trigger guard_project_finance_fields
before insert or update on public.jilco_realtime_data
for each row execute function public.guard_project_finance_fields();

-- Security-definer lookup avoids recursive RLS while checking assignment.
create or replace function public.can_access_project_execution(
  p_collection text,
  p_record_id text,
  p_data jsonb,
  p_company_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_company_id uuid;
  v_role text;
begin
  if v_user_id is null or p_company_id is null
     or p_collection not in ('jilco_projects', 'jilco_phases') then
    return false;
  end if;
  select au.company_id, au.role into v_company_id, v_role
  from public.app_users au
  where au.id = v_user_id and au.status = 'active';
  if v_company_id is distinct from p_company_id or v_role <> 'technician' then
    return false;
  end if;

  if p_collection = 'jilco_projects' then
    return p_data->>'managerId' = v_user_id::text
      or coalesce(p_data->'teamMemberIds', '[]'::jsonb) @> to_jsonb(v_user_id::text)
      or exists (
        select 1
        from public.jilco_realtime_data phase
        where phase.collection = 'jilco_phases'
          and phase.company_id = p_company_id
          and phase.data->>'projectId' = p_record_id
          and phase.data->>'assignedTo' = v_user_id::text
      );
  end if;

  return p_data->>'assignedTo' = v_user_id::text
    or exists (
      select 1
      from public.jilco_realtime_data project
      where project.collection = 'jilco_projects'
        and project.company_id = p_company_id
        and project.record_id = p_data->>'projectId'
        and (
          project.data->>'managerId' = v_user_id::text
          or coalesce(project.data->'teamMemberIds', '[]'::jsonb) @> to_jsonb(v_user_id::text)
        )
    );
end;
$$;

revoke all on function public.can_access_project_execution(text, text, jsonb, uuid) from public, anon;
grant execute on function public.can_access_project_execution(text, text, jsonb, uuid) to authenticated;

-- Replace the blanket office-only restrictive policy with operation-specific
-- policies. Office roles retain prior access; technicians can read only
-- assigned projects/phases and update only those phases.
drop policy if exists field_isolation on public.jilco_realtime_data;
drop policy if exists field_isolation_select on public.jilco_realtime_data;
drop policy if exists field_isolation_insert on public.jilco_realtime_data;
drop policy if exists field_isolation_update on public.jilco_realtime_data;
drop policy if exists field_isolation_delete on public.jilco_realtime_data;

create policy field_isolation_select
on public.jilco_realtime_data as restrictive
for select to authenticated
using (
  (select field_private.office())
  or public.can_access_project_execution(collection, record_id, data, company_id)
);

create policy field_isolation_insert
on public.jilco_realtime_data as restrictive
for insert to authenticated
with check ((select field_private.office()));

create policy field_isolation_update
on public.jilco_realtime_data as restrictive
for update to authenticated
using (
  (select field_private.office())
  or (
    collection = 'jilco_phases'
    and public.can_access_project_execution(collection, record_id, data, company_id)
  )
)
with check (
  (select field_private.office())
  or (
    collection = 'jilco_phases'
    and public.can_access_project_execution(collection, record_id, data, company_id)
  )
);

create policy field_isolation_delete
on public.jilco_realtime_data as restrictive
for delete to authenticated
using ((select field_private.office()));

-- Keep the lifecycle delete guard aware of relational invoice links. This is
-- the 20261206140000 function with the invoices check added; all prior
-- conditions and permissions are preserved.
create or replace function public.delete_project_execution(p_id text, p_expected jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare tenant uuid; actor public.app_users; project jsonb;
begin
  select * into actor from public.app_users where id=(select auth.uid());
  tenant := actor.company_id;
  if tenant is null or actor.status<>'active' or actor.role not in ('admin','manager')
    or (actor.role<>'admin' and actor.custom_permissions is not null and not actor.custom_permissions @> array['view_projects']::text[]) then
    raise exception 'لا تملك صلاحية حذف المشاريع.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(tenant::text || ':' || p_id,0));
  select data into project from public.jilco_realtime_data
    where company_id=tenant and collection='jilco_projects' and record_id=p_id for update;
  if not found then raise exception 'المشروع غير موجود في شركتك.' using errcode='P0002'; end if;
  if p_expected is null or project is distinct from p_expected then
    raise exception 'تغير المشروع في جلسة أخرى. حدّث الصفحة قبل الحذف.' using errcode='40001';
  end if;
  if project->>'status' is distinct from 'not_started'
    or coalesce((project->>'progress')::numeric,0)<>0
    or nullif(project->>'contractId','') is not null
    or nullif(project->>'handoverDocumentId','') is not null
    or jsonb_array_length(coalesce(project->'attachments','[]'::jsonb))>0
    or jsonb_array_length(coalesce(project->'files','[]'::jsonb))>0 then
    raise exception 'لا يمكن حذف مشروع بدأ تنفيذه أو مرتبط بعقد أو مستندات.' using errcode='23514';
  end if;
  if exists(select 1 from public.jilco_realtime_data r where r.company_id=tenant
    and r.collection not in ('jilco_projects','jilco_phases')
    and (r.data->>'projectId'=p_id or r.data->>'project_id'=p_id
      or r.data->>'projectLegacyId'=p_id or r.data->>'project_legacy_id'=p_id
      or r.data->>'referenceId'=p_id))
    or exists(select 1 from public.invoices
      where company_id=tenant and project_legacy_id=p_id)
    or exists(select 1 from public.subcontracts where company_id=tenant and project_legacy_id=p_id)
    or exists(select 1 from storage.objects where bucket_id='project-documents'
      and split_part(name,'/',1)=tenant::text and split_part(name,'/',2)=p_id) then
    raise exception 'المشروع مرتبط بسجلات مالية أو تشغيلية أو ملفات ولا يمكن حذفه.' using errcode='23514';
  end if;
  perform 1 from public.jilco_realtime_data where company_id=tenant
    and collection='jilco_phases' and data->>'projectId'=p_id for update;
  if exists(select 1 from public.jilco_realtime_data where company_id=tenant
    and collection='jilco_phases' and data->>'projectId'=p_id
    and (data->>'status' is distinct from 'not_started'
      or coalesce((data->>'progressPercentage')::numeric,0)<>0
      or nullif(data->>'actualStartDate','') is not null
      or nullif(data->>'actualEndDate','') is not null
      or nullif(data->>'notes','') is not null
      or jsonb_array_length(coalesce(data->'attachments','[]'::jsonb))>0
      or exists(select 1 from jsonb_array_elements(coalesce(data->'checklist','[]'::jsonb)) c where c->>'completed'='true')
      or exists(select 1 from jsonb_array_elements(coalesce(data->'approvals','[]'::jsonb)) a where a->>'status'='approved'))) then
    raise exception 'تحتوي مراحل المشروع على تنفيذ أو توثيق محفوظ ولا يمكن حذفها.' using errcode='23514';
  end if;
  delete from public.jilco_realtime_data where company_id=tenant
    and collection='jilco_phases' and data->>'projectId'=p_id;
  delete from public.jilco_realtime_data where company_id=tenant
    and collection='jilco_projects' and record_id=p_id;
  return true;
end;
$$;
revoke all on function public.delete_project_execution(text,jsonb) from public,anon;
grant execute on function public.delete_project_execution(text,jsonb) to authenticated;

commit;
