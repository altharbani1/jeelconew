-- JEELCO Finance customer profile fields: company name, national short
-- address, primary contact and multiple contacts with roles. Until applied,
-- the frontend keeps them in notes.__customerMeta so saves are not lost.

alter table public.customers
  add column if not exists company_name text,
  add column if not exists national_address_short text,
  add column if not exists primary_contact_name text,
  add column if not exists contacts jsonb not null default '[]'::jsonb;

update public.customers set
  company_name = coalesce(company_name,
    (select n->'__customerMeta'->>'companyName' from jsonb_array_elements(
      case when jsonb_typeof(notes) = 'array' then notes else '[]'::jsonb end) n
     where n ? '__customerMeta' limit 1)),
  national_address_short = coalesce(national_address_short,
    (select n->'__customerMeta'->>'nationalAddressShort' from jsonb_array_elements(
      case when jsonb_typeof(notes) = 'array' then notes else '[]'::jsonb end) n
     where n ? '__customerMeta' limit 1)),
  primary_contact_name = coalesce(primary_contact_name,
    (select n->'__customerMeta'->>'primaryContactName' from jsonb_array_elements(
      case when jsonb_typeof(notes) = 'array' then notes else '[]'::jsonb end) n
     where n ? '__customerMeta' limit 1)),
  contacts = case when jsonb_typeof(
      (select n->'__customerMeta'->'contacts' from jsonb_array_elements(
        case when jsonb_typeof(notes) = 'array' then notes else '[]'::jsonb end) n
       where n ? '__customerMeta' limit 1)) = 'array'
    then (select n->'__customerMeta'->'contacts' from jsonb_array_elements(
        case when jsonb_typeof(notes) = 'array' then notes else '[]'::jsonb end) n
       where n ? '__customerMeta' limit 1)
    else contacts end;

notify pgrst, 'reload schema';
