create unique index if not exists maintenance_contract_number_unique
on public.jilco_realtime_data(company_id, (lower(btrim(data->>'number'))))
where collection = 'jilco_maintenance_contracts';

create or replace function public.validate_maintenance_contract()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare customer text;
begin
 if new.collection <> 'jilco_maintenance_contracts' then return new; end if;
 if nullif(btrim(new.data->>'number'),'') is null
 or nullif(new.data->>'customerId','') is null
 or not coalesce((new.data->>'amount')::numeric > 0 and (new.data->>'amount')::numeric < 'Infinity'::numeric,false)
 or not coalesce((new.data->>'visitsPerYear')::numeric between 1 and 366 and (new.data->>'visitsPerYear')::numeric = trunc((new.data->>'visitsPerYear')::numeric),false)
 or not coalesce((new.data->>'endDate')::date > (new.data->>'startDate')::date,false) then
 raise exception 'Invalid maintenance contract'; end if;
 select data->>'fullName' into customer from public.jilco_realtime_data
 where company_id = new.company_id and collection = 'jilco_customers' and record_id = new.data->>'customerId';
 if not found then raise exception 'Customer does not belong to this company'; end if;
 if nullif(new.data->>'warrantyId','') is not null and not exists(
 select 1 from public.jilco_realtime_data where company_id = new.company_id
 and collection = 'jilco_warranties_archive' and record_id = new.data->>'warrantyId'
 and data->>'customerName' = customer) then raise exception 'Warranty customer mismatch'; end if;
 return new;
end $$;
create trigger maintenance_contract_integrity before insert or update
on public.jilco_realtime_data for each row execute function public.validate_maintenance_contract();
