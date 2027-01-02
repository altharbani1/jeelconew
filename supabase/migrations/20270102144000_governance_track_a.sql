-- JEELCO Finance governance track A (architecture/BPM/DDD/business rules,
-- audit 2027-01-02, findings A-01..A-24 server-side subset).
-- NOT applied by this change set: review and apply through the normal
-- Supabase migration flow together with the matching frontend.
-- Additive/idempotent where possible; replaces guard/RPC bodies with
-- allocation-, state-machine- and period-aware versions. No rows deleted.
begin;

-- A-14/A-15: receipt allocations + cheque lifecycle columns.
alter table public.receipts
  add column if not exists allocations jsonb not null default '[]'::jsonb,
  add column if not exists cheque_status text,
  add column if not exists cheque_due_date date,
  add column if not exists cheque_cleared_date date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'receipts_cheque_status_check') then
    alter table public.receipts add constraint receipts_cheque_status_check
      check (cheque_status is null or cheque_status in ('received','collected','returned'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'receipts_allocations_array_check') then
    alter table public.receipts add constraint receipts_allocations_array_check
      check (jsonb_typeof(allocations) = 'array');
  end if;
end $$;

-- A-03/A-15: subcontract liquidity link + cheque state.
alter table public.subcontract_vouchers
  add column if not exists bank_account_id text,
  add column if not exists cheque_status text,
  add column if not exists cheque_due_date date,
  add column if not exists cheque_cleared_date date;
alter table public.subcontract_payments
  add column if not exists bank_account_id text,
  add column if not exists cheque_status text,
  add column if not exists cheque_due_date date,
  add column if not exists cheque_cleared_date date;
alter table public.subcontract_certificates
  add column if not exists bank_account_id text,
  add column if not exists cheque_status text,
  add column if not exists cheque_due_date date,
  add column if not exists cheque_cleared_date date;

-- A-14: governing receipt total for an invoice. Allocations govern when
-- present; otherwise the direct invoice link (legacy) governs.
create or replace function public.invoice_receipts_total(
  p_company_id uuid, p_invoice_number text, p_exclude_legacy_id text default null)
returns numeric
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(case
    when r.allocations is not null and jsonb_typeof(r.allocations) = 'array'
         and jsonb_array_length(r.allocations) > 0
    then coalesce((select sum(round((a->>'amount')::numeric, 2))
                   from jsonb_array_elements(r.allocations) a
                   where a->>'invoiceNumber' = p_invoice_number), 0)
    when r.invoice_number = p_invoice_number then round(r.amount, 2)
    else 0 end), 0)
  from public.receipts r
  where r.company_id = p_company_id
    and (p_exclude_legacy_id is null or r.legacy_id is distinct from p_exclude_legacy_id);
$$;
revoke all on function public.invoice_receipts_total(uuid, text, text) from public, anon;
grant execute on function public.invoice_receipts_total(uuid, text, text) to authenticated;

-- Recalculate every invoice touched by a receipt's allocations.
create or replace function public.recalc_allocation_invoices()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_company uuid := case when tg_op = 'DELETE' then old.company_id else new.company_id end;
  v_numbers text[];
begin
  select array_agg(distinct n) into v_numbers from (
    select case when tg_op <> 'INSERT' then old.invoice_number end as n
    union select case when tg_op <> 'DELETE' then new.invoice_number end
    union select a->>'invoiceNumber' from jsonb_array_elements(
      case when tg_op <> 'INSERT' then coalesce(old.allocations, '[]'::jsonb)
           else '[]'::jsonb end) a
    union select a->>'invoiceNumber' from jsonb_array_elements(
      case when tg_op <> 'DELETE' then coalesce(new.allocations, '[]'::jsonb)
           else '[]'::jsonb end) a
  ) x where nullif(btrim(coalesce(n, '')), '') is not null;
  if v_numbers is not null then
    update public.invoices set paid_amount = paid_amount
    where company_id = v_company and number = any (v_numbers);
  end if;
  return null;
end;
$$;
revoke all on function public.recalc_allocation_invoices() from public, anon, authenticated;
drop trigger if exists zz_recalc_allocation_invoices on public.receipts;
create trigger zz_recalc_allocation_invoices
after insert or update or delete on public.receipts
for each row execute function public.recalc_allocation_invoices();


-- A-14 allocation-aware invoice integrity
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

  receipt_total := public.invoice_receipts_total(new.company_id, new.number);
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
create trigger invoices_enforce_integrity before insert or update of items, total, discount_amount, is_tax_inclusive, customer_legacy_id on public.invoices for each row execute function public.enforce_invoice_integrity();

-- A-14 allocation-aware issued invoice guard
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

  receipts := public.invoice_receipts_total(new.company_id, new.number);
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
create trigger zz_guard_issued_invoice before insert or update or delete on public.invoices for each row execute function public.guard_issued_invoice();

-- A-14 receipt allocation balance guard
create or replace function public.enforce_receipt_invoice_balance()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  linked public.invoices%rowtype;
  prior numeric;
  previous_number text;
  adjusted_total numeric;
  alloc jsonb;
  alloc_total numeric := 0;
  alloc_number text;
  alloc_amount numeric;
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
  -- A-14: allocations (when present) govern; each allocated invoice is
  -- capped at its adjusted total, and allocations cannot exceed the
  -- receipt (the remainder stays an unallocated customer credit).
  if new.allocations is not null and jsonb_typeof(new.allocations) = 'array'
     and jsonb_array_length(new.allocations) > 0 then
    for alloc in select value from jsonb_array_elements(new.allocations) loop
      alloc_number := nullif(btrim(coalesce(alloc->>'invoiceNumber', '')), '');
      alloc_amount := round(coalesce((alloc->>'amount')::numeric, 0), 2);
      if alloc_number is null or alloc_amount <= 0 then
        raise exception 'Invalid receipt allocation' using errcode = '22023';
      end if;
      alloc_total := alloc_total + alloc_amount;
      select * into linked from public.invoices
      where company_id = new.company_id and number = alloc_number for update;
      if not found then
        raise exception 'Allocated invoice was not found in the current company' using errcode = '22023';
      end if;
      if linked.voided_at is not null then
        raise exception 'Cancelled invoices cannot receive payments' using errcode = '22023';
      end if;
      prior := public.invoice_receipts_total(new.company_id, alloc_number, new.legacy_id);
      adjusted_total := round(linked.total, 2)
        + public.invoice_tax_notes_total(new.company_id, alloc_number);
      if linked.opening_paid_amount + prior + alloc_amount > adjusted_total + 0.005 then
        raise exception 'Receipt allocation exceeds the remaining invoice balance after tax notes'
          using errcode = '22023';
      end if;
    end loop;
    if alloc_total > new.amount + 0.005 then
      raise exception 'Receipt allocations exceed the receipt amount' using errcode = '22023';
    end if;
    return new;
  end if;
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
  prior := public.invoice_receipts_total(new.company_id, new.invoice_number, new.legacy_id);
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
create trigger receipts_enforce_invoice_balance before insert or update or delete on public.receipts for each row execute function public.enforce_receipt_invoice_balance();

