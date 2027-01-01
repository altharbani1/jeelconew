-- E2E acceptance fixes (manager scope): approval limits cannot be raised
-- by their beneficiaries, approval decisions are checked against the
-- decider's real role and limit server-side, WhatsApp document sends are
-- logged, and a receipt's bank link commits atomically with the receipt.
-- Additive/idempotent; no rows deleted. NOT applied by this change set.
begin;

-- ---------------------------------------------------------------------------
-- 1) Manager collections guard: role + limit enforcement.
--    - jilco_approval_settings: admin only (no self-raising limits).
--    - jilco_bank_accounts: admin/manager only (a custom dashboard
--      permission alone no longer grants bank-account writes).
--    - jilco_approvals: decidedBy must be the caller, decidedByRole must
--      match the caller's real role, only approver roles may decide, and
--      the amount must fit the caller's limit (settings or defaults).
--      Zero-amount decisions (leave) still require an approver role;
--      negative amounts stay rejected.
-- ---------------------------------------------------------------------------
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
create trigger guard_manager_dashboard_fields
before insert or update on public.jilco_realtime_data
for each row execute function public.guard_manager_dashboard_fields();

-- Deletes: decisions stay undeletable; settings admin-only; bank accounts
-- admin/manager only.
create or replace function public.guard_approval_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
begin
  if old.collection = 'jilco_approvals' then
    raise exception 'Approval decisions cannot be deleted' using errcode = '23514';
  end if;
  if v_uid is not null and old.collection in ('jilco_approval_settings', 'jilco_bank_accounts') then
    select au.role into v_role
    from public.app_users au
    where au.id = v_uid and au.status = 'active' and au.company_id = old.company_id;
    if old.collection = 'jilco_approval_settings' and coalesce(v_role, '') <> 'admin' then
      raise exception 'Approval limits may only be changed by an admin'
        using errcode = '42501';
    end if;
    if old.collection = 'jilco_bank_accounts' and coalesce(v_role, '') not in ('admin', 'manager') then
      raise exception 'Bank accounts may only be changed by an admin or manager'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

drop trigger if exists guard_approval_delete on public.jilco_realtime_data;
create trigger guard_approval_delete
before delete on public.jilco_realtime_data
for each row execute function public.guard_approval_delete();

-- ---------------------------------------------------------------------------
-- 2) WhatsApp document send log (rate limiting + audit). Written only by
--    the Netlify function through the service role; no authenticated
--    access at all.
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_document_sends (
  id uuid primary key default gen_random_uuid(),
  company_id uuid,
  sender_id uuid not null,
  sender_role text,
  recipient_phone text not null,
  document_type text,
  document_number text,
  document_label text,
  status text not null check (status in ('sent', 'failed')),
  provider_message_id text,
  error text,
  created_at timestamptz not null default now()
);

create index if not exists whatsapp_document_sends_sender_idx
  on public.whatsapp_document_sends (sender_id, created_at desc);
create index if not exists whatsapp_document_sends_recipient_idx
  on public.whatsapp_document_sends (sender_id, recipient_phone, created_at desc);

alter table public.whatsapp_document_sends enable row level security;
revoke all on public.whatsapp_document_sends from public, anon, authenticated;
grant select, insert on public.whatsapp_document_sends to service_role;

-- ---------------------------------------------------------------------------
-- 3) Atomic receipt save + bank link: one transaction, so a failed link
--    can no longer leave a saved receipt reported as "save failed".
-- ---------------------------------------------------------------------------
create or replace function public.save_receipt_with_bank_account(
  p_receipt jsonb,
  p_bank_account_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_company_id uuid;
  v_result jsonb;
begin
  select au.company_id into v_company_id
  from public.app_users au
  where au.id = (select auth.uid()) and au.status = 'active';
  if v_company_id is null then
    raise exception 'Authenticated company user required' using errcode = '42501';
  end if;

  v_result := public.save_receipt_with_invoice_recalculation(p_receipt);

  update public.receipts
  set bank_account_id = nullif(btrim(coalesce(p_bank_account_id, '')), '')
  where legacy_id = p_receipt->>'legacy_id'
    and company_id = v_company_id;
  if not found then
    raise exception 'Receipt was not saved; bank link rolled back' using errcode = '23503';
  end if;

  return v_result;
end;
$$;

revoke all on function public.save_receipt_with_bank_account(jsonb, text) from public, anon;
grant execute on function public.save_receipt_with_bank_account(jsonb, text) to authenticated;

commit;
