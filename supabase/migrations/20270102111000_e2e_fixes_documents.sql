alter table public.invoices add column if not exists customer_legacy_id text;
-- E2E acceptance fixes for JEELCO Finance documents (2027-01-02 report).
-- Proposed migration only: apply through the normal Supabase migration flow
-- before/with the matching frontend. It is additive except for replacing
-- guard/RPC functions with stricter versions and normalizing the customer
-- notes metadata envelope that the optimistic-concurrency guard compares.
begin;

-- ---------------------------------------------------------------------------
-- 31: invoice document fields that the editor already collects.
-- ---------------------------------------------------------------------------
alter table public.invoices
  add column if not exists invoice_type text not null default 'standard',
  add column if not exists supply_date date,
  add column if not exists po_ref text,
  add column if not exists notes text,
  add column if not exists customer_address text,
  add column if not exists customer_phone text,
  add column if not exists issued_at timestamptz,
  add column if not exists qr_text text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_invoice_type_check') then
    alter table public.invoices add constraint invoices_invoice_type_check
      check (invoice_type in ('standard', 'simplified'));
  end if;
end $$;

-- 16/29: one receipt number and one claim number per company. If historical
-- duplicates already exist the index is skipped with a notice (same pattern
-- as contract numbers) so the rest of the migration still applies; clean the
-- duplicates and re-run this block to enforce it.
do $$
begin
  if exists (
    select 1 from public.receipts
    where nullif(btrim(coalesce(number, '')), '') is not null
    group by company_id, lower(btrim(number)) having count(*) > 1
  ) then
    raise notice 'Duplicate receipt numbers exist; receipts_company_number_uidx skipped until cleaned';
  else
    create unique index if not exists receipts_company_number_uidx
      on public.receipts (company_id, lower(btrim(number)))
      where nullif(btrim(coalesce(number, '')), '') is not null;
  end if;

  if exists (
    select 1 from public.jilco_realtime_data
    where collection = 'jilco_claims_archive'
      and nullif(btrim(coalesce(data->>'number', '')), '') is not null
    group by company_id, lower(btrim(data->>'number')) having count(*) > 1
  ) then
    raise notice 'Duplicate claim numbers exist; jilco_claims_company_number_uidx skipped until cleaned';
  else
    create unique index if not exists jilco_claims_company_number_uidx
      on public.jilco_realtime_data (company_id, lower(btrim(data->>'number')))
      where collection = 'jilco_claims_archive'
        and nullif(btrim(coalesce(data->>'number', '')), '') is not null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6: the customer update guard compares the stored notes jsonb (which ends
-- with a __customerMeta envelope) with the notes the UI reconstructs from the
-- loaded customer. Normalize every stored envelope to the column values so
-- the reconstruction matches after a reload. Visible notes are preserved.
-- ---------------------------------------------------------------------------
update public.customers c
set notes = coalesce((
      select jsonb_agg(n order by ord)
      from jsonb_array_elements(
        case when jsonb_typeof(c.notes) = 'array' then c.notes else '[]'::jsonb end
      ) with ordinality as t(n, ord)
      where not (n ? '__customerMeta')
    ), '[]'::jsonb)
    || jsonb_build_array(jsonb_build_object('__customerMeta', jsonb_build_object(
      'companyName', coalesce(c.company_name, ''),
      'nationalAddressShort', coalesce(c.national_address_short, ''),
      'primaryContactName', coalesce(c.primary_contact_name, ''),
      'contacts', case
        when jsonb_typeof(c.contacts) = 'array' and jsonb_array_length(c.contacts) > 0
          then c.contacts
        else coalesce((
          select n->'__customerMeta'->'contacts'
          from jsonb_array_elements(
            case when jsonb_typeof(c.notes) = 'array' then c.notes else '[]'::jsonb end) n
          where n ? '__customerMeta'
            and jsonb_typeof(n->'__customerMeta'->'contacts') = 'array'
          limit 1), '[]'::jsonb)
      end
    )));

