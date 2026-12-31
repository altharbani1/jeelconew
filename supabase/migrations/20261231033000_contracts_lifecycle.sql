-- JEELCO Finance contracts lifecycle: statuses, VAT split, amendments,
-- expected delivery, second-party representative and unique numbering.
-- Apply BEFORE deploying the contracts frontend. Until then the frontend
-- keeps these fields in technical_specs.__contractMeta as a fallback.

alter table public.contracts
  add column if not exists status text,
  add column if not exists contract_type text,
  add column if not exists quote_number text,
  add column if not exists customer_legacy_id text,
  add column if not exists second_party_representative text,
  add column if not exists second_party_national_id text,
  add column if not exists value_before_tax numeric,
  add column if not exists tax_amount numeric,
  add column if not exists expected_delivery_date date,
  add column if not exists approved_at timestamptz,
  add column if not exists cancelled_reason text,
  add column if not exists internal_notes text,
  add column if not exists amendments jsonb not null default '[]'::jsonb;

-- Preserve pre-migration lifecycle state from __contractMeta; older legacy
-- contracts were saved as printable signed contracts and read approved.
update public.contracts set
  status = case when technical_specs->'__contractMeta'->>'status'
      in ('draft','approved','active','ended','cancelled')
    then technical_specs->'__contractMeta'->>'status' else 'approved' end,
  quote_number = coalesce(quote_number, technical_specs->'__contractMeta'->>'quoteNumber'),
  customer_legacy_id = coalesce(customer_legacy_id, technical_specs->'__contractMeta'->>'customerId'),
  amendments = case when jsonb_typeof(technical_specs->'__contractMeta'->'amendments') = 'array'
    then technical_specs->'__contractMeta'->'amendments' else amendments end
where status is null;
alter table public.contracts alter column status set default 'draft';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contracts_status_check') then
    alter table public.contracts
      add constraint contracts_status_check
      check (status in ('draft', 'approved', 'active', 'ended', 'cancelled'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contracts_amendments_array_check') then
    alter table public.contracts
      add constraint contracts_amendments_array_check
      check (jsonb_typeof(amendments) = 'array');
  end if;
end $$;

-- One contract number per company; reserving FA-### cannot collide silently.
do $$
begin
  if exists (select 1 from public.contracts
      where nullif(btrim(coalesce(number, '')), '') is not null
      group by company_id, number having count(*) > 1) then
    raise notice 'Duplicate contract numbers exist; unique index skipped until cleaned';
  else
    create unique index if not exists contracts_company_number_uidx
      on public.contracts (company_id, number)
      where nullif(btrim(coalesce(number, '')), '') is not null;
  end if;
end $$;

create or replace function public.guard_contract_lifecycle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  had_open_amendment boolean;
begin
  if tg_op = 'DELETE' then
    if coalesce(old.status, 'approved') <> 'draft' then
      raise exception 'Only draft contracts can be deleted; cancel the contract instead'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if coalesce(old.status, 'approved') <> 'draft'
       and new.number is distinct from old.number then
      raise exception 'Approved contract number cannot change' using errcode = '42501';
    end if;

    select exists (
      select 1 from jsonb_array_elements(coalesce(old.amendments, '[]'::jsonb)) amendment
      where amendment->>'status' = 'draft'
    ) into had_open_amendment;

    -- Approved/active contracts change only through an open amendment draft;
    -- a bare status transition (activate/end/cancel) stays allowed.
    if coalesce(old.status, 'approved') in ('approved', 'active')
       and not had_open_amendment
       and (new.total_value is distinct from old.total_value
         or new.value_before_tax is distinct from old.value_before_tax
         or new.tax_amount is distinct from old.tax_amount
         or new.second_party_name is distinct from old.second_party_name
         or new.location is distinct from old.location
         or new.payment_terms is distinct from old.payment_terms
         or new.technical_specs is distinct from old.technical_specs
         or new.first_party_obligations is distinct from old.first_party_obligations
         or new.second_party_obligations is distinct from old.second_party_obligations
         or new.handover_and_warranty is distinct from old.handover_and_warranty) then
      raise exception 'Approved contracts change only through an amendment'
        using errcode = '42501';
    end if;

    if coalesce(old.status, 'approved') <> 'draft' and new.status = 'draft' then
      raise exception 'Approved contracts cannot return to draft' using errcode = '42501';
    end if;

    if coalesce(old.status, 'approved') in ('ended', 'cancelled')
       and new.status is distinct from old.status then
      raise exception 'Ended or cancelled contracts cannot reopen' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists z_guard_contract_lifecycle on public.contracts;
create trigger z_guard_contract_lifecycle
before update or delete on public.contracts
for each row execute function public.guard_contract_lifecycle();

notify pgrst, 'reload schema';
