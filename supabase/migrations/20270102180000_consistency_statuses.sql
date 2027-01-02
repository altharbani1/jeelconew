-- Package C (2027-01-02): one warranty certificate per contract.
-- A partial unique index would fail to build while legacy duplicates
-- exist, so this is a guard trigger instead: it blocks INSERT of a
-- second certificate for a contract, and UPDATE that moves a
-- certificate onto a contract that already has one. Existing
-- duplicates stay untouched and remain editable (no deletion, no
-- breaking current records); the UI flags them for manual review.
-- Certificates without a contract link are unaffected.

create or replace function public.validate_warranty_contract_unique()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_contract_id text := nullif(btrim(coalesce(new.data->>'contractId', '')), '');
  v_contract_number text := nullif(lower(btrim(coalesce(new.data->>'contractNumber', ''))), '');
  v_existing text;
begin
  if new.collection <> 'jilco_warranties_archive' then
    return new;
  end if;
  if v_contract_id is null and v_contract_number is null then
    return new;
  end if;
  -- Editing an existing record without changing its contract link is
  -- always allowed, even if a legacy duplicate shares that contract.
  if tg_op = 'UPDATE'
     and nullif(btrim(coalesce(old.data->>'contractId', '')), '') is not distinct from v_contract_id
     and nullif(lower(btrim(coalesce(old.data->>'contractNumber', ''))), '')
         is not distinct from v_contract_number then
    return new;
  end if;
  select other.data->>'certificateNumber' into v_existing
  from public.jilco_realtime_data other
  where other.collection = 'jilco_warranties_archive'
    and other.company_id is not distinct from new.company_id
    and other.record_id <> new.record_id
    and (
      (v_contract_id is not null
        and nullif(btrim(coalesce(other.data->>'contractId', '')), '') = v_contract_id)
      or (v_contract_number is not null
        and nullif(lower(btrim(coalesce(other.data->>'contractNumber', ''))), '')
            = v_contract_number)
    )
  limit 1;
  if v_existing is not null then
    raise exception 'Warranty certificate already exists for this contract: %', v_existing
      using errcode = '23505';
  end if;
  return new;
end
$$;

drop trigger if exists warranty_contract_unique on public.jilco_realtime_data;
create trigger warranty_contract_unique
before insert or update on public.jilco_realtime_data
for each row execute function public.validate_warranty_contract_unique();