-- A-14/A-15 receipt save with allocations + cheque
create or replace function public.save_receipt_with_invoice_recalculation(p_receipt jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_company_id uuid;
  v_receipt_legacy_id text;
  v_old_invoice_number text;
  v_new_invoice_number text;
  v_invoice record;

  v_updates jsonb := '[]'::jsonb;
  v_invoice_match_count integer;
  v_old_allocations jsonb := '[]'::jsonb;
  v_numbers text[];
begin
  select au.company_id
    into v_company_id
  from public.app_users as au
  where au.id = (select auth.uid());

  if v_company_id is null then
    raise exception 'Authenticated user has no company' using errcode = '42501';
  end if;

  v_receipt_legacy_id := nullif(btrim(p_receipt->>'legacy_id'), '');
  v_new_invoice_number := nullif(btrim(p_receipt->>'invoice_number'), '');
  if v_receipt_legacy_id is null then
    raise exception 'Receipt legacy id is required' using errcode = '22023';
  end if;
  if coalesce((p_receipt->>'amount')::numeric, 0) <= 0 then
    raise exception 'Receipt amount must be positive' using errcode = '22023';
  end if;

  select receipt.invoice_number, coalesce(receipt.allocations, '[]'::jsonb)
    into v_old_invoice_number, v_old_allocations
  from public.receipts as receipt
  where receipt.legacy_id = v_receipt_legacy_id
    and receipt.company_id = v_company_id
  for update;

  if v_new_invoice_number is not null then
    select count(*) into v_invoice_match_count
    from public.invoices as invoice
    where invoice.company_id = v_company_id
      and invoice.number = v_new_invoice_number;
    if v_invoice_match_count <> 1 then
      raise exception 'Linked invoice was not found uniquely in the current company' using errcode = '22023';
    end if;
  end if;

  -- Lock affected invoices in a stable order before changing the receipt.
  perform invoice.id
  from public.invoices as invoice
  where invoice.company_id = v_company_id
    and invoice.number in (v_old_invoice_number, v_new_invoice_number)
  order by invoice.number, invoice.id
  for update;

  if v_new_invoice_number is not null and not exists (
    select 1 from public.invoices as invoice
    where invoice.company_id = v_company_id
      and invoice.number = v_new_invoice_number
  ) then
    raise exception 'Linked invoice no longer exists in the current company' using errcode = '22023';
  end if;

  insert into public.receipts (
    company_id, legacy_id, number, date, received_from, amount, amount_in_words,
    payment_method, bank_name, check_number, for_reason, attachments,
    invoice_number, customer_legacy_id, allocations, cheque_status,
    cheque_due_date, cheque_cleared_date
  ) values (
    v_company_id,
    v_receipt_legacy_id,
    coalesce(nullif(p_receipt->>'number', ''), v_receipt_legacy_id),
    nullif(p_receipt->>'date', '')::date,
    coalesce(p_receipt->>'received_from', ''),
    (p_receipt->>'amount')::numeric,
    coalesce(p_receipt->>'amount_in_words', ''),
    coalesce(nullif(p_receipt->>'payment_method', ''), 'transfer'),
    p_receipt->>'bank_name',
    p_receipt->>'check_number',
    coalesce(p_receipt->>'for_reason', ''),
    coalesce(p_receipt->'attachments', '[]'::jsonb),
    v_new_invoice_number,
    nullif(btrim(p_receipt->>'customer_legacy_id'), ''),
    case when jsonb_typeof(p_receipt->'allocations') = 'array'
      then p_receipt->'allocations' else '[]'::jsonb end,
    nullif(p_receipt->>'cheque_status', ''),
    nullif(p_receipt->>'cheque_due_date', '')::date,
    nullif(p_receipt->>'cheque_cleared_date', '')::date
  )
  on conflict (legacy_id) do update set
    number = excluded.number,
    date = excluded.date,
    received_from = excluded.received_from,
    amount = excluded.amount,
    amount_in_words = excluded.amount_in_words,
    payment_method = excluded.payment_method,
    bank_name = excluded.bank_name,
    check_number = excluded.check_number,
    for_reason = excluded.for_reason,
    attachments = excluded.attachments,
    invoice_number = excluded.invoice_number,
    customer_legacy_id = excluded.customer_legacy_id,
    allocations = excluded.allocations,
    cheque_status = excluded.cheque_status,
    cheque_due_date = excluded.cheque_due_date,
    cheque_cleared_date = excluded.cheque_cleared_date;

  select array_agg(distinct n) into v_numbers from (
    select v_old_invoice_number as n union select v_new_invoice_number
    union select a->>'invoiceNumber' from jsonb_array_elements(v_old_allocations) a
    union select a->>'invoiceNumber' from jsonb_array_elements(
      case when jsonb_typeof(p_receipt->'allocations') = 'array'
        then p_receipt->'allocations' else '[]'::jsonb end) a
  ) x where nullif(btrim(coalesce(n, '')), '') is not null;
  update public.invoices set paid_amount = paid_amount
  where company_id = v_company_id and number = any (coalesce(v_numbers, array[]::text[]));
  for v_invoice in
    select invoice.id, invoice.legacy_id, invoice.number, invoice.paid_amount, invoice.status
    from public.invoices as invoice
    where invoice.company_id = v_company_id
      and invoice.number = any (coalesce(v_numbers, array[]::text[]))
    order by invoice.number, invoice.id
    for update
  loop
    v_updates := v_updates || jsonb_build_array(jsonb_build_object(
      'id', coalesce(v_invoice.legacy_id, v_invoice.number),
      'number', v_invoice.number,
      'paidAmount', v_invoice.paid_amount,
      'status', v_invoice.status
    ));
  end loop;

  return v_updates;
end;
$$;
revoke all on function public.save_receipt_with_invoice_recalculation(jsonb) from public, anon;
grant execute on function public.save_receipt_with_invoice_recalculation(jsonb) to authenticated;

-- A-01 claim state machine guard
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
     or coalesce(new.data->>'status', 'pending') not in ('pending', 'approved', 'rejected', 'paid', 'cancelled') then
    raise exception 'Invalid financial claim' using errcode = '23514';
  end if;

  -- A-01 state machine, mirrored from lib/governance.mjs CLAIM_TRANSITIONS.
  if tg_op = 'UPDATE' and old.collection = 'jilco_claims_archive' then
    if not (
      (coalesce(old.data->>'status','pending') = 'pending'
        and coalesce(new.data->>'status','pending') in ('pending','approved','rejected','paid','cancelled'))
      or (old.data->>'status' = 'approved'
        and coalesce(new.data->>'status','pending') in ('approved','paid','cancelled'))
      or (old.data->>'status' = 'rejected'
        and coalesce(new.data->>'status','pending') in ('rejected','pending','cancelled'))
      or (old.data->>'status' in ('paid','cancelled')
        and coalesce(new.data->>'status','pending') = old.data->>'status')
    ) then
      raise exception 'Invalid financial claim transition % -> %',
        old.data->>'status', new.data->>'status' using errcode = '23514';
    end if;
  end if;
  if coalesce((new.data->>'paidAmount')::numeric, 0) < 0
     or coalesce((new.data->>'paidAmount')::numeric, 0) > amount + 0.005 then
    raise exception 'Claim paid amount exceeds the claim amount' using errcode = '23514';
  end if;
  if nullif(btrim(coalesce(new.data->>'invoiceNumber','')), '') is not null
     and not exists (select 1 from public.invoices i
       where i.company_id = new.company_id and i.number = new.data->>'invoiceNumber') then
    raise exception 'Linked claim invoice was not found in the company' using errcode = '23503';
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

  if coalesce(new.data->>'status', 'pending') not in ('cancelled', 'rejected')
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
      and coalesce(other.data->>'status', 'pending') not in ('cancelled', 'rejected')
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
create trigger z_guard_claim_record before insert or update on public.jilco_realtime_data for each row execute function public.guard_claim_record();

-- A-08 tax note recompute + credit cap guard
create or replace function public.guard_tax_note_record()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  line_net numeric;
  subtotal numeric := 0;
  taxable numeric;
  tax numeric;
  grand numeric;
  inv_total numeric;
  inv_taxable numeric;
  inv_tax numeric;
  other_signed numeric;
  other_subtotal numeric;
  other_tax numeric;
begin
  if tg_op = 'DELETE' and old.collection <> 'jilco_tax_notes' then
    return old;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.collection <> 'jilco_tax_notes' then
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.collection = 'jilco_tax_notes' and old.data->>'status' = 'issued' then
      raise exception 'Issued tax notes cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.collection = 'jilco_tax_notes'
     and old.data->>'status' = 'issued' then
    raise exception 'Issued tax notes cannot be edited' using errcode = '42501';
  end if;

  if new.company_id is null then
    raise exception 'Tax note has no company' using errcode = '42501';
  end if;

  if new.data->>'status' not in ('draft', 'issued')
     or new.data->>'kind' not in ('credit', 'debit')
     or nullif(btrim(coalesce(new.data->>'reason', '')), '') is null
     or nullif(btrim(coalesce(new.data->>'originalInvoiceNumber', '')), '') is null
     or jsonb_typeof(new.data->'items') is distinct from 'array'
     or jsonb_array_length(coalesce(new.data->'items', '[]'::jsonb)) = 0 then
    raise exception 'Invalid tax note' using errcode = '23514';
  end if;

  if new.data->>'status' = 'issued' then
    if nullif(btrim(coalesce(new.data->>'number', '')), '') is null
       or coalesce((new.data->>'grandTotal')::numeric, 0) <= 0
       or nullif(btrim(coalesce(new.data->>'qrText', '')), '') is null then
      raise exception 'Issued tax note is incomplete' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.invoices invoice
      where invoice.company_id = new.company_id
        and invoice.number = new.data->>'originalInvoiceNumber'
        and invoice.status <> 'cancelled'
    ) then
      raise exception 'Original invoice not found in company' using errcode = '23503';
    end if;
  end if;

  -- A-08: recompute amounts from items server-side (mirror
  -- lib/taxNotes.mjs) and cap a credit note at the adjusted invoice.
  for item in select value from jsonb_array_elements(new.data->'items') loop
    if coalesce((item->>'quantity')::numeric, 0) <= 0
       or coalesce((item->>'unitPrice')::numeric, -1) < 0
       or coalesce((item->>'discount')::numeric, 0) < 0 then
      raise exception 'Invalid tax note line' using errcode = '23514';
    end if;
    line_net := round(greatest(0, round((item->>'quantity')::numeric
      * (item->>'unitPrice')::numeric, 2)
      - least(round((item->>'quantity')::numeric * (item->>'unitPrice')::numeric, 2),
              coalesce((item->>'discount')::numeric, 0))), 2);
    subtotal := subtotal + line_net;
  end loop;
  taxable := greatest(0, subtotal
    - least(subtotal, greatest(0, coalesce((new.data->>'discountAmount')::numeric, 0))));
  if coalesce((new.data->>'isTaxInclusive')::boolean, false) then
    tax := round(taxable * 15 / 115, 2); grand := taxable;
    taxable := grand - tax;
  else
    tax := round(taxable * 0.15, 2); grand := taxable + tax;
  end if;
  if grand <= 0 then
    raise exception 'Tax note total must be greater than zero' using errcode = '23514';
  end if;
  new.data := new.data || jsonb_build_object(
    'subtotal', subtotal, 'taxAmount', tax, 'grandTotal', grand);
  if new.data->>'status' = 'issued' and new.data->>'kind' = 'credit' then
    select round(i.total, 2) into inv_total from public.invoices i
    where i.company_id = new.company_id
      and i.number = new.data->>'originalInvoiceNumber';
    if inv_total is null then
      raise exception 'Original invoice not found in company' using errcode = '23503';
    end if;
    inv_tax := round(inv_total * 15 / 115, 2);
    inv_taxable := inv_total - inv_tax;
    select coalesce(sum(case when n.data->>'kind' = 'debit' then 1 else -1 end
             * coalesce((n.data->>'grandTotal')::numeric, 0)), 0),
           coalesce(sum(case when n.data->>'kind' = 'debit' then 1 else -1 end
             * coalesce((n.data->>'subtotal')::numeric, 0)), 0),
           coalesce(sum(case when n.data->>'kind' = 'debit' then 1 else -1 end
             * coalesce((n.data->>'taxAmount')::numeric, 0)), 0)
      into other_signed, other_subtotal, other_tax
    from public.jilco_realtime_data n
    where n.collection = 'jilco_tax_notes' and n.company_id = new.company_id
      and n.record_id <> new.record_id and n.data->>'status' = 'issued'
      and n.data->>'originalInvoiceNumber' = new.data->>'originalInvoiceNumber';
    if grand > inv_total + other_signed + 0.01
       or subtotal > inv_taxable + other_subtotal + 0.01
       or tax > inv_tax + other_tax + 0.01 then
      raise exception 'Credit note exceeds the adjusted invoice total'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists z_guard_tax_note_record on public.jilco_realtime_data;
