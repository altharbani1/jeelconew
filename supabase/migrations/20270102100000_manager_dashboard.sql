-- Manager dashboard: bank/cash ledger link on receipts, unified approval
-- register and approval limits. Additive/idempotent; no rows deleted.
begin;

alter table public.receipts
  add column if not exists bank_account_id text;

create index if not exists receipts_company_bank_account_idx
  on public.receipts (company_id, bank_account_id)
  where nullif(btrim(coalesce(bank_account_id, '')), '') is not null;

-- Only an active admin/manager (or a user explicitly granted the manager
-- dashboard permission) in the same company may touch manager collections.
create or replace function public.can_access_manager_collection(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.app_users au
    where au.id = (select auth.uid())
      and au.status = 'active'
      and au.company_id = p_company_id
      and (
        au.role in ('admin', 'manager')
        or (au.custom_permissions is not null and 'view_manager_dashboard' = any(au.custom_permissions))
      )
  );
$$;

revoke all on function public.can_access_manager_collection(uuid) from public, anon;
grant execute on function public.can_access_manager_collection(uuid) to authenticated;

drop policy if exists manager_collections_isolation on public.jilco_realtime_data;
create policy manager_collections_isolation
on public.jilco_realtime_data as restrictive
for all to authenticated
using (
  collection not in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
  or public.can_access_manager_collection(company_id)
)
with check (
  collection not in ('jilco_bank_accounts', 'jilco_approvals', 'jilco_approval_settings')
  or public.can_access_manager_collection(company_id)
);

create or replace function public.guard_manager_dashboard_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  d jsonb := new.data;
  k text;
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
create trigger guard_manager_dashboard_fields
before insert or update on public.jilco_realtime_data
for each row execute function public.guard_manager_dashboard_fields();

-- Approval decisions cannot be deleted through the generic store.
create or replace function public.guard_approval_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.collection = 'jilco_approvals' then
    raise exception 'Approval decisions cannot be deleted' using errcode = '23514';
  end if;
  return old;
end;
$$;

drop trigger if exists guard_approval_delete on public.jilco_realtime_data;
create trigger guard_approval_delete
before delete on public.jilco_realtime_data
for each row execute function public.guard_approval_delete();

-- A receipt may only link to a bank account of the same company.
create or replace function public.guard_receipt_bank_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company_id uuid := new.company_id;
begin
  if nullif(btrim(coalesce(new.bank_account_id, '')), '') is null then
    new.bank_account_id := null;
    return new;
  end if;
  if v_company_id is null then
    select au.company_id into v_company_id
    from public.app_users au
    where au.id = (select auth.uid());
  end if;
  if v_company_id is null then
    raise exception 'Authenticated company user required' using errcode = '42501';
  end if;
  perform 1
  from public.jilco_realtime_data
  where collection = 'jilco_bank_accounts'
    and record_id = new.bank_account_id
    and company_id = v_company_id
  for share;
  if not found then
    raise exception 'حساب الإيداع غير موجود في الشركة.' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_receipt_bank_account on public.receipts;
create trigger guard_receipt_bank_account
before insert or update of bank_account_id, company_id on public.receipts
for each row execute function public.guard_receipt_bank_account();

commit;
