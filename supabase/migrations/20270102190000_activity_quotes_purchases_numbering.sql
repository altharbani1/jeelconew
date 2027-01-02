-- JEELCO Finance fixes (2027-01-02): activity-log read RPC, quote guards
-- and server-recomputed totals, purchase JSON guards, contract numbering
-- over nested legacy records. Additive/idempotent; no rows are deleted
-- and no existing document is rewritten by this migration.
begin;

-- ---------------------------------------------------------------------------
-- 1) Activity log read RPC. The table/RLS already allow admin/manager
--    (verified live: 21 rows visible to both), but the client swallowed
--    read errors as an empty log. This RPC checks company + permission
--    server-side and returns the same columns the screen maps.
-- ---------------------------------------------------------------------------
create or replace function public.get_activity_log(p_limit integer default 500)
returns table (
  id uuid, user_id uuid, actor_role text, action text, module text,
  entity_kind text, entity_ref text, details jsonb, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_company uuid;
  v_role text;
  v_custom text[];
begin
  select au.company_id, au.role, au.custom_permissions
    into v_company, v_role, v_custom
  from public.app_users au
  where au.id = (select auth.uid()) and au.status = 'active';
  if v_company is null then
    raise exception 'active company member required' using errcode = '42501';
  end if;
  if not (v_role = 'admin'
          or (v_custom is not null and 'view_activity_log' = any (v_custom))
          or (v_custom is null and v_role = 'manager')) then
    raise exception 'view_activity_log permission required' using errcode = '42501';
  end if;
  return query
    select al.id, al.user_id, al.actor_role, al.action, al.module,
           al.entity_kind, al.entity_ref, al.details, al.created_at
    from public.activity_log al
    where al.company_id = v_company
    order by al.created_at desc
    limit greatest(1, least(coalesce(p_limit, 500), 1000));
end
$$;
revoke all on function public.get_activity_log(integer) from public, anon;
grant execute on function public.get_activity_log(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Quote lifecycle guard: no direct INSERT as sent/accepted/converted,
--    no sending an expired draft (renewal in the same update is allowed
--    because the check reads the NEW expiry date).
-- ---------------------------------------------------------------------------
create or replace function public.guard_quote_lifecycle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  old_status text := coalesce(old.status, 'draft');
  new_status text := coalesce(new.status, 'draft');
begin
  if tg_op = 'DELETE' then
    if old_status <> 'draft' then
      raise exception 'Only draft quotes can be deleted' using errcode = '42501';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    -- A client-created quote always starts as an unconverted draft;
    -- accepted/sent/conversion-linked rows cannot be inserted directly.
    -- (Service-role imports without an auth user are not client writes.)
    if (select auth.uid()) is not null then
      if new_status <> 'draft' then
        raise exception 'New quotes must start as draft' using errcode = '42501';
      end if;
      if nullif(btrim(coalesce(new.converted_invoice_number, '')), '') is not null
         or nullif(btrim(coalesce(new.converted_contract_number, '')), '') is not null then
        raise exception 'New quotes cannot carry conversion links' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if not (
      (old_status = 'draft' and new_status in ('draft', 'sent'))
      or (old_status = 'sent' and new_status in ('sent', 'accepted', 'rejected'))
      or (old_status in ('accepted', 'rejected') and new_status = old_status)
    ) then
      raise exception 'Invalid quote status transition % -> %', old_status, new_status
        using errcode = '42501';
    end if;
    -- An expired draft cannot be sent. Renewing the date/validity in the
    -- same operation is allowed because the check reads the NEW expiry.
    if old_status = 'draft' and new_status = 'sent'
       and (select auth.uid()) is not null
       and coalesce(new.expiry_date,
             new.date + coalesce(new.validity_days, 15))
           < (now() at time zone 'Asia/Riyadh')::date then
      raise exception 'Expired quote cannot be sent; renew its date or validity first'
        using errcode = '42501';
    end if;
    if old_status <> 'draft' then
      if new.number is distinct from old.number
         or new.date is distinct from old.date
         or nullif(btrim(coalesce(new.warranty_installation, '')), '')
              is distinct from nullif(btrim(coalesce(old.warranty_installation, '')), '')
         or nullif(btrim(coalesce(new.warranty_motor, '')), '')
              is distinct from nullif(btrim(coalesce(old.warranty_motor, '')), '')
         or new.validity_days is distinct from old.validity_days
         or new.customer_legacy_id is distinct from old.customer_legacy_id
         or new.customer_name is distinct from old.customer_name
         or nullif(btrim(coalesce(new.customer_address, '')), '')
              is distinct from nullif(btrim(coalesce(old.customer_address, '')), '')
         or nullif(btrim(coalesce(new.customer_vat_number, '')), '')
              is distinct from nullif(btrim(coalesce(old.customer_vat_number, '')), '')
         or nullif(btrim(coalesce(new.customer_phone, '')), '')
              is distinct from nullif(btrim(coalesce(old.customer_phone, '')), '')
         or new.project_name is distinct from old.project_name
         or new.total is distinct from old.total
         or new.payment_terms is distinct from old.payment_terms
         or new.terms_and_conditions is distinct from old.terms_and_conditions
         or new.features is distinct from old.features
         or new.first_party_obligations is distinct from old.first_party_obligations
         or new.second_party_obligations is distinct from old.second_party_obligations
         or new.handover_and_warranty is distinct from old.handover_and_warranty
         or new.works_duration is distinct from old.works_duration
         or new.expiry_date is distinct from old.expiry_date
         or new.version is distinct from old.version
         or new.parent_legacy_id is distinct from old.parent_legacy_id then
        raise exception 'Sent quotes are locked; create a new version' using errcode = '42501';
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
  end if;
  return new;
end;
$$;
drop trigger if exists z_guard_quote_lifecycle on public.quotes;
create trigger z_guard_quote_lifecycle
before insert or update or delete on public.quotes
for each row execute function public.guard_quote_lifecycle();

-- ---------------------------------------------------------------------------
-- 3) save_quote_with_items: server-recomputed line/quote totals, negative
--    amounts and over-discount rejected (client total never trusted).
-- ---------------------------------------------------------------------------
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
  v_item jsonb;
  v_qty numeric; v_unit numeric; v_discount numeric; v_gross numeric;
  v_line_total numeric; v_total numeric := 0;
  v_items jsonb := '[]'::jsonb;
begin
  select au.company_id into v_company_id
  from public.app_users as au where au.id = (select auth.uid());
  if v_company_id is null then
    raise exception 'Authenticated user has no company' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'Quote items must be an array' using errcode = '22023';
  end if;

  -- Server-side amounts: the client total is never trusted. Reject
  -- negative quantity/price/discount and discount above the line gross;
  -- recompute every line total and the quote total (before VAT, the
  -- stored convention) from quantity x unit_price - discount.
  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_qty := coalesce(nullif(v_item->>'quantity', '')::numeric, 0);
    v_unit := coalesce(nullif(v_item->>'unit_price', '')::numeric, 0);
    v_discount := coalesce(nullif(v_item->>'discount', '')::numeric, 0);
    if v_qty < 0 or v_unit < 0 or v_discount < 0 then
      raise exception 'Quote item amounts must not be negative' using errcode = '22023';
    end if;
    v_gross := round(v_qty * v_unit, 2);
    if v_discount > v_gross + 0.01 then
      raise exception 'Quote item discount exceeds line gross' using errcode = '22023';
    end if;
    v_line_total := round(v_gross - v_discount, 2);
    v_total := round(v_total + v_line_total, 2);
    v_items := v_items || jsonb_set(v_item, '{total}', to_jsonb(v_line_total));
  end loop;
  p_items := v_items;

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
    case when v_locked then v_existing.total else v_total end,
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

-- ---------------------------------------------------------------------------
-- 4) Purchase JSON guards (jilco_purchase_invoices / jilco_supplier_payments
--    in jilco_realtime_data). Totals are recomputed server-side with the
--    same tax treatments as lib/governance.mjs purchaseTaxAmounts;
--    negative amounts, unknown suppliers (client writes), payments above
--    the invoice remainder and supplier/invoice mismatches are rejected.
--    Service-role imports (no auth user) skip the supplier-existence
--    check so a bulk import order cannot deadlock, but amounts are
--    still validated and totals recomputed.
-- ---------------------------------------------------------------------------
create or replace function public.guard_purchase_json()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_data jsonb := coalesce(new.data, '{}'::jsonb);
  v_supplier text := nullif(btrim(coalesce(v_data->>'supplierId', '')), '');
  v_item jsonb;
  v_entered numeric := 0;
  v_qty numeric; v_unit numeric; v_line numeric;
  v_treatment text := coalesce(nullif(v_data->>'taxTreatment', ''), 'exclusive');
  v_recoverable_pct numeric := least(100, greatest(0,
    coalesce(nullif(v_data->>'recoverablePercent', '')::numeric, 100)));
  v_base numeric; v_tax numeric; v_recoverable numeric; v_grand numeric;
  v_paid numeric; v_amount numeric; v_invoice jsonb; v_invoice_grand numeric;
  v_others numeric;
