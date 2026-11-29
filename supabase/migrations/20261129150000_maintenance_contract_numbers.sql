create table public.maintenance_number_counters (
  company_id uuid not null references public.companies(id) on delete cascade,
  contract_year integer not null check (contract_year between 2000 and 2099),
  last_number bigint not null check (last_number > 0),
  primary key (company_id, contract_year)
);
alter table public.maintenance_number_counters enable row level security;
revoke all on public.maintenance_number_counters from public, anon, authenticated;

create or replace function public.reserve_maintenance_number(p_year integer)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_company uuid;
  v_number bigint;
  v_prefix text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select company_id into v_company from public.app_users where id = auth.uid();
  if v_company is null then
    raise exception 'Authenticated user has no company' using errcode = '42501';
  end if;
  if p_year is null or p_year not between 2000 and 2099 then
    raise exception 'Invalid certificate year' using errcode = '22023';
  end if;
  v_prefix := 'MC-' || right(p_year::text, 2) || '-';
  -- The row update serializes reservations and survives certificate deletion.
  insert into public.maintenance_number_counters(company_id, contract_year, last_number)
  values (v_company, p_year, case when p_year = 2026 then 54876 else 1 end)
  on conflict (company_id, contract_year) do update
    set last_number = greatest(maintenance_number_counters.last_number + 1, case when p_year = 2026 then 54876 else 1 end)
  returning last_number into v_number;
  -- Keep compatibility with short numbers already issued before this migration.
  while exists (
    select 1 from public.jilco_realtime_data
     where company_id = v_company and collection = 'jilco_maintenance_contracts'
       and lower(btrim(data->>'number')) = lower(v_prefix || lpad(v_number::text, greatest(5, length(v_number::text)), '0'))
  ) loop
    update public.maintenance_number_counters set last_number = last_number + 1
     where company_id = v_company and contract_year = p_year
     returning last_number into v_number;
  end loop;
  return v_prefix || lpad(v_number::text, greatest(5, length(v_number::text)), '0');
end
$$;
revoke all on function public.reserve_maintenance_number(integer) from public, anon;
grant execute on function public.reserve_maintenance_number(integer) to authenticated;
