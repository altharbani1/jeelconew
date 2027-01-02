-- Relational optimistic locking (load-test fix): version stamps on the
-- relational document tables so two sessions editing the same customer,
-- quote or contract cannot silently overwrite each other.
do $$
declare t text;
begin
  foreach t in array array['customers','quotes','contracts','invoices','receipts'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I add column if not exists updated_at timestamptz not null default now()', t);
      execute format('update public.%I set updated_at = now() where updated_at is null', t);
    end if;
  end loop;
end $$;

create or replace function public.bump_relational_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := greatest(clock_timestamp(), coalesce(old.updated_at, clock_timestamp()) + interval '1 millisecond');
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['customers','quotes','contracts','invoices','receipts'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists bump_updated_at on public.%I', t);
      execute format('create trigger bump_updated_at before update on public.%I for each row execute function public.bump_relational_updated_at()', t);
    end if;
  end loop;
end $$;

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
  v_existing public.quotes%rowtype;
  v_locked boolean := false;
begin
  select au.company_id into v_company_id
  from public.app_users as au where au.id = (select auth.uid());
  if v_company_id is null then
    raise exception 'Authenticated user has no company' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'Quote items must be an array' using errcode = '22023';
  end if;

  select q.* into v_existing from public.quotes q
  where q.legacy_id = p_quote->>'legacy_id' for update;
  if found and v_existing.company_id is distinct from v_company_id then
    raise exception 'Quote belongs to another company' using errcode = '42501';
  end if;
  -- Optimistic locking: the client sends the updated_at it loaded.
  if coalesce(p_quote->>'__expected_new', '') = 'true' and found then
    raise exception 'Record conflict: quote was created by another session' using errcode = '40001';
  end if;
  if nullif(p_quote->>'__expected_updated_at', '') is not null and found
     and v_existing.updated_at is distinct from (p_quote->>'__expected_updated_at')::timestamptz then
    raise exception 'Record conflict: quote changed by another session' using errcode = '40001';
  end if;
  v_locked := found and coalesce(v_existing.status, 'draft') <> 'draft';

  if v_locked then
    if coalesce((select jsonb_agg(jsonb_build_object(
            'description', qi.description, 'details', qi.details,
            'quantity', qi.quantity, 'unit', qi.unit,
            'unit_price', qi.unit_price, 'discount', qi.discount, 'total', qi.total)
            order by qi.legacy_id)
          from public.quote_items qi where qi.quote_id = v_existing.id), '[]'::jsonb)
       is distinct from coalesce((select jsonb_agg(jsonb_build_object(
            'description', item->>'description', 'details', item->>'details',
            'quantity', coalesce(nullif(item->>'quantity', '')::numeric, 0),
            'unit', item->>'unit',
            'unit_price', coalesce(nullif(item->>'unit_price', '')::numeric, 0),
            'discount', coalesce(nullif(item->>'discount', '')::numeric, 0),
            'total', coalesce(nullif(item->>'total', '')::numeric, 0))
            order by item->>'legacy_id')
          from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) item), '[]'::jsonb) then
      raise exception 'Sent quote items are locked; create a new version' using errcode = '42501';
    end if;
    if p_specs is not null and exists (
      select 1 from public.quote_specs qs where qs.quote_id = v_existing.id
        and (nullif(btrim(coalesce(qs.elevator_type, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'elevator_type', '')), '')
          or nullif(btrim(coalesce(qs.capacity, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'capacity', '')), '')
          or nullif(btrim(coalesce(qs.speed, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'speed', '')), '')
          or nullif(btrim(coalesce(qs.stops, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'stops', '')), '')
          or nullif(btrim(coalesce(qs.drive_type, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'drive_type', '')), '')
          or nullif(btrim(coalesce(qs.control_system, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'control_system', '')), '')
          or nullif(btrim(coalesce(qs.power_supply, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'power_supply', '')), '')
          or nullif(btrim(coalesce(qs.cabin, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'cabin', '')), '')
          or nullif(btrim(coalesce(qs.doors, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'doors', '')), '')
          or nullif(btrim(coalesce(qs.external_doors, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'external_doors', '')), '')
          or nullif(btrim(coalesce(qs.machine_room, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'machine_room', '')), '')
          or nullif(btrim(coalesce(qs.rails, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'rails', '')), '')
          or nullif(btrim(coalesce(qs.ropes, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'ropes', '')), '')
          or nullif(btrim(coalesce(qs.safety, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'safety', '')), '')
          or nullif(btrim(coalesce(qs.emergency, '')), '') is distinct from nullif(btrim(coalesce(p_specs->>'emergency', '')), ''))
    ) then
      raise exception 'Sent quote specifications are locked; create a new version' using errcode = '42501';
    end if;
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

  if not v_locked then
    delete from public.quote_items where quote_id = v_quote_id;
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
  end if;
  return v_quote_id;
end;
$$;
revoke all on function public.save_quote_with_items(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_quote_with_items(jsonb, jsonb, jsonb) to authenticated;
