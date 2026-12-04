-- Restrict project execution writes at the data layer while retaining the
-- existing same-company read behavior for all legacy JSON records.
begin;

alter table public.jilco_realtime_data
  add column if not exists execution_created_by uuid;

-- Projects and phases are currently stored in the compatibility JSON store.
-- Keep all unrelated collections on the existing tenant-scoped policy.
drop policy if exists jilco_project_execution_insert on public.jilco_realtime_data;
create policy jilco_project_execution_insert
on public.jilco_realtime_data as restrictive
for insert to authenticated
with check (
  collection not in ('jilco_projects', 'jilco_phases')
  or (
    company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
    and exists (
      select 1 from public.app_users au
      where au.id = (select auth.uid()) and au.role in ('admin', 'manager')
    )
  )
);

drop policy if exists jilco_project_execution_update on public.jilco_realtime_data;
create policy jilco_project_execution_update
on public.jilco_realtime_data as restrictive
for update to authenticated
using (
  collection not in ('jilco_projects', 'jilco_phases')
  or (
    company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
    and exists (
      select 1 from public.app_users au
      where au.id = (select auth.uid())
        and (au.role in ('admin', 'manager') or (collection = 'jilco_phases' and au.role = 'technician'))
    )
  )
)
with check (
  collection not in ('jilco_projects', 'jilco_phases')
  or (
    company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
    and exists (
      select 1 from public.app_users au
      where au.id = (select auth.uid())
        and (au.role in ('admin', 'manager') or (collection = 'jilco_phases' and au.role = 'technician'))
    )
  )
);

drop policy if exists jilco_project_execution_delete on public.jilco_realtime_data;
create policy jilco_project_execution_delete
on public.jilco_realtime_data as restrictive
for delete to authenticated
using (
  collection not in ('jilco_projects', 'jilco_phases')
  or (
    company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
    and exists (
      select 1 from public.app_users au
      where au.id = (select auth.uid()) and au.role in ('admin', 'manager')
    )
  )
);

create or replace function public.guard_project_execution_record()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_company_id uuid;
  v_role text;
  v_approval jsonb;
  v_approvals jsonb := '[]'::jsonb;
  v_prior_approval jsonb;
  v_approvals_changed boolean := true;
  v_check_item jsonb;
  v_check_items jsonb := '[]'::jsonb;
  v_prior_check_item jsonb;
  v_old_checklist jsonb;
  v_new_checklist jsonb;
  v_pdf_path text;
  v_handover_id text;
  v_parent_project jsonb;