create trigger z_guard_tax_note_record before insert or update or delete on public.jilco_realtime_data for each row execute function public.guard_tax_note_record();

-- A-13 approval amount match + separation of duties
create or replace function public.guard_manager_dashboard_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  d jsonb := new.data;
  k text;
  v_uid uuid := (select auth.uid());
  v_role text;
  v_limit numeric;
  v_amount numeric;
  v_doc_amount numeric;
  v_created_by text;
begin
  if new.collection not in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings') then
    return new;
  end if;
  if new.company_id is null then
    raise exception 'Manager records require a company' using errcode = '42501';
  end if;
  if jsonb_typeof(d) <> 'object' or nullif(d->>'id', '') is null then
    raise exception 'Manager record must be an object with an id' using errcode = '22023';
  end if;
  if new.record_id <> d->>'id' then
    raise exception 'Manager record id must match its record_id' using errcode = '22023';
  end if;

  -- Service-role writes (no auth.uid) bypass RLS by design; the checks
  -- below bind authenticated callers.
  if v_uid is not null then
    select au.role into v_role
    from public.app_users au
    where au.id = v_uid and au.status = 'active' and au.company_id = new.company_id;
    if v_role is null then
      raise exception 'Active company user required' using errcode = '42501';
    end if;

    if new.collection = 'jilco_approval_settings' and v_role <> 'admin' then
      raise exception 'Approval limits may only be changed by an admin'
        using errcode = '42501';
    end if;
    if new.collection = 'jilco_bank_accounts' and v_role not in ('admin', 'manager') then
      raise exception 'Bank accounts may only be changed by an admin or manager'
        using errcode = '42501';
    end if;
    if new.collection = 'jilco_approvals' then
      if v_role not in ('admin', 'manager', 'accountant') then
        raise exception 'This role may not record approval decisions'
          using errcode = '42501';
      end if;
      if coalesce(d->>'decidedBy', '') <> v_uid::text then
        raise exception 'Approval decidedBy must be the caller' using errcode = '42501';
      end if;
      if coalesce(d->>'decidedByRole', '') <> v_role then
        raise exception 'Approval decidedByRole must match the caller role'
          using errcode = '42501';
      end if;
      v_amount := coalesce((d->>'amount')::numeric, 0);
      -- A-13: amount must match the document, and a non-admin may not
      -- approve their own document above the small self-approval limit.
      select case d->>'documentType'
          when 'purchase_invoice' then (r.data->>'grandTotal')::numeric
          when 'contract' then (r.data->>'totalValue')::numeric
          when 'claim' then (r.data->>'claimAmount')::numeric
          when 'commission' then (r.data->>'commissionAmount')::numeric
          when 'quote_discount' then coalesce((r.data->>'discountAmount')::numeric,
            (r.data->'details'->>'discountAmount')::numeric)
          else null end,
        coalesce(r.data->>'createdBy', r.data->>'requestedById', '')
        into v_doc_amount, v_created_by
      from public.jilco_realtime_data r
      where r.company_id = new.company_id and r.record_id = d->>'documentId'
        and r.collection = case d->>'documentType'
          when 'purchase_invoice' then 'jilco_purchase_invoices'
          when 'contract' then 'jilco_contracts_archive'
          when 'claim' then 'jilco_claims_archive'
          when 'commission' then 'jilco_hr_commissions'
          when 'quote_discount' then 'jilco_quotes_archive'
          else '' end;
      if v_doc_amount is not null and abs(v_amount - round(v_doc_amount, 2)) > 0.01 then
        raise exception 'Approval amount does not match the document amount'
          using errcode = '23514';
      end if;
      if v_role <> 'admin' and v_amount > 1000
         and nullif(coalesce(v_created_by, ''), '') is not null
         and v_created_by = v_uid::text then
        raise exception 'Self-approval above 1000 requires another approver'
          using errcode = '42501';
      end if;
      if v_role <> 'admin' then
        select coalesce((s.data->'limits'->>v_role)::numeric,
                        case v_role when 'manager' then 50000
                                    when 'accountant' then 10000 else 0 end)
          into v_limit
        from public.jilco_realtime_data s
        where s.collection = 'jilco_approval_settings'
          and s.record_id = 'default'
          and s.company_id = new.company_id;
        v_limit := coalesce(v_limit,
                        case v_role when 'manager' then 50000
                                    when 'accountant' then 10000 else 0 end);
        if v_amount > v_limit then
          raise exception 'Approval amount % exceeds the caller limit %', v_amount, v_limit
            using errcode = '42501';
        end if;
      end if;
    end if;
  end if;

  if new.collection = 'jilco_bank_accounts' then
    if nullif(btrim(coalesce(d->>'name', '')), '') is null then
      raise exception 'Bank account name is required' using errcode = '22023';
    end if;
    if coalesce(d->>'type', 'bank') not in ('bank', 'cash') then
      raise exception 'Bank account type must be bank or cash' using errcode = '22023';
    end if;
    if d ? 'openingBalance' and d->'openingBalance' <> 'null'::jsonb
       and jsonb_typeof(d->'openingBalance') <> 'number' then
      raise exception 'Opening balance must be numeric' using errcode = '22023';
    end if;
    if coalesce(d->>'status', 'active') not in ('active', 'archived') then
      raise exception 'Bank account status is invalid' using errcode = '22023';
    end if;
  end if;

  if new.collection = 'jilco_approvals' then
    if tg_op = 'UPDATE' then
      raise exception 'Approval decisions are immutable; record a new decision instead'
        using errcode = '23514';
    end if;
    if coalesce(d->>'status', '') not in ('approved', 'rejected') then
      raise exception 'Approval status must be approved or rejected' using errcode = '22023';
    end if;
    if nullif(d->>'documentType', '') is null or nullif(d->>'documentId', '') is null then
      raise exception 'Approval document reference is required' using errcode = '22023';
    end if;
    if d->>'status' = 'rejected' and nullif(btrim(coalesce(d->>'reason', '')), '') is null then
      raise exception 'Rejection reason is required' using errcode = '22023';
    end if;
    if d ? 'amount' and d->'amount' <> 'null'::jsonb
       and (jsonb_typeof(d->'amount') <> 'number' or (d->>'amount')::numeric < 0) then
      raise exception 'Approval amount must be a non-negative number' using errcode = '22023';
    end if;
    if nullif(d->>'decidedBy', '') is null or nullif(d->>'decidedAt', '') is null then
      raise exception 'Approval decision actor and time are required' using errcode = '22023';
    end if;
  end if;

  if new.collection = 'jilco_approval_settings' then
    if d ? 'limits' and d->'limits' <> 'null'::jsonb then
      if jsonb_typeof(d->'limits') <> 'object' then
        raise exception 'Approval limits must be an object' using errcode = '22023';
      end if;
      for k in select jsonb_object_keys(d->'limits') loop
        if k not in ('manager', 'accountant', 'sales', 'technician')
           or jsonb_typeof(d->'limits'->k) <> 'number'
           or (d->'limits'->>k)::numeric < 0 then
          raise exception 'Invalid approval limit %', k using errcode = '22023';
        end if;
      end loop;
    end if;
  end if;

  return new;
