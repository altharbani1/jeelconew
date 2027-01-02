-- Manager change requests (approved design 2027-01-02):
--  * fine-grained document permissions for invoices/contracts
--    (view/create/edit/delete/approve/print/export). Role defaults keep
--    today's behaviour; an explicit custom_permissions list narrows a
--    user, e.g. create-only without edit/delete. Enforced as restrictive
--    RLS, not only hidden buttons.
--  * jilco_change_requests: a user without edit/delete submits a reasoned
--    edit/delete request with before/after; a manager (never the
--    requester) approves or rejects; approval executes exactly once on
--    that document only.
--  * Issued invoices can never be edited/deleted, even by approval:
--    correction is a credit/debit note. Requests apply to drafts.
--  * Signed/active contracts change through an approved amendment
--    record; deletion is a soft delete / cancellation, restorable.
-- Additive and idempotent; no rows deleted.
begin;

-- ---------------------------------------------------------------------------
-- Soft-delete markers (restorable; rows are never hard-deleted by approval).
-- ---------------------------------------------------------------------------
alter table public.contracts add column if not exists deleted_at timestamptz;
alter table public.contracts add column if not exists deleted_by uuid;
alter table public.invoices add column if not exists deleted_at timestamptz;
alter table public.invoices add column if not exists deleted_by uuid;

-- ---------------------------------------------------------------------------
-- Fine-grained restrictive policies for invoices and contracts.
-- Replaces the view-level gov_b write policies on these two tables.
-- ---------------------------------------------------------------------------
drop policy if exists gov_b_perm_insert on public.invoices;
drop policy if exists gov_b_perm_update on public.invoices;
drop policy if exists gov_b_perm_delete on public.invoices;
drop policy if exists cr_perm_insert on public.invoices;
create policy cr_perm_insert on public.invoices as restrictive
  for insert to authenticated
  with check (public.has_app_permission('create_invoices', array['manager','accountant']));
drop policy if exists cr_perm_update on public.invoices;
create policy cr_perm_update on public.invoices as restrictive
  for update to authenticated
  using (public.has_any_app_permission(array['edit_invoices','approve_invoices'], array['manager','accountant']))
  with check (public.has_any_app_permission(array['edit_invoices','approve_invoices'], array['manager','accountant']));
drop policy if exists cr_perm_delete on public.invoices;
create policy cr_perm_delete on public.invoices as restrictive
  for delete to authenticated
  using (public.has_app_permission('delete_invoices', array['manager','accountant']));

drop policy if exists gov_b_perm_insert on public.contracts;
drop policy if exists gov_b_perm_update on public.contracts;
drop policy if exists gov_b_perm_delete on public.contracts;
drop policy if exists cr_perm_insert on public.contracts;
create policy cr_perm_insert on public.contracts as restrictive
  for insert to authenticated
  with check (public.has_app_permission('create_contracts', array['manager','sales','accountant']));
drop policy if exists cr_perm_update on public.contracts;
create policy cr_perm_update on public.contracts as restrictive
  for update to authenticated
  using (public.has_any_app_permission(array['edit_contracts','approve_contracts'], array['manager','sales','accountant']))
  with check (public.has_any_app_permission(array['edit_contracts','approve_contracts'], array['manager','sales','accountant']));
drop policy if exists cr_perm_delete on public.contracts;
create policy cr_perm_delete on public.contracts as restrictive
  for delete to authenticated
  using (public.has_app_permission('delete_contracts', array['manager','sales','accountant']));

-- ---------------------------------------------------------------------------
-- Change requests register.
-- ---------------------------------------------------------------------------
create table if not exists public.jilco_change_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  document_type text not null check (document_type in ('invoice','contract')),
  document_id uuid,
  document_legacy_id text not null,
  document_number text,
  action text not null check (action in ('edit','delete')),
  reason text not null check (length(btrim(reason)) >= 3),
  proposed_changes jsonb not null default '{}'::jsonb,
  before_snapshot jsonb not null default '{}'::jsonb,
  after_snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','executed','restored')),
  requested_by uuid not null,
  requested_by_name text,
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_reason text,
  executed_at timestamptz,
  execution_result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jilco_change_requests_company_status_idx
  on public.jilco_change_requests(company_id, status, requested_at);