begin
  if tg_op = 'DELETE' then
    if old.collection not in ('jilco_projects', 'jilco_phases') then return old; end if;
  else
    if new.collection not in ('jilco_projects', 'jilco_phases') then return new; end if;
  end if;

  select au.company_id, au.role into v_company_id, v_role
  from public.app_users au where au.id = v_user_id;
  if v_user_id is null or v_company_id is null then
    raise exception 'Authenticated company user required' using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    if old.company_id is distinct from v_company_id or v_role not in ('admin', 'manager') then
      raise exception 'Only a same-company admin or manager can delete project execution records' using errcode = '42501';
    end if;
    if old.collection = 'jilco_phases' then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_company_id::text || ':' || (old.data->>'projectId'), 0));
      select p.data into v_parent_project
      from public.jilco_realtime_data p
      where p.collection = 'jilco_projects'
        and p.record_id = old.data->>'projectId'
        and p.company_id = v_company_id;
      if found and v_parent_project->>'status' = 'completed' then
        raise exception 'Cannot delete a phase from a completed project' using errcode = '23514';
      end if;
    end if;
    return old;
  end if;

  if new.company_id is distinct from v_company_id then
    raise exception 'Project execution record must remain in the current company' using errcode = '42501';
  end if;
  if jsonb_typeof(new.data) <> 'object' then
    raise exception 'Project execution data must be a JSON object' using errcode = '22023';
  end if;
  if new.data ? 'approvals' and jsonb_typeof(new.data->'approvals') <> 'array' then
    raise exception 'Project approvals must be an array' using errcode = '22023';
  end if;
  if new.data ? 'checklist' and jsonb_typeof(new.data->'checklist') <> 'array' then
    raise exception 'Project checklist must be an array' using errcode = '22023';
  end if;
  if new.collection = 'jilco_phases' and new.data ? 'blocker'
     and jsonb_typeof(new.data->'blocker') not in ('object', 'null') then
    raise exception 'Phase blocker must be an object or null' using errcode = '22023';
  end if;
  if new.record_id is distinct from new.data->>'id' then
    raise exception 'Project execution record id must match its JSON id' using errcode = '23514';
  end if;

  if new.collection = 'jilco_projects' and nullif(new.data->>'contractId', '') is not null
     and not exists (
       select 1 from public.contracts c
       where c.company_id = v_company_id
         and (c.legacy_id = new.data->>'contractId' or c.id::text = new.data->>'contractId')
     ) then
    raise exception 'Project source contract must belong to the same company' using errcode = '23503';
  end if;

  if new.collection = 'jilco_phases' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_company_id::text || ':' || (new.data->>'projectId'), 0));
    select p.data into v_parent_project
    from public.jilco_realtime_data p
      where p.collection = 'jilco_projects'
        and p.record_id = new.data->>'projectId'
        and p.company_id = v_company_id;
    if not found then
      raise exception 'Phase must reference a project in the same company' using errcode = '23503';
    end if;
    if v_parent_project->>'status' = 'completed' then
      if tg_op = 'INSERT' then
        raise exception 'Cannot add a phase to a completed project' using errcode = '23514';
      elsif tg_op = 'UPDATE'
         and (new.data->>'status' is distinct from old.data->>'status' and new.data->>'status' is distinct from 'completed') then
        raise exception 'Cannot reopen a phase after project completion' using errcode = '23514';
      elsif tg_op = 'UPDATE'
         and nullif(btrim(new.data->'blocker'->>'description'), '') is not null
         and nullif(btrim(old.data->'blocker'->>'description'), '') is null then
        raise exception 'Cannot add a blocker after project completion' using errcode = '23514';
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' then
    if v_role not in ('admin', 'manager') then
      raise exception 'Only a project manager or admin can create execution records' using errcode = '42501';
    end if;
    new.execution_created_by := v_user_id;
    if new.collection = 'jilco_projects' and new.data->>'status' = 'completed' then
      raise exception 'A project cannot be created as completed' using errcode = '23514';
    end if;
  elsif tg_op = 'UPDATE' then
    if old.company_id is distinct from v_company_id
       or old.collection is distinct from new.collection
       or old.record_id is distinct from new.record_id then
      raise exception 'Project execution record identity and company are immutable' using errcode = '42501';
    end if;
    if new.collection = 'jilco_phases'
       and old.data->>'projectId' is distinct from new.data->>'projectId' then
      raise exception 'A phase cannot be moved to another project' using errcode = '42501';
    end if;
    if old.execution_created_by is distinct from new.execution_created_by then
      raise exception 'Project execution creator is immutable' using errcode = '42501';
    end if;

    if v_role = 'technician' and new.collection = 'jilco_phases' then
      -- Technicians may update only phase execution fields. Approval state,
      -- parent identity, assignment, budget, and other fields are immutable.
      if (old.data - array['status', 'progressPercentage', 'startDate', 'endDate', 'actualStartDate', 'actualEndDate', 'notes', 'checklist', 'blocker']::text[])
          is distinct from
         (new.data - array['status', 'progressPercentage', 'startDate', 'endDate', 'actualStartDate', 'actualEndDate', 'notes', 'checklist', 'blocker']::text[]) then
        raise exception 'Technicians may update execution fields only' using errcode = '42501';
      end if;
      v_old_checklist := coalesce(old.data->'checklist', '[]'::jsonb);
      v_new_checklist := coalesce(new.data->'checklist', '[]'::jsonb);
      if jsonb_typeof(v_old_checklist) <> 'array' or jsonb_typeof(v_new_checklist) <> 'array' then
        raise exception 'Technicians may change checklist completion only' using errcode = '42501';
      end if;
      if (select coalesce(jsonb_agg(item.value - array['completed', 'completedAt', 'completedBy']::text[] order by item.ordinality), '[]'::jsonb)
          from jsonb_array_elements(v_old_checklist) with ordinality as item(value, ordinality))
         is distinct from
         (select coalesce(jsonb_agg(item.value - array['completed', 'completedAt', 'completedBy']::text[] order by item.ordinality), '[]'::jsonb)
          from jsonb_array_elements(v_new_checklist) with ordinality as item(value, ordinality)) then
        raise exception 'Technicians may change checklist completion only' using errcode = '42501';
      end if;
    elsif v_role not in ('admin', 'manager') then
      raise exception 'Only a project manager or admin can modify project records or approve phases' using errcode = '42501';
    end if;

    if new.collection = 'jilco_projects'
       and old.data->>'status' is distinct from 'completed'
       and new.data->>'status' = 'completed' then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_company_id::text || ':' || new.record_id, 0));
      if not exists (
        select 1 from public.jilco_realtime_data ph
        where ph.collection = 'jilco_phases'
          and ph.data->>'projectId' = new.record_id
          and ph.company_id = v_company_id
      ) or exists (
        select 1 from public.jilco_realtime_data ph
        where ph.collection = 'jilco_phases'
          and ph.data->>'projectId' = new.record_id
          and ph.company_id = v_company_id
          and ph.data->>'status' is distinct from 'completed'
      ) then
        raise exception 'All project phases must be completed before project closure' using errcode = '23514';
      end if;
      if jsonb_typeof(new.data->'checklist') <> 'array' then
        raise exception 'Complete the project handover checklist before closure' using errcode = '23514';
      end if;
      if jsonb_array_length(new.data->'checklist') = 0 or exists (
           select 1 from jsonb_array_elements(new.data->'checklist') as ci(value)
           where coalesce(ci.value->>'completed', 'false') <> 'true'
         ) then
        raise exception 'Complete the project handover checklist before closure' using errcode = '23514';
      end if;
      if new.data ? 'approvals' and jsonb_typeof(new.data->'approvals') <> 'array' then
        raise exception 'Project approvals must be an array' using errcode = '23514';
      end if;
      if not exists (
        select 1 from jsonb_array_elements(coalesce(new.data->'approvals', '[]'::jsonb)) as approval(value)
        where approval.value->>'kind' = 'delivery' and approval.value->>'status' = 'approved'
      ) then
        raise exception 'Delivery approval is required before project closure' using errcode = '23514';
      end if;
      v_handover_id := nullif(new.data->>'handoverDocumentId', '');
      if new.data ? 'attachments' and jsonb_typeof(new.data->'attachments') <> 'array' then
        raise exception 'Project attachments must be an array' using errcode = '23514';
      end if;
      select attachment.value->>'storagePath' into v_pdf_path
      from jsonb_array_elements(coalesce(new.data->'attachments', '[]'::jsonb)) as attachment(value)
      where attachment.value->>'id' = v_handover_id
        and attachment.value->>'type' = 'pdf'
        and attachment.value->>'storagePath' is not null
      limit 1;
      if v_handover_id is null or v_pdf_path is null or not exists (
        select 1 from storage.objects o
        where o.bucket_id = 'project-documents'
          and o.name = v_pdf_path
          and (storage.foldername(o.name))[1] = v_company_id::text
          and (storage.foldername(o.name))[2] = new.record_id
      ) then
        raise exception 'A stored PDF project attachment is required before closure' using errcode = '23514';
      end if;
      if exists (
        select 1 from public.jilco_realtime_data ph
        where ph.collection = 'jilco_phases'
          and ph.data->>'projectId' = new.record_id
          and ph.company_id = v_company_id
          and nullif(btrim(ph.data->'blocker'->>'description'), '') is not null
      ) then
        raise exception 'Resolve open phase blockers before project closure' using errcode = '23514';
      end if;
    end if;
  end if;

  -- Decision attribution is authoritative: a submitted client identity/time is
  -- discarded whenever a decision is created or changed.
  if tg_op = 'UPDATE' then
    v_approvals_changed := new.data->'approvals' is distinct from old.data->'approvals';
  end if;
  if v_approvals_changed and new.data ? 'approvals' and jsonb_typeof(new.data->'approvals') = 'array' then
    for v_approval in select value from jsonb_array_elements(new.data->'approvals') loop
      if v_approval->>'status' in ('approved', 'rejected') then
        v_prior_approval := null;
        if tg_op = 'UPDATE' then
          select prior.value into v_prior_approval
          from jsonb_array_elements(coalesce(old.data->'approvals', '[]'::jsonb)) as prior(value)
          where prior.value->>'id' = v_approval->>'id'
            and prior.value->>'status' = v_approval->>'status'
            and prior.value->>'decidedBy' is not null
            and prior.value->>'decidedAt' is not null
          limit 1;
        end if;
        if v_prior_approval is not null then
          v_approval := jsonb_set(v_approval, '{decidedBy}', v_prior_approval->'decidedBy', true);
          v_approval := jsonb_set(v_approval, '{decidedAt}', v_prior_approval->'decidedAt', true);
        else
          v_approval := jsonb_set(v_approval, '{decidedBy}', to_jsonb(v_user_id::text), true);
          v_approval := jsonb_set(v_approval, '{decidedAt}', to_jsonb(clock_timestamp()), true);
        end if;
      else
        v_approval := v_approval - 'decidedBy' - 'decidedAt';
      end if;
      v_approvals := v_approvals || jsonb_build_array(v_approval);
    end loop;
    new.data := jsonb_set(new.data, '{approvals}', v_approvals, true);
  elsif not v_approvals_changed then
    v_approvals := coalesce(old.data->'approvals', '[]'::jsonb);
    if old.data ? 'approvals' then new.data := jsonb_set(new.data, '{approvals}', v_approvals, true); end if;
  end if;

  if new.data ? 'checklist' and jsonb_typeof(new.data->'checklist') = 'array' then
    for v_check_item in select value from jsonb_array_elements(new.data->'checklist') loop
      v_prior_check_item := null;
      if tg_op = 'UPDATE' then
        if jsonb_typeof(old.data->'checklist') = 'array' then
          select prior.value into v_prior_check_item
          from jsonb_array_elements(old.data->'checklist') as prior(value)
          where prior.value->>'id' = v_check_item->>'id'
          limit 1;
        end if;
      end if;
      if coalesce(v_check_item->'completed', 'false'::jsonb) = 'true'::jsonb
         and (v_prior_check_item is null
              or v_prior_check_item->'completed' is distinct from v_check_item->'completed'
              or not (v_prior_check_item ? 'completedBy' and v_prior_check_item ? 'completedAt')) then
        v_check_item := jsonb_set(v_check_item, '{completedBy}', to_jsonb(v_user_id::text), true);
        v_check_item := jsonb_set(v_check_item, '{completedAt}', to_jsonb(clock_timestamp()), true);
      elsif coalesce(v_check_item->'completed', 'false'::jsonb) <> 'true'::jsonb then
        v_check_item := v_check_item - 'completedBy' - 'completedAt';
      else
        if v_prior_check_item ? 'completedBy' then
          v_check_item := jsonb_set(v_check_item, '{completedBy}', v_prior_check_item->'completedBy', true);
        else
          v_check_item := v_check_item - 'completedBy';
        end if;
        if v_prior_check_item ? 'completedAt' then
          v_check_item := jsonb_set(v_check_item, '{completedAt}', v_prior_check_item->'completedAt', true);
        else
          v_check_item := v_check_item - 'completedAt';
        end if;
      end if;
      v_check_items := v_check_items || jsonb_build_array(v_check_item);
    end loop;
    new.data := jsonb_set(new.data, '{checklist}', v_check_items, true);
  end if;

  if new.collection = 'jilco_phases' and jsonb_typeof(new.data->'blocker') = 'object' then
    new.data := jsonb_set(new.data, '{blocker}',
      jsonb_strip_nulls(jsonb_build_object(
        'description', nullif(btrim(new.data->'blocker'->>'description'), ''),
        'owner', nullif(btrim(new.data->'blocker'->>'owner'), ''),
        'dueDate', nullif(new.data->'blocker'->>'dueDate', '')
      )), true);
  end if;

  return new;
