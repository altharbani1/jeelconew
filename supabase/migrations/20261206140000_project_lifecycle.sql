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

-- Serialize new project references with deletion to prevent orphan records.
create or replace function public.guard_new_project_reference()
returns trigger language plpgsql security invoker set search_path='' as $$
declare project_id text; old_project_id text;
begin
  if new.collection in ('jilco_projects','jilco_phases') then return new; end if;
  project_id := coalesce(nullif(new.data->>'projectId',''),nullif(new.data->>'project_id',''),
    nullif(new.data->>'projectLegacyId',''),nullif(new.data->>'project_legacy_id',''));
  if project_id is null and new.data->>'referenceSource'='project' then project_id:=nullif(new.data->>'referenceId',''); end if;
  if project_id is null then return new; end if;
  if tg_op='UPDATE' then
    old_project_id:=coalesce(nullif(old.data->>'projectId',''),nullif(old.data->>'project_id',''),
      nullif(old.data->>'projectLegacyId',''),nullif(old.data->>'project_legacy_id',''));
    if old_project_id is null and old.data->>'referenceSource'='project' then old_project_id:=nullif(old.data->>'referenceId',''); end if;
  end if;
  perform 1 from public.jilco_realtime_data where collection='jilco_projects'
    and record_id=project_id and company_id=new.company_id for share;
  if not found and (tg_op='INSERT' or old_project_id is distinct from project_id) then
    raise exception 'المشروع المرتبط غير موجود في الشركة.' using errcode='23503';
  end if;
  return new;
end $$;
create trigger guard_new_project_reference before insert or update on public.jilco_realtime_data
for each row execute function public.guard_new_project_reference();

create or replace function public.guard_subcontract_project_reference()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if nullif(new.project_legacy_id,'') is null then return new; end if;
  perform 1 from public.jilco_realtime_data where collection='jilco_projects'
    and record_id=new.project_legacy_id and company_id=new.company_id for share;
  if not found then raise exception 'Project not found in company' using errcode='23503'; end if;
  return new;
end $$;
create trigger guard_subcontract_project_reference before insert or update of project_legacy_id on public.subcontracts
for each row execute function public.guard_subcontract_project_reference();