create index if not exists jilco_change_requests_requester_idx
  on public.jilco_change_requests(requested_by, requested_at desc);

alter table public.jilco_change_requests enable row level security;
revoke all on public.jilco_change_requests from public, anon, authenticated;
grant select on public.jilco_change_requests to authenticated;

-- Who may decide: admin/manager by role, or an explicit approve_*
-- permission in a custom list. The requester never decides their own.
create or replace function public.can_decide_change_requests(p_document_type text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.status = 'active'
      and (
        au.role in ('admin','manager')
        or (au.custom_permissions is not null and (
          ('approve_' || p_document_type || 's') = any (au.custom_permissions)
          or 'view_approvals' = any (au.custom_permissions)
        ))
      )
  )
$$;
revoke all on function public.can_decide_change_requests(text) from public, anon;
grant execute on function public.can_decide_change_requests(text) to authenticated;

drop policy if exists cr_select_own_or_approver on public.jilco_change_requests;
create policy cr_select_own_or_approver on public.jilco_change_requests
  for select to authenticated
  using (
    company_id = (select company_id from public.app_users where id = (select auth.uid()))
    and (
      requested_by = (select auth.uid())
      or public.can_decide_change_requests(document_type)
    )
  );

-- ---------------------------------------------------------------------------
-- Submit a request. Server validates the document state: issued invoices
-- and ended/cancelled contracts are refused here, not only in the UI.
-- ---------------------------------------------------------------------------
create or replace function public.submit_change_request(
  p_document_type text,
  p_document_legacy_id text,
  p_action text,
  p_reason text,
  p_proposed_changes jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user public.app_users%rowtype;
  v_doc jsonb;
  v_doc_id uuid;
  v_number text;
  v_status text;
  v_allowed text[];
  v_proposed jsonb := '{}'::jsonb;
  v_key text;
  v_request public.jilco_change_requests%rowtype;
begin
  select * into v_user from public.app_users
   where id = (select auth.uid()) and status = 'active';
  if v_user.id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_document_type not in ('invoice','contract') or p_action not in ('edit','delete') then
    raise exception 'Invalid change request' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reason,''))) < 3 then
    raise exception 'A reason is required' using errcode = '22023';
  end if;
  if not public.has_app_permission('view_' || p_document_type || 's',
       case when p_document_type = 'invoice' then array['manager','accountant']
            else array['manager','sales','accountant'] end) then
    raise exception 'No view permission for this document' using errcode = '42501';
  end if;

  if p_document_type = 'invoice' then
    select to_jsonb(i), i.id, i.number, coalesce(i.status,'pending')
      into v_doc, v_doc_id, v_number, v_status
      from public.invoices i
     where i.company_id = v_user.company_id
       and (i.legacy_id = p_document_legacy_id or i.number = p_document_legacy_id)
       and i.deleted_at is null
     limit 1;
    v_allowed := array['total','discount_amount','due_date','notes','customer_name'];
  else
    select to_jsonb(c), c.id, c.number, coalesce(c.status,'approved')
      into v_doc, v_doc_id, v_number, v_status
      from public.contracts c
     where c.company_id = v_user.company_id
       and (c.legacy_id = p_document_legacy_id or c.number = p_document_legacy_id)
       and c.deleted_at is null
     limit 1;
    v_allowed := array['title','total_value','value_before_tax','tax_amount',
      'location','second_party_name','expected_delivery_date','duration_months',
      'internal_notes'];
  end if;
  if v_doc is null then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;

  -- Financial boundary: a saved invoice is issued. It is never edited or
  -- deleted, with or without manager approval; use a credit/debit note.
  if p_document_type = 'invoice' and v_status <> 'draft' then
    raise exception 'Issued invoices cannot be edited or deleted; issue a credit or debit note instead'
      using errcode = '42501';
  end if;
  if p_document_type = 'contract' and v_status in ('ended','cancelled') then
    raise exception 'Ended or cancelled contracts cannot be changed'
      using errcode = '42501';
  end if;

  if p_action = 'edit' then
    foreach v_key in array v_allowed loop
      if coalesce(p_proposed_changes,'{}'::jsonb) ? v_key then
        v_proposed := v_proposed || jsonb_build_object(v_key, p_proposed_changes -> v_key);
      end if;
    end loop;
    if v_proposed = '{}'::jsonb then
      raise exception 'Describe the proposed change' using errcode = '22023';
    end if;
  end if;

  if exists (
    select 1 from public.jilco_change_requests r
     where r.company_id = v_user.company_id
       and r.document_type = p_document_type
       and r.document_legacy_id = p_document_legacy_id
       and r.action = p_action
       and r.status = 'pending'
  ) then
    raise exception 'A pending request of this type already exists for this document'
      using errcode = '23505';
  end if;

  insert into public.jilco_change_requests(
    company_id, document_type, document_id, document_legacy_id, document_number,
    action, reason, proposed_changes, before_snapshot, after_snapshot,
    requested_by, requested_by_name)
  values (
    v_user.company_id, p_document_type, v_doc_id, p_document_legacy_id, v_number,
    p_action, btrim(p_reason), v_proposed, v_doc,
    case when p_action = 'edit' then v_doc || v_proposed else v_doc end,
    v_user.id, v_user.full_name)
  returning * into v_request;

  insert into public.activity_log(company_id, user_id, action, entity_type,
    entity_id, details, actor_role, module, entity_kind, entity_ref,
    before_data, after_data, source)
  values (v_user.company_id, v_user.id,
    'طلب ' || case when p_action = 'edit' then 'تعديل' else 'حذف' end,
    p_document_type::public.entity_type, v_doc_id,
    jsonb_build_object('request_id', v_request.id, 'reason', v_request.reason,
      'document_number', v_number),
    v_user.role, 'طلبات الموافقة', p_document_type, v_number,
    v_doc, v_request.after_snapshot, 'change_request');

  return to_jsonb(v_request);