begin
  if new.collection = 'jilco_purchase_invoices' then
    if v_supplier is null and (select auth.uid()) is not null then
      raise exception 'Purchase invoice supplier is required' using errcode = '22023';
    end if;
    if (select auth.uid()) is not null and not exists (
      select 1 from public.jilco_realtime_data s
      where s.collection = 'jilco_suppliers' and s.company_id = new.company_id
        and (s.record_id = v_supplier or s.data->>'id' = v_supplier)
    ) then
      raise exception 'Purchase invoice supplier does not exist' using errcode = '23503';
    end if;
    if jsonb_typeof(coalesce(v_data->'items', '[]'::jsonb)) <> 'array' then
      raise exception 'Purchase invoice items must be an array' using errcode = '22023';
    end if;
    for v_item in select value from jsonb_array_elements(coalesce(v_data->'items', '[]'::jsonb)) loop
      v_qty := coalesce(nullif(v_item->>'quantity', '')::numeric, 0);
      v_unit := coalesce(nullif(v_item->>'unitPrice', '')::numeric, 0);
      v_line := coalesce(nullif(v_item->>'total', '')::numeric, round(v_qty * v_unit, 2));
      if v_qty < 0 or v_unit < 0 or v_line < 0 then
        raise exception 'Purchase item amounts must not be negative' using errcode = '22023';
      end if;
      v_entered := round(v_entered + v_line, 2);
    end loop;
    if v_treatment = 'inclusive' then
      v_base := round(v_entered / 1.15, 2); v_tax := round(v_entered - v_base, 2);
      v_grand := v_entered;
    elsif v_treatment in ('zero', 'exempt') then
      v_base := v_entered; v_tax := 0; v_grand := v_entered;
    elsif v_treatment = 'reverse_charge' then
      v_base := v_entered; v_tax := round(v_base * 0.15, 2); v_grand := v_base;
    else
      v_treatment := 'exclusive';
      v_base := v_entered; v_tax := round(v_base * 0.15, 2);
      v_grand := round(v_base + v_tax, 2);
    end if;
    v_recoverable := case when v_treatment = 'exempt' then 0
      else round(v_tax * v_recoverable_pct / 100, 2) end;
    -- Paid amount follows actual supplier payments; a stored opening
    -- paidAmount without payment records is preserved, never erased.
    select coalesce(sum(greatest(0, coalesce(nullif(p.data->>'amount', '')::numeric, 0))), 0)
      into v_paid
    from public.jilco_realtime_data p
    where p.collection = 'jilco_supplier_payments' and p.company_id = new.company_id
      and p.data->>'invoiceId' = coalesce(v_data->>'id', new.record_id);
    v_paid := greatest(round(v_paid, 2),
      round(coalesce(nullif(v_data->>'paidAmount', '')::numeric, 0), 2));
    if v_paid > v_grand + 0.005 and coalesce(v_data->>'status', '') <> 'draft' then
      raise exception 'Purchase invoice total is below the amount already paid'
        using errcode = '22023';
    end if;
    v_data := v_data || jsonb_build_object(
      'taxTreatment', v_treatment,
      'totalAmount', v_base, 'taxAmount', v_tax,
      'recoverableTaxAmount', v_recoverable, 'grandTotal', v_grand,
      'paidAmount', v_paid);
    if coalesce(v_data->>'status', '') not in ('draft', 'rejected', '') then
      v_data := jsonb_set(v_data, '{status}', to_jsonb(
        case when v_grand > 0 and v_paid >= v_grand - 0.005 then 'paid'
             when v_paid > 0 then 'partial' else 'approved' end));
    end if;
    new.data := v_data;
    return new;
  end if;

  if new.collection = 'jilco_supplier_payments' then
    v_amount := coalesce(nullif(v_data->>'amount', '')::numeric, 0);
    if v_amount <= 0 then
      raise exception 'Supplier payment amount must be greater than zero'
        using errcode = '22023';
    end if;
    if v_supplier is null and (select auth.uid()) is not null then
      raise exception 'Supplier payment supplier is required' using errcode = '22023';
    end if;
    if (select auth.uid()) is not null and not exists (
      select 1 from public.jilco_realtime_data s
      where s.collection = 'jilco_suppliers' and s.company_id = new.company_id
        and (s.record_id = v_supplier or s.data->>'id' = v_supplier)
    ) then
      raise exception 'Supplier payment supplier does not exist' using errcode = '23503';
    end if;
    if nullif(btrim(coalesce(v_data->>'invoiceId', '')), '') is not null then
      select i.data into v_invoice
      from public.jilco_realtime_data i
      where i.collection = 'jilco_purchase_invoices' and i.company_id = new.company_id
        and (i.record_id = v_data->>'invoiceId' or i.data->>'id' = v_data->>'invoiceId')
      limit 1;
      if v_invoice is null then
        raise exception 'Supplier payment invoice does not exist' using errcode = '23503';
      end if;
      if nullif(v_invoice->>'supplierId', '') is not null
         and v_invoice->>'supplierId' <> v_supplier then
        raise exception 'Supplier payment supplier does not match the invoice supplier'
          using errcode = '22023';
      end if;
      v_invoice_grand := coalesce(
        nullif(v_invoice->>'grandTotal', '')::numeric,
        coalesce(nullif(v_invoice->>'totalAmount', '')::numeric, 0)
          + coalesce(nullif(v_invoice->>'taxAmount', '')::numeric, 0));
      select coalesce(sum(greatest(0, coalesce(nullif(p.data->>'amount', '')::numeric, 0))), 0)
        into v_others
      from public.jilco_realtime_data p
      where p.collection = 'jilco_supplier_payments' and p.company_id = new.company_id
        and p.data->>'invoiceId' = v_data->>'invoiceId'
        and p.record_id <> new.record_id;
      if round(v_others + v_amount, 2) > v_invoice_grand + 0.005 then
        raise exception 'Supplier payment exceeds the invoice remainder'
          using errcode = '22023';
      end if;
    end if;
    return new;
  end if;
  return new;
