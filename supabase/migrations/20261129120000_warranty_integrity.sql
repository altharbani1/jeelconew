-- Existing duplicates stop this migration for review without deleting certificates.
create unique index if not exists jilco_warranty_certificate_unique
on public.jilco_realtime_data (company_id, (lower(btrim(data->>'certificateNumber'))))
where collection = 'jilco_warranties_archive';

create or replace function public.validate_warranty_record()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  field text;
  years numeric;
begin
  if new.collection <> 'jilco_warranties_archive' then return new; end if;
  if nullif(btrim(new.data->>'certificateNumber'), '') is null
     or nullif(btrim(new.data->>'customerName'), '') is null
     or nullif(new.data->>'warrantyStartDate', '') is null
     or nullif(new.data->>'warrantyEndDate', '') is null
     or (new.data->>'warrantyEndDate')::date < (new.data->>'warrantyStartDate')::date then
    raise exception 'Invalid warranty certificate dates or identity' using errcode = '23514';
  end if;
  foreach field in array array['periodYears', 'maintenanceYears', 'machineYears', 'installationYears'] loop
    years := coalesce((new.data->>field)::numeric, (new.data->>'periodYears')::numeric);
    if years is null or not (years between 1 and 30 and years = trunc(years)) then
      raise exception 'Invalid warranty coverage duration' using errcode = '23514';
    end if;
  end loop;
  return new;
end
$$;
create trigger warranty_record_integrity
before insert or update on public.jilco_realtime_data
for each row execute function public.validate_warranty_record();
