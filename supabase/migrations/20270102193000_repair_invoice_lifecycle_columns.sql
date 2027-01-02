-- Repair: migration 20261112153000 (invoice accounting lifecycle) never
-- reached the live database, so opening_paid_amount / voided_at /
-- void_reason are missing from public.invoices while live triggers
-- (enforce_invoice_integrity, guard_issued_invoice) already reference
-- them -- every invoice save fails. This additive, idempotent migration
-- restores the three columns, backfills the opening paid amount, and
-- (re)creates void_invoice_record. Safe to run more than once.

alter table public.invoices
  add column if not exists opening_paid_amount numeric not null default 0,
  add column if not exists voided_at timestamptz,
  add column if not exists void_reason text;

-- Backfill only rows that still carry the default 0: the opening amount is
-- whatever was already paid beyond the receipts linked to this invoice
-- (same company, matched by invoice number). Rows already backfilled (or
-- created after the lifecycle columns existed) keep their value.
-- The issued-invoice guard rejects any change outside
-- paid_amount/status/voided_at/void_reason/updated_at, so it is disabled
-- for this one-off repair update and re-enabled immediately after; the
-- whole migration runs in one transaction, so a failure rolls the
-- trigger state back too.
do $$
begin
  if exists (
    select 1 from pg_trigger
    where tgname = 'zz_guard_issued_invoice'
      and tgrelid = 'public.invoices'::regclass
      and not tgisinternal
  ) then
    alter table public.invoices disable trigger zz_guard_issued_invoice;
  end if;
end;
$$;

-- In case the column pre-existed as nullable with NULLs.
update public.invoices
set opening_paid_amount = 0
where opening_paid_amount is null;

with balances as (
  select i.id, coalesce(sum(round(r.amount, 2)), 0) as receipts
  from public.invoices i
  left join public.receipts r
    on r.company_id = i.company_id
   and r.invoice_number = i.number
  group by i.id
)
update public.invoices i
set opening_paid_amount = greatest(0, round(coalesce(i.paid_amount, 0), 2) - b.receipts)
from balances b
where b.id = i.id
  and i.opening_paid_amount = 0
  and i.voided_at is null
  and greatest(0, round(coalesce(i.paid_amount, 0), 2) - b.receipts) > 0;

do $$
begin
  if exists (
    select 1 from pg_trigger
    where tgname = 'zz_guard_issued_invoice'
      and tgrelid = 'public.invoices'::regclass
      and not tgisinternal
  ) then
    alter table public.invoices enable trigger zz_guard_issued_invoice;
  end if;
end;
$$;

-- Void an issued invoice, keeping its record. Only admin/manager/
-- accountant of the same company may void. Returns true when the invoice
-- was voided by this call or was already voided (idempotent retry).
create or replace function public.void_invoice_record(p_legacy_id text, p_reason text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.invoices i
  set voided_at = statement_timestamp(), void_reason = p_reason
  where i.legacy_id = p_legacy_id
    and i.voided_at is null
    and exists (
      select 1 from public.app_users u
      where u.id = (select auth.uid())
        and u.company_id = i.company_id
        and u.role in ('admin', 'manager', 'accountant')
    );
  if found then
    return true;
  end if;
  return exists (
    select 1
    from public.invoices i
    join public.app_users u on u.company_id = i.company_id
    where i.legacy_id = p_legacy_id
      and i.voided_at is not null
      and u.id = (select auth.uid())
      and u.role in ('admin', 'manager', 'accountant')
  );
end;
$$;

revoke all on function public.void_invoice_record(text, text) from public, anon;
grant execute on function public.void_invoice_record(text, text) to authenticated;

notify pgrst, 'reload schema';