end;
$$;
drop trigger if exists guard_manager_dashboard_fields on public.jilco_realtime_data;
create trigger guard_manager_dashboard_fields before insert or update on public.jilco_realtime_data for each row execute function public.guard_manager_dashboard_fields();

-- A-12 payroll payment from approved state
create or replace function public.record_hr_payroll_payment(
  p_payroll_id text, p_payment_id text, p_amount numeric, p_payment_method text,
  p_bank_account_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_payroll jsonb;
  v_payment jsonb;
  v_paid numeric;
  v_net numeric;
begin
  select company_id into v_company from public.app_users
    where id = auth.uid() and role in ('admin', 'manager');
  if v_company is null then
    raise exception 'Payroll payment requires admin or manager role' using errcode = '42501';
  end if;
  if not coalesce(length(p_payment_id) between 1 and 200 and p_amount > 0
     and p_amount < 'Infinity'::numeric and p_amount = round(p_amount, 2)
     and p_payment_method in ('cash', 'transfer', 'check'), false) then
    raise exception 'Invalid payroll payment' using errcode = '22023';
  end if;
  if nullif(p_bank_account_id, '') is not null and not exists (
    select 1 from public.jilco_realtime_data
     where company_id = v_company and collection = 'jilco_bank_accounts'
       and record_id = p_bank_account_id
       and coalesce(data->>'status', 'active') <> 'archived'
  ) then
    raise exception 'Bank account not found' using errcode = '22023';
  end if;

  select data into v_payroll from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_payrolls' and record_id = p_payroll_id
     and data->>'status' in ('approved', 'partial', 'paid')
   for update;
  if not found then
    raise exception 'Approved payroll not found' using errcode = '22023';
  end if;

  select data into v_payment from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_payments' and record_id = p_payment_id;
  if found then
    if v_payment->>'payrollId' is distinct from p_payroll_id
       or (v_payment->>'amount')::numeric is distinct from p_amount
       or v_payment->>'paymentMethod' is distinct from p_payment_method
       or nullif(v_payment->>'bankAccountId', '') is distinct from nullif(p_bank_account_id, '') then
      raise exception 'Payment identifier already used' using errcode = '23505';
    end if;
    return jsonb_build_object('payroll', v_payroll, 'payment', v_payment);
  end if;

  v_net := (v_payroll->>'netSalary')::numeric;
  v_paid := coalesce((v_payroll->>'paidAmount')::numeric,
    case when v_payroll->>'status' = 'paid' then v_net else 0 end);
  if v_paid is null or v_paid + p_amount > v_net then
    raise exception 'Payment exceeds remaining payroll balance' using errcode = '22023';
  end if;

  v_payment := jsonb_build_object(
    'id', p_payment_id, 'payrollId', p_payroll_id,
    'employeeId', v_payroll->>'employeeId', 'employeeName', v_payroll->>'employeeName',
    'date', current_date, 'amount', p_amount, 'paymentMethod', p_payment_method,
    'status', 'completed', 'description', 'راتب شهر ' || (v_payroll->>'month')
  );
  if nullif(p_bank_account_id, '') is not null then
    v_payment := v_payment || jsonb_build_object('bankAccountId', p_bank_account_id);
  end if;
  insert into public.jilco_realtime_data (company_id, collection, record_id, data, updated_at)
  values (v_company, 'jilco_hr_payments', p_payment_id, v_payment, now());

  v_paid := v_paid + p_amount;
  v_payroll := v_payroll || jsonb_build_object('paidAmount', v_paid,
    'status', case when v_paid = v_net then 'paid' else 'partial' end);
  update public.jilco_realtime_data set data = v_payroll, updated_at = now()
   where company_id = v_company and collection = 'jilco_hr_payrolls' and record_id = p_payroll_id;
  return jsonb_build_object('payroll', v_payroll, 'payment', v_payment);
end
$$;
revoke all on function public.record_hr_payroll_payment(text, text, numeric, text, text) from public, anon;
grant execute on function public.record_hr_payroll_payment(text, text, numeric, text, text) to authenticated;

-- A-03/A-15 subcontract certificate pay with bank link
create or replace function public.pay_subcontract_certificate(p_certificate_id text,p_payment_method text,p_payment_date date,p_reference_number text default null,p_bank_account_id text default null,p_cheque_status text default null,p_cheque_due_date date default null)
returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare result jsonb; v record; period_id text; jid text; company uuid;
begin
 result:=subcontract_private.certificate_action('pay',p_certificate_id,jsonb_build_object('paymentMethod',p_payment_method,'paymentDate',p_payment_date,'referenceNumber',p_reference_number));
 perform public.post_subcontract_certificate(p_certificate_id);
 select company_id into company from public.app_users where id=auth.uid();
 select * into v from public.subcontract_payments where company_id=company and certificate_id=p_certificate_id;
 update public.subcontract_payments set
   bank_account_id=coalesce(nullif(p_bank_account_id,''),bank_account_id),
   cheque_status=coalesce(nullif(p_cheque_status,''),cheque_status),
   cheque_due_date=coalesce(p_cheque_due_date,cheque_due_date)
  where id=v.id and company_id=company;
 update public.subcontract_certificates set
   bank_account_id=coalesce(nullif(p_bank_account_id,''),bank_account_id),
   cheque_status=coalesce(nullif(p_cheque_status,''),cheque_status),
   cheque_due_date=coalesce(p_cheque_due_date,cheque_due_date)
  where id=p_certificate_id and company_id=company;
 jid:='jp-'||v.id;
 if exists(select 1 from public.accounting_journals where id=jid and company_id=company) then
 perform public.assert_subcontract_journal(jid,company,'manual','payment-'||v.id,v.subcontract_id,v.amount,p_payment_date);
 if (select coalesce(sum(l.credit),0) from public.accounting_entry_lines l join public.chart_of_accounts a on a.id=l.account_id and a.company_id=l.company_id where l.journal_id=jid and l.company_id=company and a.code=case when p_payment_method='cash' then '1100' else '1110' end)<>v.amount then raise exception 'Payment journal bank account mismatch'; end if;
 return result; end if;
 select id into period_id from public.accounting_periods where company_id=company and p_payment_date between period_start and period_end and status='open' limit 1;
 if period_id is null then raise exception 'No open accounting period for payment date'; end if;
 insert into public.accounting_journals(id,company_id,period_id,number,journal_date,description,source_type,source_id,status)
 values(jid,company,period_id,'JP-'||v.id,p_payment_date,'سداد مستخلص مقاول','manual','payment-'||v.id,'draft');
 insert into public.accounting_entry_lines(id,company_id,journal_id,account_id,subcontract_id,debit,credit)
 values(jid||'-d',company,jid,(select id from public.chart_of_accounts where company_id=company and code='2100'),v.subcontract_id,v.amount,0),
 (jid||'-c',company,jid,(select id from public.chart_of_accounts where company_id=company and code=case when p_payment_method='cash' then '1100' else '1110' end),v.subcontract_id,0,v.amount);
 update public.accounting_journals set status='posted',posted_by=auth.uid() where id=jid and company_id=company;
 insert into public.subcontract_ledger_entries(id,company_id,subcontract_id,journal_id,entry_date,entry_type,reference_number,description,debit,credit)
 values(jid,company,v.subcontract_id,jid,p_payment_date,'payment',v.id,'سداد مستخلص مقاول',0,v.amount);
 return result;
end $$;
revoke all on function public.pay_subcontract_certificate(text,text,date,text,text,text,date) from public, anon;
grant execute on function public.pay_subcontract_certificate(text,text,date,text,text,text,date) to authenticated;

-- A-03/A-15 subcontract voucher action with bank link
create or replace function public.subcontract_voucher_action(p_id text,p_action text,p_method text default null,p_bank_account_id text default null)
returns text language plpgsql security definer set search_path='' as $$
declare v record;
begin
 if not exists(select 1 from public.app_users where id=auth.uid() and role in ('admin','manager','accountant')) then raise exception 'Finance permission required'; end if;
 select * into v from public.subcontract_vouchers where id=p_id and company_id=(select company_id from public.app_users where id=auth.uid()) for update;
 if not found then raise exception 'Voucher not found'; end if;
 if p_action='approve' and v.status='draft' then
   update public.subcontract_vouchers set status='approved',approved_by=auth.uid() where id=v.id;
   if v.type='deduction' then perform public.post_subcontract_voucher(v.id); end if;
 elsif p_action='pay' and v.status='approved' and v.type<>'deduction' then
   if p_method is null or p_method not in ('cash','transfer','check') then raise exception 'Valid payment method required'; end if;
   update public.subcontract_vouchers set status='paid',payment_method=p_method,paid_at=now(),
     payment_date=coalesce(payment_date,current_date),
     bank_account_id=coalesce(nullif(p_bank_account_id,''),bank_account_id),
     cheque_status=case when p_method='check' then coalesce(cheque_status,'issued') else cheque_status end
    where id=v.id;
   perform public.post_subcontract_voucher(v.id);
 else raise exception 'Invalid voucher transition'; end if;
 return v.id;
end $$;
revoke all on function public.subcontract_voucher_action(text,text,text,text) from public, anon;
grant execute on function public.subcontract_voucher_action(text,text,text,text) to authenticated;

-- ---------------------------------------------------------------------------
-- A-06/A-10: guards for JSONB financial collections + closed periods.
-- ---------------------------------------------------------------------------
create or replace function public.guard_governance_collections()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  d jsonb;
  v_date date;
  v_amount numeric;
  v_other numeric;
  v_role text;
begin
  if tg_op = 'DELETE' then
    if old.collection = 'jilco_suppliers' and exists (
      select 1 from public.jilco_realtime_data r
      where r.company_id = old.company_id
        and r.collection in ('jilco_purchase_invoices', 'jilco_supplier_payments')
        and r.data->>'supplierId' = old.record_id) then
      raise exception 'Supplier has linked invoices or payments and cannot be deleted'
        using errcode = '23503';
    end if;
    if old.collection = 'jilco_supplier_products' and exists (
      select 1 from public.jilco_realtime_data r
      where r.company_id = old.company_id
        and r.collection = 'jilco_inventory_transactions'
        and r.data->>'productId' = old.record_id) then
      raise exception 'Product has stock movements and cannot be deleted'
        using errcode = '23503';
    end if;
    if old.collection = 'jilco_purchase_invoices'
       and coalesce(old.data->>'status', 'draft') in ('approved', 'paid', 'partial') then
      raise exception 'Approved purchase invoices cannot be deleted' using errcode = '23514';
    end if;
    return old;
  end if;

  d := new.data;
  if new.collection not in (
    'jilco_purchase_invoices', 'jilco_supplier_payments', 'jilco_supplier_products',
    'jilco_inventory_transactions', 'jilco_expenses_archive', 'jilco_claims_archive',
    'jilco_tax_notes', 'jilco_accounting_periods') then
    return new;
  end if;
  if new.company_id is null then
    raise exception 'Financial record requires a company' using errcode = '42501';
  end if;

  -- A-10: no back-dating into a closed period (insert or date change).
  -- A same-day adjustment voucher is the explicit escape hatch.
  v_date := nullif(left(coalesce(d->>'date', d->>'voucherDate', ''), 10), '')::date;
  if new.collection <> 'jilco_accounting_periods' and v_date is not null
     and (tg_op = 'INSERT' or left(coalesce(old.data->>'date', old.data->>'voucherDate', ''), 10)
          is distinct from left(coalesce(d->>'date', d->>'voucherDate', ''), 10))
     and not (coalesce((d->>'isAdjustment')::boolean, false) and v_date = current_date)
     and exists (
       select 1 from public.jilco_realtime_data p
       where p.company_id = new.company_id
         and p.collection = 'jilco_accounting_periods'
         and p.data->>'status' = 'closed'
         and nullif(left(p.data->>'startDate', 10), '')::date <= v_date
         and nullif(left(p.data->>'endDate', 10), '')::date >= v_date) then
    raise exception 'Document date falls in a closed accounting period'
      using errcode = '23514';
  end if;

  if new.collection = 'jilco_accounting_periods' then
    if coalesce(d->>'status', 'open') not in ('open', 'closed')
       or nullif(left(coalesce(d->>'startDate', ''), 10), '')::date is null
       or nullif(left(coalesce(d->>'endDate', ''), 10), '')::date
          < nullif(left(coalesce(d->>'startDate', ''), 10), '')::date then
      raise exception 'Invalid accounting period' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.jilco_realtime_data p
      where p.company_id = new.company_id
        and p.collection = 'jilco_accounting_periods'
        and p.record_id <> new.record_id
        and nullif(left(p.data->>'startDate', 10), '')::date <= nullif(left(d->>'endDate', 10), '')::date
        and nullif(left(p.data->>'endDate', 10), '')::date >= nullif(left(d->>'startDate', 10), '')::date) then
      raise exception 'Accounting period overlaps an existing period' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and old.data->>'status' = 'closed'
       and coalesce(d->>'status', 'open') = 'open' then
      if nullif(btrim(coalesce(d->>'reopenReason', '')), '') is null then
        raise exception 'Reopening a period requires a reason' using errcode = '23514';
      end if;
      select au.role into v_role from public.app_users au
      where au.id = (select auth.uid()) and au.company_id = new.company_id
        and au.status = 'active';
      if (select auth.uid()) is not null and coalesce(v_role, '') not in ('admin', 'manager') then
        raise exception 'Reopening a period requires admin or manager' using errcode = '42501';
      end if;
    end if;
  elsif new.collection = 'jilco_purchase_invoices' then
    v_amount := coalesce((d->>'grandTotal')::numeric, 0);
    if v_amount < 0
       or coalesce(d->>'taxTreatment', 'exclusive')
          not in ('exclusive', 'inclusive', 'zero', 'exempt', 'reverse_charge')
       or coalesce((d->>'recoverableTaxAmount')::numeric, 0) < 0
       or coalesce((d->>'recoverableTaxAmount')::numeric, 0)
          > coalesce((d->>'taxAmount')::numeric, 0) + 0.01 then
      raise exception 'Invalid purchase invoice amounts or tax treatment' using errcode = '23514';
    end if;
    if nullif(btrim(coalesce(d->>'supplierId', '')), '') is not null
       and nullif(btrim(coalesce(d->>'number', '')), '') is not null
       and (tg_op = 'INSERT'
            or old.data->>'number' is distinct from d->>'number'
            or old.data->>'supplierId' is distinct from d->>'supplierId')
       and exists (
         select 1 from public.jilco_realtime_data r
         where r.company_id = new.company_id
           and r.collection = 'jilco_purchase_invoices'
           and r.record_id <> new.record_id
           and r.data->>'supplierId' = d->>'supplierId'
           and lower(btrim(r.data->>'number')) = lower(btrim(d->>'number'))) then
      raise exception 'Supplier invoice number already exists for this supplier'
        using errcode = '23505';
    end if;
  elsif new.collection = 'jilco_supplier_payments' then
    v_amount := coalesce((d->>'amount')::numeric, 0);
    if v_amount <= 0 then
      raise exception 'Supplier payment amount must be positive' using errcode = '23514';
    end if;
    if nullif(btrim(coalesce(d->>'invoiceId', '')), '') is not null then
      select coalesce((r.data->>'grandTotal')::numeric, 0) into v_other
      from public.jilco_realtime_data r
      where r.company_id = new.company_id
        and r.collection = 'jilco_purchase_invoices'
        and r.record_id = d->>'invoiceId';
      if v_other is null then
        raise exception 'Linked purchase invoice was not found' using errcode = '23503';
      end if;
      select coalesce(sum(coalesce((r.data->>'amount')::numeric, 0)), 0) into v_other
      from public.jilco_realtime_data r
      where r.company_id = new.company_id
        and r.collection = 'jilco_supplier_payments'
        and r.record_id <> new.record_id
        and r.data->>'invoiceId' = d->>'invoiceId';
      if v_other + v_amount > coalesce((
          select (r.data->>'grandTotal')::numeric from public.jilco_realtime_data r
          where r.company_id = new.company_id
            and r.collection = 'jilco_purchase_invoices'
            and r.record_id = d->>'invoiceId'), 0) + 0.01 then
        raise exception 'Supplier payment exceeds the purchase invoice balance'
          using errcode = '23514';
      end if;
    end if;
  elsif new.collection = 'jilco_expenses_archive' then
    v_amount := coalesce((d->>'amount')::numeric, 0);
    if coalesce(d->>'status', 'paid') not in ('paid', 'accrued', 'cancelled')
       or (coalesce(d->>'status', 'paid') <> 'cancelled' and v_amount <= 0)
       or coalesce((d->>'recoverableTaxAmount')::numeric, 0)
          > coalesce((d->>'taxAmount')::numeric, 0) + 0.01 then
      raise exception 'Invalid expense amount, status or VAT split' using errcode = '23514';
    end if;
  elsif new.collection = 'jilco_inventory_transactions' then
    if coalesce(d->>'type', '') not in ('in', 'out')
       or coalesce((d->>'quantity')::numeric, 0) <= 0 then
      raise exception 'Invalid inventory transaction' using errcode = '23514';
    end if;
    if coalesce(d->>'referenceSource', '') = 'manual'
       and nullif(btrim(coalesce(d->>'adjustmentReason', d->>'notes', '')), '') is null then
      raise exception 'Manual stock adjustment requires a classified reason'
        using errcode = '23514';
    end if;
  elsif new.collection = 'jilco_supplier_products' then
    if coalesce((d->>'averageCost')::numeric, 0) < 0
       or coalesce((d->>'purchasePrice')::numeric, 0) < 0 then
      raise exception 'Product cost cannot be negative' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_governance_collections() from public, anon, authenticated;
