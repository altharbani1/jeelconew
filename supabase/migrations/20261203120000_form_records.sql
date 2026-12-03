create table if not exists public.form_records (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  form_type text not null check (form_type in ('elevator-survey', 'handover', 'readiness', 'maintenance', 'delivery')),
  title text not null,
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  status text not null default 'draft' check (status in ('draft', 'approved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id)
);

create index if not exists form_records_company_updated_idx
  on public.form_records (company_id, updated_at desc);

alter table public.form_records enable row level security;

create policy form_records_company_access on public.form_records
  for all to authenticated
  using (company_id = (select company_id from public.app_users where id = (select auth.uid())))
  with check (company_id = (select company_id from public.app_users where id = (select auth.uid())));

revoke all on public.form_records from public, anon;
grant select, insert, update, delete on public.form_records to authenticated;

create or replace function public.protect_approved_form_record()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'approved' then
    raise exception 'Approved form records are locked' using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger protect_approved_form_record
  before update or delete on public.form_records
  for each row execute function public.protect_approved_form_record();

create or replace function public.save_form_record(
  p_id uuid,
  p_form_type text,
  p_title text,
  p_data jsonb,
  p_status text default 'draft',
  p_expected_updated_at timestamptz default null
)
returns public.form_records
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_company_id uuid;
  v_record public.form_records;
begin
  select company_id into v_company_id from public.app_users where id = (select auth.uid());
  if v_company_id is null then
    raise exception 'Authenticated user has no company' using errcode = '42501';
  end if;
  if p_id is not null and p_expected_updated_at is null then
    raise exception 'Expected revision is required when updating a form' using errcode = '22023';
  end if;

  insert into public.form_records (id, company_id, form_type, title, data, status, created_by, updated_by)
  values (coalesce(p_id, gen_random_uuid()), v_company_id, p_form_type, p_title, p_data, p_status, (select auth.uid()), (select auth.uid()))
  on conflict (id) do update set
    title = excluded.title,
    data = excluded.data,
    status = excluded.status,
    updated_at = now(),
    updated_by = excluded.updated_by
  where public.form_records.company_id = excluded.company_id
    and public.form_records.form_type = excluded.form_type
    and public.form_records.updated_at = p_expected_updated_at
    and public.form_records.status = 'draft'
  returning * into v_record;

  if v_record.id is null then
    raise exception 'Form changed or is no longer editable; refresh the archive' using errcode = '40001';
  end if;
  return v_record;
end;
$$;

revoke all on function public.save_form_record(uuid, text, text, jsonb, text, timestamptz) from public, anon;
grant execute on function public.save_form_record(uuid, text, text, jsonb, text, timestamptz) to authenticated;