end
$$;
revoke all on function public.guard_purchase_json() from public, anon, authenticated;
drop trigger if exists zz_purchase_guard on public.jilco_realtime_data;
create trigger zz_purchase_guard
before insert or update on public.jilco_realtime_data
for each row
when (new.collection in ('jilco_purchase_invoices', 'jilco_supplier_payments'))
execute function public.guard_purchase_json();

-- ---------------------------------------------------------------------------
-- 5) reserve_document_number: legacy contracts nest the number under
--    data.data.number, so the existing-sequence scan missed FA-453 and
--    could reissue FA-451..453. Scan every known nesting.
-- ---------------------------------------------------------------------------
create or replace function public.reserve_document_number(
  p_kind text, p_year integer, p_draft_id text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_prefix text;
  v_collection text;
  v_floor bigint := 0;
  v_existing bigint := 0;
  v_sequence bigint;
  v_number text;
  v_pattern text;
begin
  select au.company_id into v_company from public.app_users au
  where au.id = (select auth.uid()) and au.status = 'active';
  if v_company is null then
    raise exception 'Authenticated company user required' using errcode = '42501';
  end if;
  if p_year is null or p_year not between 2000 and 9999 then
    raise exception 'Invalid document year' using errcode = '22023';
  end if;
  select prefix, collection, floor_seq into v_prefix, v_collection, v_floor
  from (values
    ('quote', 'Q', 'jilco_quotes_archive', 0),
    ('contract', 'FA', 'jilco_contracts_archive', 450),
    ('claim', 'FC', 'jilco_claims_archive', 0),
    ('receipt', 'RV', '', 0),
    ('expense_voucher', 'PV', 'jilco_expenses_archive', 0),
    ('purchase_invoice', 'PINV', 'jilco_purchase_invoices', 0),
    ('project', 'PRJ', 'jilco_projects', 0),
    ('tax_note_credit', 'CN', 'jilco_tax_notes', 0),
    ('tax_note_debit', 'DN', 'jilco_tax_notes', 0)
  ) as kinds(kind, prefix, collection, floor_seq)
  where kind = p_kind;
  if v_prefix is null then
    raise exception 'Unknown document kind %', p_kind using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(v_company::text || ':docnum:' || p_kind || ':' || p_year::text, 0));
  if nullif(p_draft_id, '') is not null then
    select number into v_number from public.document_number_reservations
    where company_id = v_company and kind = p_kind and draft_id = p_draft_id;
    if v_number is not null then return v_number; end if;
  end if;
  v_pattern := case when p_kind = 'contract'
    then '^FA-([0-9]+)$'
    else '^' || v_prefix || '-' || p_year::text || '-([0-9]+)$' end;
  if v_collection <> '' then
    select coalesce(max((regexp_match(coalesce(r.data->>'number',
             r.data->'details'->>'number', r.data->'data'->>'number',
             r.record_id, ''), v_pattern))[1]::bigint), 0)
      into v_existing
    from public.jilco_realtime_data r
    where r.company_id = v_company and r.collection = v_collection;
  elsif p_kind = 'receipt' then
    select coalesce(max((regexp_match(r.number, v_pattern))[1]::bigint), 0)
      into v_existing
    from public.receipts r where r.company_id = v_company;
  end if;
  select greatest(coalesce(max(sequence), 0), v_existing, v_floor) + 1
    into v_sequence
  from public.document_number_reservations
  where company_id = v_company and kind = p_kind and year = p_year;
  v_number := case when p_kind = 'contract'
    then 'FA-' || v_sequence::text
    else v_prefix || '-' || p_year::text || '-' || lpad(v_sequence::text, 3, '0') end;
  insert into public.document_number_reservations
    (company_id, kind, year, sequence, number, draft_id, created_by)
  values (v_company, p_kind, p_year, v_sequence, v_number,
          nullif(p_draft_id, ''), (select auth.uid()));
  return v_number;
end;
$$;
revoke all on function public.reserve_document_number(text, integer, text) from public, anon;
grant execute on function public.reserve_document_number(text, integer, text) to authenticated;

commit;
notify pgrst, 'reload schema';