drop trigger if exists zz_guard_governance_collections on public.jilco_realtime_data;
create trigger zz_guard_governance_collections
before insert or update or delete on public.jilco_realtime_data
for each row execute function public.guard_governance_collections();

-- ---------------------------------------------------------------------------
-- A-12: pending payroll save + approve/reject without paying.
-- ---------------------------------------------------------------------------
create or replace function public.save_pending_hr_payroll(p_payroll jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_id text := nullif(p_payroll->>'id', '');
begin
  select au.company_id into v_company from public.app_users au
  where au.id = (select auth.uid()) and au.status = 'active'
    and au.role in ('admin', 'manager', 'accountant');
  if v_company is null then
    raise exception 'HR permission required' using errcode = '42501';
  end if;
  if v_id is null or nullif(p_payroll->>'employeeId', '') is null
     or coalesce(p_payroll->>'month', '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     or coalesce((p_payroll->>'netSalary')::numeric, -1) < 0 then
    raise exception 'Invalid pending payroll' using errcode = '22023';
  end if;
  if not exists (select 1 from public.jilco_realtime_data r
    where r.company_id = v_company and r.collection = 'jilco_hr_employees'
      and r.record_id = p_payroll->>'employeeId') then
    raise exception 'Payroll employee not found' using errcode = '23503';
  end if;
  if exists (select 1 from public.jilco_realtime_data r
    where r.company_id = v_company and r.collection = 'jilco_hr_payrolls'
      and r.record_id <> v_id
      and r.data->>'employeeId' = p_payroll->>'employeeId'
      and r.data->>'month' = p_payroll->>'month'
      and coalesce(r.data->>'status', '') in ('approved', 'partial', 'paid')) then
    raise exception 'Payroll already approved or paid for this employee and month'
      using errcode = '23514';
  end if;
  insert into public.jilco_realtime_data (company_id, collection, record_id, data, updated_at)
  values (v_company, 'jilco_hr_payrolls', v_id,
          p_payroll || jsonb_build_object('status', 'pending'), now())
  on conflict (company_id, collection, record_id) do update
    set data = excluded.data, updated_at = now()
    where public.jilco_realtime_data.company_id = v_company
      and coalesce(public.jilco_realtime_data.data->>'status', 'pending')
          in ('pending', 'rejected');
  if not found then
    raise exception 'Payroll is no longer pending' using errcode = '23514';
  end if;
  return p_payroll || jsonb_build_object('status', 'pending');
end;
$$;
revoke all on function public.save_pending_hr_payroll(jsonb) from public, anon;
grant execute on function public.save_pending_hr_payroll(jsonb) to authenticated;

create or replace function public.decide_hr_payroll(
  p_payroll_ids text[], p_decision text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_count integer;
begin
  select au.company_id into v_company from public.app_users au
  where au.id = (select auth.uid()) and au.status = 'active'
    and au.role in ('admin', 'manager');
  if v_company is null then
    raise exception 'Payroll decision requires admin or manager' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected')
     or coalesce(array_length(p_payroll_ids, 1), 0) = 0
     or (p_decision = 'rejected' and nullif(btrim(coalesce(p_reason, '')), '') is null) then
    raise exception 'Invalid payroll decision' using errcode = '22023';
  end if;
  update public.jilco_realtime_data r
  set data = r.data || jsonb_build_object(
        'status', p_decision,
        'approvedAt', case when p_decision = 'approved' then now()::text else r.data->>'approvedAt' end,
        'approvedBy', (select auth.uid())::text,
        'decisionReason', coalesce(p_reason, '')),
      updated_at = now()
  where r.company_id = v_company and r.collection = 'jilco_hr_payrolls'
    and r.record_id = any (p_payroll_ids)
    and coalesce(r.data->>'status', 'pending') = 'pending';
  get diagnostics v_count = row_count;
  if v_count <> array_length(p_payroll_ids, 1) then
    raise exception 'Some payroll records are no longer pending' using errcode = '23514';
  end if;
  return jsonb_build_object('decided', v_count, 'decision', p_decision);
end;
$$;
revoke all on function public.decide_hr_payroll(text[], text, text) from public, anon;
grant execute on function public.decide_hr_payroll(text[], text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- A-11: server-side document number reservation.
-- ---------------------------------------------------------------------------
create table if not exists public.document_number_reservations (
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null,
  year integer not null,
  sequence bigint not null,
  number text not null,
  draft_id text,
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (company_id, kind, year, sequence),
  unique (company_id, kind, number)
);
create unique index if not exists document_number_reservations_draft_idx
  on public.document_number_reservations (company_id, kind, draft_id)
  where draft_id is not null;
alter table public.document_number_reservations enable row level security;
revoke all on public.document_number_reservations from public, anon, authenticated;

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
             r.data->'details'->>'number', ''), v_pattern))[1]::bigint), 0)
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

