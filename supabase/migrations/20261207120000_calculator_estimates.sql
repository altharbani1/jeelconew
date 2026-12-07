begin;

-- Calculator estimates are independent of customer quotations and project costs.
-- Supplier offers are stored in the estimate snapshot, not posted to inventory.
create table public.calculator_estimates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  title text not null check (length(btrim(title)) between 1 and 200),
  status text not null default 'draft' check (status in ('draft', 'final')),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index calculator_estimates_company_recent_idx
  on public.calculator_estimates(company_id, updated_at desc);

alter table public.calculator_estimates enable row level security;

create policy calculator_estimates_company_access
  on public.calculator_estimates for all to authenticated
  using (exists (
    select 1 from public.app_users actor
    where actor.id = (select auth.uid())
      and actor.company_id = calculator_estimates.company_id
      and actor.status = 'active'
      and (actor.role = 'admin'
        or (actor.custom_permissions is not null and 'view_calculator' = any(actor.custom_permissions))
        or (actor.custom_permissions is null and actor.role in ('manager', 'sales')))
  ))
  with check (exists (
    select 1 from public.app_users actor
    where actor.id = (select auth.uid())
      and actor.company_id = calculator_estimates.company_id
      and actor.status = 'active'
      and (actor.role = 'admin'
        or (actor.custom_permissions is not null and 'view_calculator' = any(actor.custom_permissions))
        or (actor.custom_permissions is null and actor.role in ('manager', 'sales')))
  ));

revoke all on public.calculator_estimates from public, anon;
grant select, insert, update, delete on public.calculator_estimates to authenticated;

create function public.guard_calculator_estimate()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.created_by is distinct from (select auth.uid())
       or new.updated_by is distinct from (select auth.uid()) then
      raise exception 'Estimate author must be the current user' using errcode = '42501';
    end if;
    new.created_at := clock_timestamp();
    new.updated_at := new.created_at;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.status = 'final' then
      raise exception 'Finalized estimate cannot be modified' using errcode = '23514';
    end if;
    if new.id is distinct from old.id
       or new.company_id is distinct from old.company_id
       or new.created_by is distinct from old.created_by
       or new.created_at is distinct from old.created_at then
      raise exception 'Estimate ownership cannot be changed' using errcode = '23514';
    end if;
    new.updated_at := clock_timestamp();
    new.updated_by := (select auth.uid());
    return new;
  end if;
  if old.status = 'final' then
    raise exception 'Finalized estimate cannot be deleted' using errcode = '23514';
  end if;
  return old;
end;
$$;

create trigger guard_calculator_estimate
  before insert or update or delete on public.calculator_estimates
  for each row execute function public.guard_calculator_estimate();

create function public.save_calculator_estimate(
  p_id uuid,
  p_title text,
  p_status text,
  p_data jsonb,
  p_expected_updated_at timestamptz default null
)
returns public.calculator_estimates
language plpgsql security invoker set search_path = '' as $$
declare
  v_actor public.app_users;
  v_record public.calculator_estimates;
begin
  select * into v_actor from public.app_users
  where id = (select auth.uid()) and status = 'active';
  if v_actor.id is null or
     not (v_actor.role = 'admin'
       or (v_actor.custom_permissions is not null and 'view_calculator' = any(v_actor.custom_permissions))
       or (v_actor.custom_permissions is null and v_actor.role in ('manager', 'sales'))) then
    raise exception 'Calculator access required' using errcode = '42501';
  end if;
  if p_title is null or length(btrim(p_title)) not between 1 and 200
     or p_data is null or jsonb_typeof(p_data) <> 'object'
     or p_status not in ('draft', 'final') then
    raise exception 'Invalid estimate' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.calculator_estimates(company_id,title,status,data,created_by,updated_by)
    values(v_actor.company_id,btrim(p_title),p_status,p_data,v_actor.id,v_actor.id)
    returning * into v_record;
  else
    if p_expected_updated_at is null then
      raise exception 'Expected revision required' using errcode = '22023';
    end if;
    update public.calculator_estimates
    set title = btrim(p_title), status = p_status, data = p_data
    where id = p_id and company_id = v_actor.company_id
      and status = 'draft' and updated_at = p_expected_updated_at
    returning * into v_record;
    if v_record.id is null then
      raise exception 'Estimate changed or is finalized; refresh and retry' using errcode = '40001';
    end if;
  end if;
  return v_record;
end;
$$;

create function public.delete_calculator_estimate(
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_actor public.app_users;
begin
  select * into v_actor from public.app_users
  where id = (select auth.uid()) and status = 'active';
  if v_actor.id is null or
     not (v_actor.role = 'admin'
       or (v_actor.custom_permissions is not null and 'view_calculator' = any(v_actor.custom_permissions))
       or (v_actor.custom_permissions is null and v_actor.role in ('manager', 'sales'))) then
    raise exception 'Calculator access required' using errcode = '42501';
  end if;
  if p_id is null or p_expected_updated_at is null then
    raise exception 'Estimate id and revision required' using errcode = '22023';
  end if;
  delete from public.calculator_estimates
  where id = p_id and company_id = v_actor.company_id
    and status = 'draft' and updated_at = p_expected_updated_at;
  if not found then
    raise exception 'Estimate changed or is finalized; refresh and retry' using errcode = '40001';
  end if;
end;
$$;

revoke all on function public.save_calculator_estimate(uuid,text,text,jsonb,timestamptz) from public, anon;
grant execute on function public.save_calculator_estimate(uuid,text,text,jsonb,timestamptz) to authenticated;
revoke all on function public.delete_calculator_estimate(uuid,timestamptz) from public, anon;
grant execute on function public.delete_calculator_estimate(uuid,timestamptz) to authenticated;

commit;
