-- JEELCO Finance quotations lifecycle: status, validity/expiry, versioning,
-- registered-customer link, line discounts and one-time conversion links.
-- Apply BEFORE deploying the quotes frontend. Until then the frontend keeps
-- lifecycle fields in gallery_images.__quoteMeta and derives line discounts
-- from stored net totals, so saves are not lost.

alter table public.quotes
  add column if not exists customer_legacy_id text,
  add column if not exists customer_vat_number text,
  add column if not exists customer_phone text,
  add column if not exists status text,
  add column if not exists validity_days integer,
  add column if not exists expiry_date date,
  add column if not exists version integer not null default 1,
  add column if not exists parent_legacy_id text,
  add column if not exists history jsonb not null default '[]'::jsonb,
  add column if not exists converted_invoice_number text,
  add column if not exists converted_contract_number text;

alter table public.quote_items
  add column if not exists unit text,
  add column if not exists discount numeric not null default 0;

alter table public.invoices
  add column if not exists quote_legacy_id text,
  add column if not exists quote_ref text;

alter table public.contracts
  add column if not exists quote_legacy_id text;

update public.quotes set
  status = case when gallery_images->'__quoteMeta'->>'status'
      in ('draft','sent','accepted','rejected')
    then gallery_images->'__quoteMeta'->>'status' else 'draft' end,
  customer_legacy_id = coalesce(customer_legacy_id, gallery_images->'__quoteMeta'->>'customerId'),
  validity_days = coalesce(validity_days, nullif(gallery_images->'__quoteMeta'->>'validityDays','')::integer),
  expiry_date = coalesce(expiry_date, nullif(gallery_images->'__quoteMeta'->>'expiryDate','')::date),
  version = coalesce(nullif(gallery_images->'__quoteMeta'->>'version','')::integer, version, 1),
  parent_legacy_id = coalesce(parent_legacy_id, gallery_images->'__quoteMeta'->>'parentQuoteId'),
  history = case when jsonb_typeof(gallery_images->'__quoteMeta'->'history') = 'array'
    then gallery_images->'__quoteMeta'->'history' else history end,
  converted_invoice_number = coalesce(converted_invoice_number, gallery_images->'__quoteMeta'->>'convertedInvoiceNumber'),
  converted_contract_number = coalesce(converted_contract_number, gallery_images->'__quoteMeta'->>'convertedContractNumber')