-- ---------------------------------------------------------------------------
-- A-08: journal entry for an issued tax note (partial reversal shape).
-- ---------------------------------------------------------------------------
alter table public.accounting_journals
  drop constraint if exists accounting_journals_source_type_check;
alter table public.accounting_journals
  add constraint accounting_journals_source_type_check
  check (source_type in ('subcontract_certificate', 'subcontract_voucher',
    'manual', 'reversal', 'sales_invoice', 'customer_receipt', 'tax_note'));

create or replace function public.post_tax_note_journal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  d jsonb := new.data;
  v_date date := nullif(left(coalesce(d->>'date', ''), 10), '')::date;
  v_period text;
  v_journal text := 'taxnote-' || new.record_id;
  v_grand numeric := round(coalesce((d->>'grandTotal')::numeric, 0), 2);
  v_tax numeric := round(coalesce((d->>'taxAmount')::numeric, 0), 2);
  v_taxable numeric := v_grand - v_tax;
  v_credit boolean := d->>'kind' = 'credit';
begin
  if new.collection <> 'jilco_tax_notes' or d->>'status' <> 'issued'
     or v_grand <= 0 or v_date is null then
    return null;
  end if;
  if exists (select 1 from public.accounting_journals j
             where j.id = v_journal and j.company_id = new.company_id) then
    return null;
  end if;
  select p.id into v_period from public.accounting_periods p
  where p.company_id = new.company_id
    and v_date between p.period_start and p.period_end
  order by (p.status = 'closed') desc, p.period_start desc limit 1;
  if v_period is not null and exists (
      select 1 from public.accounting_periods p
      where p.id = v_period and p.company_id = new.company_id and p.status = 'closed') then
    raise exception 'Accounting period is closed' using errcode = '23514';
  end if;
  if v_period is null then
    v_period := 'gov-' || new.company_id::text || '-'
      || to_char(date_trunc('month', v_date), 'YYYY-MM');
    insert into public.accounting_periods (id, company_id, period_start, period_end, status)
    values (v_period, new.company_id, date_trunc('month', v_date)::date,
            (date_trunc('month', v_date) + interval '1 month - 1 day')::date, 'open')
    on conflict (company_id, id) do nothing;
  end if;
  insert into public.chart_of_accounts (id, company_id, code, name, account_type)
  values
    ('gov-' || new.company_id::text || '-1200', new.company_id, '1200', 'Accounts receivable', 'asset'),
    ('gov-' || new.company_id::text || '-4100', new.company_id, '4100', 'Sales revenue', 'revenue'),
    ('gov-' || new.company_id::text || '-2130', new.company_id, '2130', 'Output VAT', 'liability')
  on conflict (company_id, code) do nothing;
  insert into public.accounting_journals
    (id, company_id, period_id, number, journal_date, description,
     source_type, source_id, status, created_by)
  values (v_journal, new.company_id, v_period, v_journal, v_date,
          'Tax note ' || coalesce(d->>'number', new.record_id),
          'tax_note', new.record_id, 'draft', (select auth.uid()))
  on conflict (company_id, source_type, source_id) do nothing;
  if not found then return null; end if;
  insert into public.accounting_entry_lines
    (id, company_id, journal_id, account_id, description, debit, credit)
  select v_journal || '-' || x.code, new.company_id, v_journal,
         a.id, 'Tax note ' || coalesce(d->>'number', ''), x.debit, x.credit
  from (values
    ('4100', case when v_credit then v_taxable else 0 end,
             case when v_credit then 0 else v_taxable end),
    ('2130', case when v_credit then v_tax else 0 end,
             case when v_credit then 0 else v_tax end),
    ('1200', case when v_credit then 0 else v_grand end,
             case when v_credit then v_grand else 0 end)
  ) as x(code, debit, credit)
  join public.chart_of_accounts a
    on a.company_id = new.company_id and a.code = x.code and a.is_active
  where x.debit > 0 or x.credit > 0;
  update public.accounting_journals
  set status = 'posted', posted_at = now(), posted_by = (select auth.uid())
  where id = v_journal and company_id = new.company_id;
  return null;
end;
$$;
revoke all on function public.post_tax_note_journal() from public, anon, authenticated;
drop trigger if exists zz_post_tax_note_journal on public.jilco_realtime_data;
create trigger zz_post_tax_note_journal
after insert or update on public.jilco_realtime_data
for each row execute function public.post_tax_note_journal();

commit;
notify pgrst, 'reload schema';
