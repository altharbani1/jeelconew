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
