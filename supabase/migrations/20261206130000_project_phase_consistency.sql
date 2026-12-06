create or replace function public.update_project_execution(p_collection text, p_id text, p_patch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_company_id uuid;
  v_saved jsonb;
  v_current jsonb;
  v_expected jsonb := p_patch->'__expected';
  v_key text;
begin
  if p_collection is null or p_id is null or p_patch is null
     or p_collection not in ('jilco_projects', 'jilco_phases')
     or nullif(p_id, '') is null
     or jsonb_typeof(p_patch) <> 'object'
     or p_patch ? 'id'
     or p_patch ? 'projectId' then
    raise exception 'Invalid project execution patch' using errcode = '22023';
  end if;
  select au.company_id into v_company_id
  from public.app_users au where au.id = v_user_id;
  if v_user_id is null or v_company_id is null then
    raise exception 'Authenticated company user required' using errcode = '42501';
  end if;
  select r.data into v_current from public.jilco_realtime_data r
  where r.collection = p_collection and r.record_id = p_id and r.company_id = v_company_id
  for update;
  if not found then
    raise exception 'Project execution record not found in current company' using errcode = 'P0002';
  end if;
  foreach v_key in array array['checklist','approvals','attachments','files'] loop
    if p_patch ? v_key and (
      v_expected is null or not (v_expected ? v_key)
      or coalesce(v_current->v_key,'[]'::jsonb) is distinct from v_expected->v_key
    ) then
      raise exception 'تغيرت بيانات المشروع في جلسة أخرى. حدّث الصفحة قبل إعادة المحاولة.' using errcode='40001';
    end if;
  end loop;
  update public.jilco_realtime_data r
  set data = r.data || (p_patch - '__expected'), updated_at = clock_timestamp()
  where r.collection = p_collection and r.record_id = p_id and r.company_id = v_company_id
  returning r.data into v_saved;
  if not found then
    raise exception 'Project execution record could not be updated' using errcode = 'P0002';
  end if;
  return v_saved;
end;
$$;

revoke all on function public.update_project_execution(text, text, jsonb) from public, anon;
grant execute on function public.update_project_execution(text, text, jsonb) to authenticated;


create or replace function public.validate_project_execution_values()
returns trigger language plpgsql set search_path='' as $$
declare d jsonb := new.data; k text; amount numeric; start_value date; end_value date;
begin
  if new.collection not in ('jilco_projects','jilco_phases') then return new; end if;
  if d ? 'status' and (jsonb_typeof(d->'status') <> 'string' or d->>'status' not in ('not_started','in_progress','completed','stopped','late') or (new.collection='jilco_projects' and d->>'status'='late')) then
    raise exception 'Invalid project status' using errcode='22023';
  end if;
  foreach k in array array['progressPercentage','progress'] loop
    if d ? k then
      if jsonb_typeof(d->k)<>'number' then raise exception 'Progress must be numeric' using errcode='22023'; end if;
      amount := (d->>k)::numeric;
      if amount<0 or amount>100 then raise exception 'Progress must be between 0 and 100' using errcode='22023'; end if;
    end if;
  end loop;
  start_value := nullif(d->>'startDate','')::date;
  end_value := nullif(d->>'endDate','')::date;
  if start_value>end_value then raise exception 'End date precedes start date' using errcode='22023'; end if;
  start_value := nullif(d->>'actualStartDate','')::date;
  end_value := nullif(d->>'actualEndDate','')::date;
  if start_value>end_value then raise exception 'Actual end date precedes start date' using errcode='22023'; end if;
  if new.collection='jilco_phases' and d->>'status'='completed' then
    new.data := jsonb_set(new.data,'{progressPercentage}','100'::jsonb);
  end if;
  return new;
end $$;
create trigger validate_project_execution_values
before insert or update on public.jilco_realtime_data
for each row execute function public.validate_project_execution_values();
