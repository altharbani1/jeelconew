create table public.warranty_number_counters (
  company_id uuid not null references public.companies(id) on delete cascade,
  certificate_year integer not null check (certificate_year between 2000 and 2099),
  last_number bigint not null check (last_number > 0),
  primary key (company_id, certificate_year)
);
alter table public.warranty_number_counters enable row level security;
revoke all on public.warranty_number_counters from public, anon, authenticated;

create or replace function public.reserve_warranty_number(p_year integer)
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
  v_prefix := 'WR-' || right(p_year::text, 2) || '-';
  -- The row update serializes reservations and survives certificate deletion.
  insert into public.warranty_number_counters(company_id, certificate_year, last_number)
  values (v_company, p_year, 1)
  on conflict (company_id, certificate_year) do update
    set last_number = warranty_number_counters.last_number + 1
  returning last_number into v_number;
  -- Keep compatibility with short numbers already issued before this migration.
  while exists (
    select 1 from public.jilco_realtime_data
     where company_id = v_company and collection = 'jilco_warranties_archive'
       and lower(btrim(data->>'certificateNumber')) = lower(v_prefix || lpad(v_number::text, greatest(4, length(v_number::text)), '0'))
  ) loop
    update public.warranty_number_counters set last_number = last_number + 1
     where company_id = v_company and certificate_year = p_year
     returning last_number into v_number;
  end loop;
  return v_prefix || lpad(v_number::text, greatest(4, length(v_number::text)), '0');
end
$$;
revoke all on function public.reserve_warranty_number(integer) from public, anon;
grant execute on function public.reserve_warranty_number(integer) to authenticated;
