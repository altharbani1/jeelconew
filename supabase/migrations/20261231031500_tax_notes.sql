-- Credit/debit tax notes live in the tenant-scoped realtime document store.
-- Apply before deploying the tax-note frontend so issued notes are immutable,
-- tenant-isolated, and uniquely numbered per company.

create unique index if not exists jilco_tax_notes_issued_number_idx
  on public.jilco_realtime_data (company_id, (data->>'number'))
  where collection = 'jilco_tax_notes'
    and data->>'status' = 'issued'
    and nullif(data->>'number', '') is not null;

drop policy if exists tax_notes_tenant_select on public.jilco_realtime_data;
create policy tax_notes_tenant_select
on public.jilco_realtime_data as restrictive for select to authenticated
using (
  collection <> 'jilco_tax_notes'
  or company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
);

drop policy if exists tax_notes_tenant_insert on public.jilco_realtime_data;
create policy tax_notes_tenant_insert
on public.jilco_realtime_data as restrictive for insert to authenticated
with check (
  collection <> 'jilco_tax_notes'
  or company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
);

drop policy if exists tax_notes_tenant_update on public.jilco_realtime_data;
create policy tax_notes_tenant_update
on public.jilco_realtime_data as restrictive for update to authenticated
using (
  collection <> 'jilco_tax_notes'
  or company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
)
with check (
  collection <> 'jilco_tax_notes'
  or company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
);

drop policy if exists tax_notes_tenant_delete on public.jilco_realtime_data;
create policy tax_notes_tenant_delete
on public.jilco_realtime_data as restrictive for delete to authenticated
using (
  collection <> 'jilco_tax_notes'
  or company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
);

create or replace function public.guard_tax_note_record()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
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

  return new;
end;
$$;

drop trigger if exists z_guard_tax_note_record on public.jilco_realtime_data;
create trigger z_guard_tax_note_record
before insert or update or delete on public.jilco_realtime_data
for each row execute function public.guard_tax_note_record();