where status is null;
alter table public.quotes alter column status set default 'draft';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'quotes_status_check') then
    alter table public.quotes add constraint quotes_status_check
      check (status in ('draft', 'sent', 'accepted', 'rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'quotes_history_array_check') then
    alter table public.quotes add constraint quotes_history_array_check
      check (jsonb_typeof(history) = 'array');
  end if;
end $$;

-- One converted invoice/contract per quote, enforced by the database.
create unique index if not exists invoices_company_quote_uidx
  on public.invoices (company_id, quote_legacy_id)
  where nullif(btrim(coalesce(quote_legacy_id, '')), '') is not null;
create unique index if not exists contracts_company_quote_uidx
  on public.contracts (company_id, quote_legacy_id)
  where nullif(btrim(coalesce(quote_legacy_id, '')), '') is not null;

-- Persist lifecycle fields through the existing atomic save RPC.
create or replace function public.save_quote_with_items(
  p_quote jsonb,
  p_items jsonb,
  p_specs jsonb default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_quote_id uuid;
  v_company_id uuid;
begin
  select au.company_id into v_company_id
  from public.app_users as au where au.id = (select auth.uid());
  if v_company_id is null then
    raise exception 'Authenticated user has no company' using errcode = '42501';
  end if;

  insert into public.quotes (
    company_id, legacy_id, number, date, customer_name, customer_address,
    project_name, validity, tax_rate, warranty_installation, warranty_motor,
    payment_terms, terms_and_conditions, features, handover_and_warranty,
    first_party_obligations, second_party_obligations, works_duration,
    show_gallery, gallery_images, total,
    customer_legacy_id, customer_vat_number, customer_phone, status,
    validity_days, expiry_date, version, parent_legacy_id, history,
    converted_invoice_number, converted_contract_number
  ) values (
    v_company_id, p_quote->>'legacy_id', p_quote->>'number',
    nullif(p_quote->>'date', '')::date, p_quote->>'customer_name',
    p_quote->>'customer_address', p_quote->>'project_name',
    p_quote->>'validity', 15, p_quote->>'warranty_installation',
    p_quote->>'warranty_motor', coalesce(p_quote->'payment_terms', '[]'::jsonb),
    p_quote->>'terms_and_conditions', coalesce(p_quote->'features', '[]'::jsonb),
    p_quote->>'handover_and_warranty', p_quote->>'first_party_obligations',
    p_quote->>'second_party_obligations', p_quote->>'works_duration',
    coalesce(nullif(p_quote->>'show_gallery', '')::boolean, false),
    coalesce(p_quote->'gallery_images', '{}'::jsonb),
    coalesce(nullif(p_quote->>'total', '')::numeric, 0),
    p_quote->>'customer_legacy_id', p_quote->>'customer_vat_number',
    p_quote->>'customer_phone', coalesce(p_quote->>'status', 'draft'),
    nullif(p_quote->>'validity_days', '')::integer,
    nullif(p_quote->>'expiry_date', '')::date,
    coalesce(nullif(p_quote->>'version', '')::integer, 1),
    p_quote->>'parent_legacy_id', coalesce(p_quote->'history', '[]'::jsonb),
    p_quote->>'converted_invoice_number', p_quote->>'converted_contract_number'
  )
  on conflict (legacy_id) do update set
    number = excluded.number, date = excluded.date,
    customer_name = excluded.customer_name,
    customer_address = excluded.customer_address,
    project_name = excluded.project_name, validity = excluded.validity,
    tax_rate = 15, warranty_installation = excluded.warranty_installation,
    warranty_motor = excluded.warranty_motor,
    payment_terms = excluded.payment_terms,
    terms_and_conditions = excluded.terms_and_conditions,
    features = excluded.features,
    handover_and_warranty = excluded.handover_and_warranty,
    first_party_obligations = excluded.first_party_obligations,
    second_party_obligations = excluded.second_party_obligations,
    works_duration = excluded.works_duration,
    show_gallery = excluded.show_gallery,
    gallery_images = excluded.gallery_images, total = excluded.total,
    customer_legacy_id = excluded.customer_legacy_id,
    customer_vat_number = excluded.customer_vat_number,
    customer_phone = excluded.customer_phone, status = excluded.status,
    validity_days = excluded.validity_days, expiry_date = excluded.expiry_date,
    version = excluded.version, parent_legacy_id = excluded.parent_legacy_id,
    history = excluded.history,
    converted_invoice_number = excluded.converted_invoice_number,
    converted_contract_number = excluded.converted_contract_number
  returning id into v_quote_id;

  if exists (select 1 from public.quotes q where q.id = v_quote_id
      and coalesce(q.status, 'draft') <> 'draft')
     and coalesce((select jsonb_agg(jsonb_build_object(
            'description', qi.description, 'quantity', qi.quantity,
            'unit_price', qi.unit_price, 'discount', qi.discount, 'total', qi.total)
            order by qi.legacy_id) from public.quote_items qi where qi.quote_id = v_quote_id), '[]'::jsonb)
         is distinct from coalesce((select jsonb_agg(jsonb_build_object(
            'description', item->>'description',
            'quantity', coalesce(nullif(item->>'quantity','')::numeric, 0),
            'unit_price', coalesce(nullif(item->>'unit_price','')::numeric, 0),
            'discount', coalesce(nullif(item->>'discount','')::numeric, 0),
            'total', coalesce(nullif(item->>'total','')::numeric, 0))
            order by item->>'legacy_id')
            from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) item), '[]'::jsonb) then
    raise exception 'Sent quote items are locked; create a new version' using errcode = '42501';
  end if;
  delete from public.quote_items where quote_id = v_quote_id;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'Quote items must be an array' using errcode = '22023';
  end if;
  insert into public.quote_items (
    legacy_id, quote_id, quote_legacy_id, description, details,
    quantity, unit, unit_price, discount, total
  )
  select item.legacy_id, v_quote_id, item.quote_legacy_id, item.description,
         item.details, coalesce(item.quantity, 0), item.unit,
         coalesce(item.unit_price, 0), coalesce(item.discount, 0),
         coalesce(item.total, 0)
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as item(
    legacy_id text, quote_legacy_id text, description text, details text,
    quantity integer, unit text, unit_price numeric, discount numeric,
    total numeric
  );

  if p_specs is not null then
    delete from public.quote_specs where quote_id = v_quote_id;
    insert into public.quote_specs (
      quote_id, quote_legacy_id, elevator_type, capacity, speed, stops,
      drive_type, control_system, power_supply, cabin, doors,
      external_doors, machine_room, rails, ropes, safety, emergency
    ) values (
      v_quote_id, p_specs->>'quote_legacy_id', p_specs->>'elevator_type',
      p_specs->>'capacity', p_specs->>'speed', p_specs->>'stops',
      p_specs->>'drive_type', p_specs->>'control_system',
      p_specs->>'power_supply', p_specs->>'cabin', p_specs->>'doors',
      p_specs->>'external_doors', p_specs->>'machine_room',
      p_specs->>'rails', p_specs->>'ropes', p_specs->>'safety',
      p_specs->>'emergency'
    );
  end if;
  return v_quote_id;
end;
$$;

revoke all on function public.save_quote_with_items(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_quote_with_items(jsonb, jsonb, jsonb) to authenticated;

-- Sent/accepted/rejected quotes are locked: only status transitions and
-- conversion links may change. Drafts are the only deletable quotes.
create or replace function public.guard_quote_lifecycle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if coalesce(old.status, 'draft') <> 'draft' then
      raise exception 'Only draft quotes can be deleted' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and coalesce(old.status, 'draft') <> 'draft' and new.status = 'draft' then
    raise exception 'Sent quotes cannot return to draft' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and coalesce(old.status, 'draft') <> 'draft' then
    if new.number is distinct from old.number
       or new.customer_legacy_id is distinct from old.customer_legacy_id
       or new.customer_name is distinct from old.customer_name
       or new.project_name is distinct from old.project_name
       or new.total is distinct from old.total
       or new.payment_terms is distinct from old.payment_terms
       or new.terms_and_conditions is distinct from old.terms_and_conditions
       or new.features is distinct from old.features
       or new.first_party_obligations is distinct from old.first_party_obligations
       or new.second_party_obligations is distinct from old.second_party_obligations
       or new.handover_and_warranty is distinct from old.handover_and_warranty
       or new.works_duration is distinct from old.works_duration
       or new.expiry_date is distinct from old.expiry_date then
      raise exception 'Sent quotes are locked; create a new version'
        using errcode = '42501';
    end if;
    if old.converted_invoice_number is not null
       and new.converted_invoice_number is distinct from old.converted_invoice_number then
      raise exception 'Quote already converted to an invoice' using errcode = '42501';
    end if;
    if old.converted_contract_number is not null
       and new.converted_contract_number is distinct from old.converted_contract_number then
      raise exception 'Quote already converted to a contract' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists z_guard_quote_lifecycle on public.quotes;
create trigger z_guard_quote_lifecycle
before update or delete on public.quotes
for each row execute function public.guard_quote_lifecycle();

notify pgrst, 'reload schema';