-- Helper: signed total of issued tax notes for an invoice (debit +, credit -).
create or replace function public.invoice_tax_notes_total(p_company_id uuid, p_invoice_number text)
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(
    case when note.data->>'kind' = 'debit' then 1 else -1 end
    * coalesce((note.data->>'grandTotal')::numeric, 0)), 0)
  from public.jilco_realtime_data note
  where note.collection = 'jilco_tax_notes'
    and note.company_id = p_company_id
    and note.data->>'status' = 'issued'
    and note.data->>'originalInvoiceNumber' = p_invoice_number;
$$;
revoke all on function public.invoice_tax_notes_total(uuid, text) from public, anon;
grant execute on function public.invoice_tax_notes_total(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4: line discounts count in the database total. 9/11: paid_amount already
-- includes opening_paid_amount; status is derived against the total after
-- issued tax notes.
-- ---------------------------------------------------------------------------
create or replace function public.enforce_invoice_integrity()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  quantity numeric;
  price numeric;
  gross numeric;
  line_discount numeric;
  line_total numeric;
  subtotal numeric := 0;
  net numeric;
  receipt_total numeric;
  adjusted_total numeric;
  normalized_items jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(new.items) is distinct from 'array' or jsonb_array_length(new.items) = 0 then
    raise exception 'Invoice must contain at least one item' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(new.items) loop
    quantity := (item->>'quantity')::numeric;
    price := (item->>'unitPrice')::numeric;
    line_discount := coalesce((item->>'discount')::numeric, 0);
    if quantity is null or price is null or quantity <= 0 or price < 0
       or quantity::text in ('NaN', 'Infinity', '-Infinity')
       or price::text in ('NaN', 'Infinity', '-Infinity')
       or line_discount::text in ('NaN', 'Infinity', '-Infinity')
       or line_discount < 0 then
      raise exception 'Invoice quantities, prices and line discounts must be finite and non-negative, with positive quantities'
        using errcode = '22023';
    end if;
    gross := round(quantity * price, 2);
    line_discount := round(least(gross, line_discount), 2);
    line_total := round(gross - line_discount, 2);
    subtotal := subtotal + line_total;
    normalized_items := normalized_items || jsonb_build_array(item || jsonb_build_object(
      'quantity', quantity, 'unitPrice', price, 'discount', line_discount, 'total', line_total
    ));
  end loop;
  if new.discount_amount::text in ('NaN', 'Infinity', '-Infinity') then
    raise exception 'Invalid invoice discount' using errcode = '22023';
  end if;
  new.items := normalized_items;
  new.discount_amount := round(least(subtotal, greatest(0, coalesce(new.discount_amount, 0))), 2);
  net := greatest(0, subtotal - new.discount_amount);
  if tg_op = 'INSERT' and net <= 0 then
    raise exception 'Invoice total must be greater than zero' using errcode = '22023';
  end if;
  new.total := case when new.is_tax_inclusive is false then net + round(net * 0.15, 2) else net end;

  select coalesce(sum(round(receipt.amount, 2)), 0) into receipt_total
  from public.receipts as receipt
  where receipt.company_id = new.company_id and receipt.invoice_number = new.number;
  if tg_op = 'INSERT' then
    new.opening_paid_amount := greatest(0, round(coalesce(new.paid_amount, 0), 2) - receipt_total);
  end if;
  new.paid_amount := new.opening_paid_amount + receipt_total;
  adjusted_total := round(new.total, 2)
    + public.invoice_tax_notes_total(new.company_id, new.number);
  if tg_op = 'INSERT'
     and new.paid_amount > greatest(round(new.total, 2), adjusted_total) + 0.01 then
    raise exception 'Invoice total cannot be less than recorded payments' using errcode = '22023';
  end if;
  new.status := case when adjusted_total - new.paid_amount <= 0.005 then 'paid'
                     when new.paid_amount > 0 then 'partial' else 'pending' end;

  new.customer_legacy_id := nullif(btrim(new.customer_legacy_id), '');
  if new.customer_legacy_id is not null then
    select customer.id into new.customer_id
    from public.customers as customer
    where customer.company_id = new.company_id
      and coalesce(customer.legacy_id, customer.id::text) = new.customer_legacy_id;
    if not found then
      raise exception 'Invoice customer does not belong to this company' using errcode = '22023';
    end if;
  else
    new.customer_id := null;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_invoice_integrity() from public, anon, authenticated;
drop trigger if exists invoices_enforce_integrity on public.invoices;
create trigger invoices_enforce_integrity
  before insert or update of items, total, discount_amount, is_tax_inclusive, customer_legacy_id
  on public.invoices for each row execute function public.enforce_invoice_integrity();

-- 17: voiding is refused server-side when an issued tax note exists, even
-- from a stale session. Status follows the adjusted total (11).
create or replace function public.guard_issued_invoice()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  receipts numeric;
  adjusted_total numeric;
begin
  if tg_op = 'DELETE' then
    raise exception 'Issued invoices must be cancelled rather than deleted' using errcode = '22023';
  end if;

  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - array['paid_amount','status','voided_at','void_reason','updated_at'])
         is distinct from (to_jsonb(old) - array['paid_amount','status','voided_at','void_reason','updated_at']) then
      raise exception 'Issued invoice details cannot be changed' using errcode = '22023';
    end if;
    if old.voided_at is not null and row(new.voided_at, new.void_reason) is distinct from row(old.voided_at, old.void_reason) then
      raise exception 'Invoice cancellation is immutable' using errcode = '22023';
    end if;
  end if;

  select coalesce(sum(round(amount, 2)), 0) into receipts from public.receipts
  where company_id = new.company_id and invoice_number = new.number;
  new.paid_amount := new.opening_paid_amount + receipts;
  if new.voided_at is not null then
    if exists (
      select 1 from public.jilco_realtime_data note
      where note.collection = 'jilco_tax_notes'
        and note.company_id = new.company_id
        and note.data->>'status' = 'issued'
        and note.data->>'originalInvoiceNumber' = new.number
    ) then
      raise exception 'An invoice with issued tax notes cannot be cancelled' using errcode = '22023';
    end if;
    if new.paid_amount <> 0 or exists (
      select 1 from public.receipts where company_id = new.company_id and invoice_number = new.number
    ) then
      raise exception 'Reverse linked payments before cancelling an invoice' using errcode = '22023';
    end if;
    new.void_reason := nullif(btrim(new.void_reason), '');
    if new.void_reason is null then
      raise exception 'Invoice cancellation requires a reason' using errcode = '22023';
    end if;
    if tg_op = 'INSERT' then
      raise exception 'A new invoice cannot be cancelled' using errcode = '22023';
    elsif old.voided_at is null then
      new.voided_at := statement_timestamp();
    end if;
    new.status := 'cancelled';
  else
    new.void_reason := null;
    adjusted_total := round(new.total, 2)
      + public.invoice_tax_notes_total(new.company_id, new.number);
    new.status := case when adjusted_total - new.paid_amount <= 0.005 then 'paid'
                       when new.paid_amount > 0 then 'partial' else 'pending' end;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_issued_invoice() from public, anon, authenticated;