end;
$$;

drop trigger if exists guard_project_execution_record on public.jilco_realtime_data;
create trigger guard_project_execution_record
before insert or update or delete on public.jilco_realtime_data
for each row execute function public.guard_project_execution_record();

revoke all on function public.guard_project_execution_record() from public, anon;
grant execute on function public.guard_project_execution_record() to authenticated;

-- Atomic creation prevents a project from being persisted without its initial
-- phases. RLS and the trigger remain active because this function is invoker.
create or replace function public.create_project_execution(p_project jsonb, p_phases jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_company_id uuid;
  v_role text;
  v_phase jsonb;
  v_project_id text;
  v_inserted integer;
  v_phase_count integer;
  v_existing_creator uuid;
  v_existing_data jsonb;
begin
  select au.company_id, au.role into v_company_id, v_role
  from public.app_users au where au.id = v_user_id;
  if v_user_id is null or v_company_id is null or v_role not in ('admin', 'manager') then
    raise exception 'Project manager or admin role required' using errcode = '42501';
  end if;
  if p_project is null or p_phases is null
     or jsonb_typeof(p_project) <> 'object' or jsonb_typeof(p_phases) <> 'array' then
    raise exception 'Project object and phase array required' using errcode = '22023';
  end if;
  v_project_id := p_project->>'id';
  if nullif(v_project_id, '') is null then
    raise exception 'Project id is required' using errcode = '22023';
  end if;
  v_phase_count := jsonb_array_length(p_phases);
  if v_phase_count = 0 then
    raise exception 'At least one phase is required' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_phases) p
    where jsonb_typeof(p) <> 'object'
       or nullif(p->>'id', '') is null
       or p->>'projectId' is distinct from v_project_id
  ) then
    raise exception 'Every phase must have an id and reference the new project' using errcode = '22023';
  end if;
  if (select count(distinct p.value->>'id') from jsonb_array_elements(p_phases) as p(value)) <> v_phase_count then
    raise exception 'Phase ids must be unique' using errcode = '22023';
  end if;

  insert into public.jilco_realtime_data(collection, record_id, data, company_id)
  values ('jilco_projects', v_project_id, p_project, v_company_id)
  on conflict (collection, record_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    select p.execution_created_by, p.data into v_existing_creator, v_existing_data
    from public.jilco_realtime_data p
    where p.collection = 'jilco_projects' and p.record_id = v_project_id and p.company_id = v_company_id
    for update;
    if not found or v_existing_creator is distinct from v_user_id or v_existing_data is distinct from p_project then
      raise exception 'Project id already exists with different or unauthorized data' using errcode = '23505';
    end if;
    for v_phase in select value from jsonb_array_elements(p_phases) loop
      select p.execution_created_by, p.data into v_existing_creator, v_existing_data
      from public.jilco_realtime_data p
      where p.collection = 'jilco_phases' and p.record_id = v_phase->>'id' and p.company_id = v_company_id
      for update;
      if not found or v_existing_creator is distinct from v_user_id or v_existing_data is distinct from v_phase then
        raise exception 'Phase id already exists with different or unauthorized data' using errcode = '23505';
      end if;
    end loop;
    select count(*) into v_phase_count
    from public.jilco_realtime_data p
    where p.collection = 'jilco_phases' and p.data->>'projectId' = v_project_id and p.company_id = v_company_id;
    if v_phase_count <> jsonb_array_length(p_phases) then
      raise exception 'Existing project phases differ from the submitted plan' using errcode = '23505';
    end if;
    return true;
  end if;

  for v_phase in select value from jsonb_array_elements(p_phases) loop
    insert into public.jilco_realtime_data(collection, record_id, data, company_id)
    values ('jilco_phases', v_phase->>'id', v_phase, v_company_id)
    on conflict (collection, record_id) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted = 0 then
      raise exception 'Phase id already exists' using errcode = '23505';
    end if;
  end loop;
  return true;
end;
$$;

revoke all on function public.create_project_execution(jsonb, jsonb) from public, anon;
grant execute on function public.create_project_execution(jsonb, jsonb) to authenticated;

-- Merge a project/phase patch after locking and tenant-scoping its row. The
-- trigger enforces the caller's allowed fields and returns server audit stamps.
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
  perform 1 from public.jilco_realtime_data r
  where r.collection = p_collection and r.record_id = p_id and r.company_id = v_company_id
  for update;
  if not found then
    raise exception 'Project execution record not found in current company' using errcode = 'P0002';
  end if;
  update public.jilco_realtime_data r
  set data = r.data || p_patch, updated_at = clock_timestamp()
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

-- Private project document store. RLS limits paths to the caller's company and
-- an existing project. Bucket settings enforce content types and 10 MiB size.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('project-documents', 'project-documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists project_documents_company_select on storage.objects;
create policy project_documents_company_select
on storage.objects for select to authenticated
using (
  bucket_id = 'project-documents'
  and (storage.foldername(name))[1] = (select au.company_id::text from public.app_users au where au.id = (select auth.uid()))
  and exists (
    select 1 from public.jilco_realtime_data p
    where p.collection = 'jilco_projects'
      and p.record_id = (storage.foldername(name))[2]
      and p.company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
  )
);

drop policy if exists project_documents_manager_insert on storage.objects;
create policy project_documents_manager_insert
on storage.objects for insert to authenticated
with check (
  bucket_id = 'project-documents'
  and (storage.foldername(name))[1] = (select au.company_id::text from public.app_users au where au.id = (select auth.uid()))
  and exists (
    select 1 from public.app_users au where au.id = (select auth.uid()) and au.role in ('admin', 'manager')
  )
  and exists (
    select 1 from public.jilco_realtime_data p
    where p.collection = 'jilco_projects'
      and p.record_id = (storage.foldername(name))[2]
      and p.company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
  )
);

-- These restrictive policies keep a future broad storage policy from granting
-- extra access to this bucket and explicitly disable overwrite/delete.
drop policy if exists project_documents_tenant_guard on storage.objects;
create policy project_documents_tenant_guard
on storage.objects as restrictive for all to authenticated
using (
  bucket_id <> 'project-documents'
  or (
    (storage.foldername(name))[1] = (select au.company_id::text from public.app_users au where au.id = (select auth.uid()))
    and array_length(storage.foldername(name), 1) = 2
    and name ~ '^[^/]+/[^/]+/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}\.(pdf|jpe?g|png|webp)$'
    and exists (
      select 1 from public.jilco_realtime_data p
      where p.collection = 'jilco_projects'
        and p.record_id = (storage.foldername(name))[2]
        and p.company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
    )
  )
)
with check (
  bucket_id <> 'project-documents'
  or (
    (storage.foldername(name))[1] = (select au.company_id::text from public.app_users au where au.id = (select auth.uid()))
    and array_length(storage.foldername(name), 1) = 2
    and name ~ '^[^/]+/[^/]+/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}\.(pdf|jpe?g|png|webp)$'
    and exists (
      select 1 from public.app_users au where au.id = (select auth.uid()) and au.role in ('admin', 'manager')
    )
    and exists (
      select 1 from public.jilco_realtime_data p
      where p.collection = 'jilco_projects'
        and p.record_id = (storage.foldername(name))[2]
        and p.company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
    )
  )
)
;

drop policy if exists project_documents_no_overwrite on storage.objects;
create policy project_documents_no_overwrite
on storage.objects as restrictive for update to authenticated
using (bucket_id <> 'project-documents')
with check (bucket_id <> 'project-documents');

drop policy if exists project_documents_no_delete on storage.objects;
create policy project_documents_no_delete
on storage.objects as restrictive for delete to authenticated
using (bucket_id <> 'project-documents');

commit;