end;
$$;
revoke all on function public.submit_change_request(text,text,text,text,jsonb) from public, anon;
grant execute on function public.submit_change_request(text,text,text,text,jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Decide a request. Approval executes once, atomically, on this document
-- only. Rejection changes nothing. Separation of duties is server-side.
-- ---------------------------------------------------------------------------
create or replace function public.decide_change_request(
  p_request_id uuid,
  p_decision text,
  p_reason text default ''
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user public.app_users%rowtype;
  v_req public.jilco_change_requests%rowtype;
  v_status text;
  v_result jsonb := '{}'::jsonb;
  v_amendment jsonb;
begin
  select * into v_user from public.app_users
   where id = (select auth.uid()) and status = 'active';
  if v_user.id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_decision not in ('approved','rejected') then
    raise exception 'Invalid decision' using errcode = '22023';
  end if;

  select * into v_req from public.jilco_change_requests
   where id = p_request_id and company_id = v_user.company_id
   for update;
  if v_req.id is null then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'Request was already decided' using errcode = '23505';
  end if;
  if not public.can_decide_change_requests(v_req.document_type) then
    raise exception 'Only a manager can decide change requests' using errcode = '42501';
  end if;
  if v_req.requested_by = v_user.id then
    raise exception 'You cannot approve your own request' using errcode = '42501';
  end if;
  if p_decision = 'rejected' and length(btrim(coalesce(p_reason,''))) < 3 then
    raise exception 'A rejection reason is required' using errcode = '22023';
  end if;

  if p_decision = 'approved' then
    if v_req.document_type = 'invoice' then
      select coalesce(status,'pending') into v_status from public.invoices
       where id = v_req.document_id and company_id = v_user.company_id
         and deleted_at is null for update;
      if v_status is null then
        raise exception 'Document not found' using errcode = 'P0002';
      end if;
      if v_status <> 'draft' then
        raise exception 'Issued invoices cannot be edited or deleted; issue a credit or debit note instead'
          using errcode = '42501';
      end if;
      if v_req.action = 'edit' then
        update public.invoices set
          total = coalesce((v_req.proposed_changes->>'total')::numeric, total),
          discount_amount = coalesce((v_req.proposed_changes->>'discount_amount')::numeric, discount_amount),
          due_date = coalesce((v_req.proposed_changes->>'due_date')::date, due_date),
          notes = coalesce(v_req.proposed_changes->>'notes', notes),
          customer_name = coalesce(v_req.proposed_changes->>'customer_name', customer_name),
          updated_at = now()
        where id = v_req.document_id;
        v_result := jsonb_build_object('applied', v_req.proposed_changes);
      else
        update public.invoices
           set deleted_at = now(), deleted_by = v_user.id, updated_at = now()
         where id = v_req.document_id;
        v_result := jsonb_build_object('soft_deleted', true);
      end if;
    else
      select coalesce(status,'approved') into v_status from public.contracts
       where id = v_req.document_id and company_id = v_user.company_id
         and deleted_at is null for update;
      if v_status is null then
        raise exception 'Document not found' using errcode = 'P0002';
      end if;
      if v_status in ('ended','cancelled') then
        raise exception 'Ended or cancelled contracts cannot be changed'
          using errcode = '42501';
      end if;
      if v_req.action = 'edit' then
        if v_status in ('approved','active') then
          -- Signed/active contract: the change lands as an approved
          -- amendment record carrying the before snapshot, never a
          -- silent rewrite of history.
          v_amendment := jsonb_build_object(
            'id', gen_random_uuid()::text,
            'number', 'AMD-' || (coalesce(jsonb_array_length(
              (select amendments from public.contracts where id = v_req.document_id)),0) + 1),
            'status', 'approved',
            'snapshot', v_req.before_snapshot,
            'changes', (select coalesce(jsonb_agg(k), '[]'::jsonb)
                          from jsonb_object_keys(v_req.proposed_changes) k),
            'reason', v_req.reason,
            'requestedBy', v_req.requested_by_name,
            'approvedBy', v_user.full_name,
            'approvedAt', now());
          update public.contracts
             set amendments = coalesce(amendments,'[]'::jsonb) || v_amendment
           where id = v_req.document_id;
          v_result := jsonb_build_object('amendment', v_amendment->>'number',
            'applied', v_req.proposed_changes);
        else
          v_result := jsonb_build_object('applied', v_req.proposed_changes);
        end if;
        update public.contracts set
          title = coalesce(v_req.proposed_changes->>'title', title),
          total_value = coalesce((v_req.proposed_changes->>'total_value')::numeric, total_value),
          value_before_tax = coalesce((v_req.proposed_changes->>'value_before_tax')::numeric, value_before_tax),
          tax_amount = coalesce((v_req.proposed_changes->>'tax_amount')::numeric, tax_amount),
          location = coalesce(v_req.proposed_changes->>'location', location),
          second_party_name = coalesce(v_req.proposed_changes->>'second_party_name', second_party_name),
          expected_delivery_date = coalesce((v_req.proposed_changes->>'expected_delivery_date')::date, expected_delivery_date),
          duration_months = coalesce((v_req.proposed_changes->>'duration_months')::integer, duration_months),
          internal_notes = coalesce(v_req.proposed_changes->>'internal_notes', internal_notes),
          updated_at = now()
        where id = v_req.document_id;
      else
        -- Deletion is a soft delete; an approved/active contract is
        -- cancelled with the request reason and stays restorable.
        update public.contracts set
          status = case when v_status in ('approved','active') then 'cancelled' else status end,
          cancelled_reason = case when v_status in ('approved','active')
            then v_req.reason else cancelled_reason end,
          deleted_at = now(), deleted_by = v_user.id, updated_at = now()
        where id = v_req.document_id;
        v_result := jsonb_build_object('soft_deleted', true,
          'cancelled', v_status in ('approved','active'));
      end if;
    end if;
  end if;

  update public.jilco_change_requests set
    status = case when p_decision = 'approved' then 'executed' else 'rejected' end,
    decided_by = v_user.id, decided_by_name = v_user.full_name,
    decided_at = now(), decision_reason = nullif(btrim(coalesce(p_reason,'')),''),
    executed_at = case when p_decision = 'approved' then now() else null end,
    execution_result = case when p_decision = 'approved' then v_result else null end,
    updated_at = now()
  where id = v_req.id
  returning * into v_req;

  insert into public.activity_log(company_id, user_id, action, entity_type,
    entity_id, details, actor_role, module, entity_kind, entity_ref,
    before_data, after_data, source)
  values (v_user.company_id, v_user.id,
    case when p_decision = 'approved' then 'موافقة وتنفيذ طلب' else 'رفض طلب' end,
    v_req.document_type::public.entity_type, v_req.document_id,
    jsonb_build_object('request_id', v_req.id, 'decision', p_decision,
      'decision_reason', v_req.decision_reason, 'result', v_result,
      'document_number', v_req.document_number),
    v_user.role, 'طلبات الموافقة', v_req.document_type, v_req.document_number,
    v_req.before_snapshot, v_req.after_snapshot, 'change_request');

  return to_jsonb(v_req);
end;
$$;
revoke all on function public.decide_change_request(uuid,text,text) from public, anon;
grant execute on function public.decide_change_request(uuid,text,text) to authenticated;

-- Restore a soft-deleted document (manager/admin or approve permission).
create or replace function public.restore_change_request_document(p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user public.app_users%rowtype;
  v_req public.jilco_change_requests%rowtype;
begin
  select * into v_user from public.app_users
   where id = (select auth.uid()) and status = 'active';
  if v_user.id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_req from public.jilco_change_requests
   where id = p_request_id and company_id = v_user.company_id for update;
  if v_req.id is null or v_req.action <> 'delete' or v_req.status <> 'executed' then
    raise exception 'No executed deletion to restore' using errcode = '22023';
  end if;
  if not public.can_decide_change_requests(v_req.document_type) then
    raise exception 'Only a manager can restore' using errcode = '42501';
  end if;
  if v_req.document_type = 'contract' then
    update public.contracts set
      deleted_at = null, deleted_by = null,
      status = coalesce(v_req.before_snapshot->>'status', status),
      cancelled_reason = null, updated_at = now()
    where id = v_req.document_id;
  else
    update public.invoices set deleted_at = null, deleted_by = null, updated_at = now()
    where id = v_req.document_id;
  end if;
  update public.jilco_change_requests
     set status = 'restored', updated_at = now()
   where id = v_req.id returning * into v_req;
  insert into public.activity_log(company_id, user_id, action, entity_type,
    entity_id, details, actor_role, module, entity_kind, entity_ref, source)
  values (v_user.company_id, v_user.id, 'استرجاع مستند محذوف ناعمًا',
    v_req.document_type::public.entity_type, v_req.document_id,
    jsonb_build_object('request_id', v_req.id,
      'document_number', v_req.document_number),
    v_user.role, 'طلبات الموافقة', v_req.document_type, v_req.document_number,
    'change_request');
  return to_jsonb(v_req);
end;
$$;
revoke all on function public.restore_change_request_document(uuid) from public, anon;
grant execute on function public.restore_change_request_document(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public'
         and tablename = 'jilco_change_requests') then
    alter publication supabase_realtime add table public.jilco_change_requests;
  end if;
end
$$;

commit;