drop trigger if exists zz_guard_issued_invoice on public.invoices;
create trigger zz_guard_issued_invoice before insert or update or delete on public.invoices
for each row execute function public.guard_issued_invoice();

-- 11: the receipt cap is the invoice total after issued credit/debit notes,
-- so a debit note can be collected and a credit note lowers the cap.
create or replace function public.enforce_receipt_invoice_balance()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  linked public.invoices%rowtype;
  prior numeric;
  previous_number text;
  adjusted_total numeric;
begin
  if tg_op <> 'INSERT' then previous_number := old.invoice_number; end if;
  if tg_op = 'DELETE' then
    perform id from public.invoices
    where company_id = old.company_id and number = previous_number
    order by number, id for update;
    return old;
  end if;
  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'Receipt company cannot change';
  end if;
  perform id from public.invoices
  where company_id = new.company_id and number in (previous_number, new.invoice_number)
  order by number, id for update;
  if new.amount is null or new.amount::text in ('NaN', 'Infinity', '-Infinity')
     or round(new.amount, 2) <= 0 then
    raise exception 'Receipt amount must be positive in halalas' using errcode = '22023';
  end if;
  new.amount := round(new.amount, 2);
  if new.invoice_number is null then return new; end if;

  select * into strict linked from public.invoices
  where company_id = new.company_id and number = new.invoice_number for update;
  if linked.voided_at is not null then
    raise exception 'Cancelled invoices cannot receive payments' using errcode = '22023';
  end if;
  if nullif(btrim(new.customer_legacy_id), '') is not null
     and new.customer_legacy_id is distinct from linked.customer_legacy_id then
    raise exception 'Receipt customer must match the invoice customer' using errcode = '22023';
  end if;
  new.customer_legacy_id := linked.customer_legacy_id;

  select coalesce(sum(round(amount, 2)), 0) into prior from public.receipts
  where company_id = new.company_id and invoice_number = new.invoice_number
    and legacy_id is distinct from new.legacy_id;
  adjusted_total := round(linked.total, 2)
    + public.invoice_tax_notes_total(new.company_id, new.invoice_number);
  if linked.opening_paid_amount + prior + new.amount > adjusted_total + 0.005 then
    raise exception 'Receipt amount exceeds the remaining invoice balance after tax notes'
      using errcode = '22023';
  end if;
  return new;
exception
  when no_data_found or too_many_rows then
    raise exception 'Linked invoice was not found uniquely in the current company' using errcode = '22023';
end;
$$;
drop trigger if exists receipts_enforce_invoice_balance on public.receipts;
create trigger receipts_enforce_invoice_balance
before insert or update or delete on public.receipts
for each row execute function public.enforce_receipt_invoice_balance();

-- ---------------------------------------------------------------------------
-- 5/10/31/32: issuing an invoice writes the quote/project links and the
-- document fields in the same insert (no follow-up update for the issued
-- guard to reject), one invoice per quote, accepted quotes only, registered
-- customer, VAT number for standard invoices, positive total.
-- ---------------------------------------------------------------------------
create or replace function public.save_invoice_record(p_invoice jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_company_id uuid;
  v_legacy_id text;
  v_number text;
  v_invoice_id uuid;
  v_existing public.invoices%rowtype;
  v_paid numeric;
  v_total numeric;
  v_status text;
  v_legacy_data jsonb;
  v_legacy_paid text;
  v_legacy_status text;
  v_quote_legacy_id text := nullif(btrim(coalesce(p_invoice->>'quote_legacy_id', '')), '');
  v_project_legacy_id text := nullif(btrim(coalesce(p_invoice->>'project_legacy_id', '')), '');
  v_invoice_type text := coalesce(nullif(btrim(coalesce(p_invoice->>'invoice_type', '')), ''), 'standard');
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select user_row.company_id into v_company_id
  from public.app_users as user_row where user_row.id = v_user_id;
  if v_company_id is null then
    raise exception 'Authenticated user has no company' using errcode = '42501';
  end if;

  v_number := nullif(btrim(p_invoice->>'number'), '');
  v_legacy_id := nullif(btrim(p_invoice->>'legacy_id'), '');
  if v_number is null or v_legacy_id is null then
    raise exception 'Invoice number and legacy id are required' using errcode = '22023';
  end if;
  if v_invoice_type not in ('standard', 'simplified') then
    raise exception 'Invalid invoice type' using errcode = '22023';
  end if;
  v_total := greatest(0, coalesce((p_invoice->>'total')::numeric, 0));

  select invoice.* into v_existing
  from public.invoices as invoice
  where invoice.company_id = v_company_id and invoice.legacy_id = v_legacy_id
  for update;
  v_invoice_id := v_existing.id;

  if v_invoice_id is null then
    if v_total <= 0 then
      raise exception 'Invoice total must be greater than zero' using errcode = '22023';
    end if;
    if nullif(btrim(coalesce(p_invoice->>'customer_legacy_id', '')), '') is null then
      raise exception 'Invoice requires a registered customer' using errcode = '22023';
    end if;
    if v_invoice_type = 'standard'
       and nullif(btrim(coalesce(p_invoice->>'customer_vat_number', '')), '') is null then
      raise exception 'Standard tax invoice requires the customer VAT number' using errcode = '22023';
    end if;
    if v_quote_legacy_id is not null then
      if exists (
        select 1 from public.invoices other
        where other.company_id = v_company_id
          and other.quote_legacy_id = v_quote_legacy_id
      ) then
        raise exception 'Quote already converted to an invoice' using errcode = '23505';
      end if;
      if not exists (
        select 1 from public.quotes q
        where q.company_id = v_company_id
          and q.legacy_id = v_quote_legacy_id
          and coalesce(q.status, 'draft') = 'accepted'
          and (q.expiry_date is null
            or q.expiry_date >= (now() at time zone 'Asia/Riyadh')::date)
      ) then
        raise exception 'Only an accepted, unexpired quote can be invoiced' using errcode = '22023';
      end if;
    end if;

    select legacy.data into v_legacy_data
    from public.jilco_realtime_data as legacy
    where legacy.collection = 'jilco_invoices_archive'
      and legacy.company_id = v_company_id
      and legacy.record_id in (v_legacy_id, v_number)
    order by (legacy.record_id = v_legacy_id) desc
    limit 1;

    v_paid := 0;
    v_legacy_paid := v_legacy_data->>'paidAmount';
    if coalesce(v_legacy_paid, '') ~ '^[0-9]+(\.[0-9]+)?$' then
      v_paid := v_legacy_paid::numeric;
    else
      v_legacy_paid := v_legacy_data->'data'->>'paidAmount';
      if coalesce(v_legacy_paid, '') ~ '^[0-9]+(\.[0-9]+)?$' then
        v_paid := v_legacy_paid::numeric;
      else
        v_legacy_status := lower(coalesce(
          nullif(v_legacy_data->>'status', ''),
          nullif(v_legacy_data->'data'->>'status', ''), ''));
        if v_legacy_status = 'paid' then
          v_paid := v_total;
        end if;
      end if;
    end if;
  else
    v_paid := coalesce(v_existing.paid_amount, 0);
  end if;

  v_status := case when v_paid >= v_total - 0.01 then 'paid'
                   when v_paid > 0 then 'partial' else 'pending' end;

  if v_invoice_id is null then
    insert into public.invoices (
      company_id, legacy_id, number, date, due_date, customer_name,
      customer_vat_number, customer_legacy_id, items, total, paid_amount, status,
      discount_amount, is_tax_inclusive,
      quote_legacy_id, quote_ref, project_legacy_id, project_name,
      invoice_type, supply_date, po_ref, notes, customer_address, customer_phone,
      issued_at, qr_text
    ) values (
      v_company_id, v_legacy_id, v_number,
      nullif(p_invoice->>'date', '')::date,
      nullif(p_invoice->>'due_date', '')::date,
      coalesce(p_invoice->>'customer_name', ''),
      nullif(p_invoice->>'customer_vat_number', ''),
      nullif(p_invoice->>'customer_legacy_id', ''),
      case when jsonb_typeof(p_invoice->'items') = 'array' then p_invoice->'items' else '[]'::jsonb end,
      v_total, v_paid, v_status,
      greatest(0, coalesce((p_invoice->>'discount_amount')::numeric, 0)),
      coalesce((p_invoice->>'is_tax_inclusive')::boolean, false),
      v_quote_legacy_id,
      nullif(btrim(coalesce(p_invoice->>'quote_ref', '')), ''),
      v_project_legacy_id,
      case when v_project_legacy_id is null then null
           else nullif(btrim(coalesce(p_invoice->>'project_name', '')), '') end,
      v_invoice_type,
      nullif(p_invoice->>'supply_date', '')::date,
      nullif(btrim(coalesce(p_invoice->>'po_ref', '')), ''),
      nullif(p_invoice->>'notes', ''),
      nullif(btrim(coalesce(p_invoice->>'customer_address', '')), ''),
      nullif(btrim(coalesce(p_invoice->>'customer_phone', '')), ''),
      nullif(p_invoice->>'issued_at', '')::timestamptz,
      nullif(p_invoice->>'qr_text', '')
    ) returning id into v_invoice_id;
  else
    -- Re-saving an issued invoice is only an idempotent replay: every field
    -- is written back with its stored value when the payload omits it, and
    -- guard_issued_invoice still rejects any real change.
    update public.invoices as invoice
    set number = v_number,
        date = nullif(p_invoice->>'date', '')::date,
        due_date = nullif(p_invoice->>'due_date', '')::date,
        customer_name = coalesce(p_invoice->>'customer_name', ''),
        customer_vat_number = nullif(p_invoice->>'customer_vat_number', ''),
        customer_legacy_id = nullif(p_invoice->>'customer_legacy_id', ''),
        items = case when jsonb_typeof(p_invoice->'items') = 'array' then p_invoice->'items' else '[]'::jsonb end,
        total = v_total,
        status = v_status,
        discount_amount = greatest(0, coalesce((p_invoice->>'discount_amount')::numeric, 0)),
        is_tax_inclusive = coalesce((p_invoice->>'is_tax_inclusive')::boolean, invoice.is_tax_inclusive),
        quote_legacy_id = case when p_invoice ? 'quote_legacy_id'
          then v_quote_legacy_id else invoice.quote_legacy_id end,
        quote_ref = case when p_invoice ? 'quote_ref'
          then nullif(btrim(coalesce(p_invoice->>'quote_ref', '')), '') else invoice.quote_ref end,
        project_legacy_id = case when p_invoice ? 'project_legacy_id'
          then v_project_legacy_id else invoice.project_legacy_id end,
        project_name = case when p_invoice ? 'project_name'
          then nullif(btrim(coalesce(p_invoice->>'project_name', '')), '') else invoice.project_name end,
        invoice_type = case when p_invoice ? 'invoice_type'
          then v_invoice_type else invoice.invoice_type end,
        supply_date = case when p_invoice ? 'supply_date'
          then nullif(p_invoice->>'supply_date', '')::date else invoice.supply_date end,
        po_ref = case when p_invoice ? 'po_ref'
          then nullif(btrim(coalesce(p_invoice->>'po_ref', '')), '') else invoice.po_ref end,
        notes = case when p_invoice ? 'notes'
          then nullif(p_invoice->>'notes', '') else invoice.notes end,
        customer_address = case when p_invoice ? 'customer_address'
          then nullif(btrim(coalesce(p_invoice->>'customer_address', '')), '') else invoice.customer_address end,
        customer_phone = case when p_invoice ? 'customer_phone'
          then nullif(btrim(coalesce(p_invoice->>'customer_phone', '')), '') else invoice.customer_phone end,
        issued_at = case when p_invoice ? 'issued_at'
          then nullif(p_invoice->>'issued_at', '')::timestamptz else invoice.issued_at end,
        qr_text = case when p_invoice ? 'qr_text'
          then nullif(p_invoice->>'qr_text', '') else invoice.qr_text end
    where invoice.id = v_invoice_id and invoice.company_id = v_company_id;
    if not found then
      raise exception 'Invoice could not be updated in the current company' using errcode = 'P0002';
    end if;
  end if;

  return (select jsonb_build_object(
    'id', invoice.legacy_id, 'number', invoice.number,
    'paidAmount', invoice.paid_amount, 'status', invoice.status,
    'items', invoice.items, 'discountAmount', invoice.discount_amount,
    'grandTotal', invoice.total, 'customerId', invoice.customer_legacy_id,
    'quoteId', invoice.quote_legacy_id, 'quoteRef', invoice.quote_ref,
    'projectId', invoice.project_legacy_id, 'projectName', invoice.project_name,
    'type', invoice.invoice_type, 'supplyDate', invoice.supply_date,
    'poRef', invoice.po_ref, 'notes', invoice.notes,
    'customerAddress', invoice.customer_address, 'customerPhone', invoice.customer_phone,
    'issuedAt', invoice.issued_at, 'qrText', invoice.qr_text
  ) from public.invoices as invoice
  where invoice.id = v_invoice_id and invoice.company_id = v_company_id);
end;
$$;
revoke all on function public.save_invoice_record(jsonb) from public, anon;
grant execute on function public.save_invoice_record(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 27: quote lifecycle transitions cannot be bypassed from a stale session,
-- and a sent quote's date/warranties/specs are locked too.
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
  if tg_op = 'UPDATE' then
    if not (
      (old_status = 'draft' and new_status in ('draft', 'sent'))
      or (old_status = 'sent' and new_status in ('sent', 'accepted', 'rejected'))
      or (old_status in ('accepted', 'rejected') and new_status = old_status)
    ) then
      raise exception 'Invalid quote status transition % -> %', old_status, new_status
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
before update or delete on public.quotes
for each row execute function public.guard_quote_lifecycle();

-- Same lock for items/specs inside the atomic save: a locked quote whose
-- items or specs differ is rejected before anything is rewritten, and an
-- unchanged locked quote (status transition / conversion link) does not
-- delete and reinsert its items or specs.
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

-- ---------------------------------------------------------------------------
-- 27/28: contract transitions cannot be bypassed from a stale session, and
-- approved/active contracts change customer/quote/date only through an open
-- amendment (whose snapshot now carries those fields in the UI).
-- ---------------------------------------------------------------------------
create or replace function public.guard_contract_lifecycle()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  had_open_amendment boolean;
  old_status text := coalesce(old.status, 'approved');
  new_status text := coalesce(new.status, 'approved');
begin
  if tg_op = 'DELETE' then
    if old_status <> 'draft' then
      raise exception 'Only draft contracts can be deleted; cancel the contract instead'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if not (
      (old_status = 'draft' and new_status in ('draft', 'approved', 'cancelled'))
      or (old_status = 'approved' and new_status in ('approved', 'active', 'cancelled'))
      or (old_status = 'active' and new_status in ('active', 'ended', 'cancelled'))
      or (old_status in ('ended', 'cancelled') and new_status = old_status)
    ) then
      raise exception 'Invalid contract status transition % -> %', old_status, new_status
        using errcode = '42501';
    end if;
    if old_status <> 'draft' and new.number is distinct from old.number then
      raise exception 'Approved contract number cannot change' using errcode = '42501';
    end if;

    select exists (
      select 1 from jsonb_array_elements(coalesce(old.amendments, '[]'::jsonb)) amendment
      where amendment->>'status' = 'draft'
    ) into had_open_amendment;

    if old_status in ('approved', 'active')
       and not had_open_amendment
       and (new.total_value is distinct from old.total_value
         or new.value_before_tax is distinct from old.value_before_tax
         or new.tax_amount is distinct from old.tax_amount
         or new.second_party_name is distinct from old.second_party_name
         or (old.customer_legacy_id is not null
             and new.customer_legacy_id is distinct from old.customer_legacy_id)
         or (old.second_party_id is not null
             and new.second_party_id is distinct from old.second_party_id)
         or (old.quote_legacy_id is not null
             and new.quote_legacy_id is distinct from old.quote_legacy_id)
         or (old.quote_number is not null
             and new.quote_number is distinct from old.quote_number)
         or (old.date is not null and new.date is distinct from old.date)
         or (old.contract_type is not null
             and new.contract_type is distinct from old.contract_type)
         or nullif(btrim(coalesce(new.second_party_representative, '')), '')
              is distinct from nullif(btrim(coalesce(old.second_party_representative, '')), '')
         or nullif(btrim(coalesce(new.second_party_national_id, '')), '')
              is distinct from nullif(btrim(coalesce(old.second_party_national_id, '')), '')
         or new.location is distinct from old.location
         or new.elevator_type is distinct from old.elevator_type
         or new.stops is distinct from old.stops
         or new.elevator_count is distinct from old.elevator_count
         or new.duration_months is distinct from old.duration_months
         or (old.expected_delivery_date is not null
             and new.expected_delivery_date is distinct from old.expected_delivery_date)
         or new.payment_terms is distinct from old.payment_terms
         or new.technical_specs is distinct from old.technical_specs
         or new.first_party_obligations is distinct from old.first_party_obligations
         or new.second_party_obligations is distinct from old.second_party_obligations
         or new.handover_and_warranty is distinct from old.handover_and_warranty
         or new.works_duration is distinct from old.works_duration
         or nullif(btrim(coalesce(new.internal_notes, '')), '')
              is distinct from nullif(btrim(coalesce(old.internal_notes, '')), '')) then
      raise exception 'Approved contracts change only through an amendment'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists z_guard_contract_lifecycle on public.contracts;
create trigger z_guard_contract_lifecycle
before update or delete on public.contracts
for each row execute function public.guard_contract_lifecycle();

-- ---------------------------------------------------------------------------
-- 29: claims cannot exceed the contract remainder, a paid claim must link a
-- real receipt, and the number is unique (index above).
-- ---------------------------------------------------------------------------
create or replace function public.guard_claim_record()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  contract_row public.contracts%rowtype;
  claimed numeric;
  amount numeric;
begin
  if tg_op in ('INSERT', 'UPDATE') and new.collection <> 'jilco_claims_archive' then
    return new;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if new.company_id is null then
    raise exception 'Claim has no company' using errcode = '42501';
  end if;
  amount := coalesce((new.data->>'claimAmount')::numeric, 0);
  if nullif(btrim(coalesce(new.data->>'number', '')), '') is null
     or amount <= 0
     or coalesce(new.data->>'status', 'pending') not in ('pending', 'paid', 'cancelled') then
    raise exception 'Invalid financial claim' using errcode = '23514';
  end if;

  if new.data->>'status' = 'paid' then
    if nullif(btrim(coalesce(new.data->>'receiptNumber', '')), '') is null
       and nullif(btrim(coalesce(new.data->>'receiptId', '')), '') is null then
      raise exception 'A paid claim must link a receipt voucher' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.receipts r
      where r.company_id = new.company_id
        and (r.number = new.data->>'receiptNumber'
          or r.legacy_id = new.data->>'receiptId'
          or r.legacy_id = new.data->>'receiptNumber')
    ) then
      raise exception 'Linked receipt voucher was not found in the company' using errcode = '23503';
    end if;
  end if;

  if coalesce(new.data->>'status', 'pending') <> 'cancelled'
     and (nullif(btrim(coalesce(new.data->>'contractId', '')), '') is not null
       or nullif(btrim(coalesce(new.data->>'contractNumber', '')), '') is not null) then
    select c.* into contract_row from public.contracts c
    where c.company_id = new.company_id
      and (c.legacy_id = new.data->>'contractId'
        or c.number = new.data->>'contractNumber')
    order by (c.legacy_id = new.data->>'contractId') desc
    limit 1;
    if not found then
      raise exception 'Linked contract was not found in the company' using errcode = '23503';
    end if;
    if coalesce(contract_row.status, 'approved') in ('draft', 'cancelled') then
      raise exception 'Claims require an approved or active contract' using errcode = '23514';
    end if;
    select coalesce(sum(coalesce((other.data->>'claimAmount')::numeric, 0)), 0)
      into claimed
    from public.jilco_realtime_data other
    where other.collection = 'jilco_claims_archive'
      and other.company_id = new.company_id
      and other.record_id <> new.record_id
      and coalesce(other.data->>'status', 'pending') <> 'cancelled'
      and (other.data->>'contractId' = contract_row.legacy_id
        or other.data->>'contractNumber' = contract_row.number);
    if claimed + amount > coalesce(contract_row.total_value, 0) + 0.01 then
      raise exception 'Claim exceeds the remaining contract value' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_claim_record() from public, anon, authenticated;
drop trigger if exists z_guard_claim_record on public.jilco_realtime_data;
create trigger z_guard_claim_record
before insert or update on public.jilco_realtime_data
for each row execute function public.guard_claim_record();

-- ---------------------------------------------------------------------------
-- 34: a customer with linked documents (including a project) cannot be
-- deleted server-side, even from a stale session.
-- ---------------------------------------------------------------------------
create or replace function public.guard_customer_delete()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  customer_key text := coalesce(old.legacy_id, old.id::text);
begin
  if exists (select 1 from public.invoices i
             where i.company_id = old.company_id and i.customer_legacy_id = customer_key)
     or exists (select 1 from public.receipts r
             where r.company_id = old.company_id and r.customer_legacy_id = customer_key)
     or exists (select 1 from public.quotes q
             where q.company_id = old.company_id and q.customer_legacy_id = customer_key)
     or exists (select 1 from public.contracts c
             where c.company_id = old.company_id and c.customer_legacy_id = customer_key)
     or exists (select 1 from public.jilco_realtime_data d
             where d.company_id = old.company_id
               and d.collection in ('jilco_projects', 'jilco_claims_archive', 'jilco_tax_notes')
               and d.data->>'customerId' = customer_key) then
    raise exception 'Customer has linked documents and cannot be deleted' using errcode = '23503';
  end if;
  return old;
end;
$$;
revoke all on function public.guard_customer_delete() from public, anon, authenticated;
drop trigger if exists z_guard_customer_delete on public.customers;
create trigger z_guard_customer_delete
before delete on public.customers
for each row execute function public.guard_customer_delete();

commit;
notify pgrst, 'reload schema';
