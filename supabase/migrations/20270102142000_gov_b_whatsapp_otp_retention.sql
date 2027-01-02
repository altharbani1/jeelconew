-- Governance track B B-07/B-09/B-18: atomic WhatsApp send reservation
-- (rate limit + idempotency + mandatory log before sending), accurate OTP
-- session events, and retention pruning. Service-role only functions.
begin;

alter table public.whatsapp_document_sends
  add column if not exists idempotency_key text,
  add column if not exists document_kind text,
  add column if not exists document_reference text,
  add column if not exists pdf_sha256 text,
  add column if not exists updated_at timestamptz not null default now();

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.whatsapp_document_sends'::regclass
      and contype = 'c' and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.whatsapp_document_sends drop constraint %I', c.conname);
  end loop;
end
$$;
alter table public.whatsapp_document_sends
  add constraint whatsapp_document_sends_status_check
  check (status in ('reserved', 'sent', 'failed', 'unknown'));

create unique index if not exists whatsapp_document_sends_idempotency_key
  on public.whatsapp_document_sends (company_id, sender_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists whatsapp_document_sends_recipient_global_idx
  on public.whatsapp_document_sends (recipient_phone, created_at desc);
create index if not exists whatsapp_document_sends_company_idx
  on public.whatsapp_document_sends (company_id, created_at desc);

revoke all on public.whatsapp_document_sends from public, anon, authenticated;
grant select, insert, update on public.whatsapp_document_sends to service_role;

-- Reserve a send slot atomically: advisory locks serialize per sender,
-- per recipient (global, not per sender) and per company; the log row is
-- written BEFORE any provider call, so a crash cannot produce an
-- unlogged send. Replaying the same idempotency key returns the
-- original outcome instead of sending twice.
create or replace function public.reserve_whatsapp_document_send(
  p_company_id uuid,
  p_sender_id uuid,
  p_sender_role text,
  p_recipient_phone text,
  p_document_type text,
  p_document_number text,
  p_document_label text,
  p_document_kind text,
  p_document_reference text,
  p_pdf_sha256 text,
  p_idempotency_key text
)
returns table(result_status text, send_id uuid, provider_message_id text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_existing public.whatsapp_document_sends%rowtype;
  v_sender_count integer;
  v_recipient_count integer;
  v_company_count integer;
  v_id uuid;
begin
  if p_company_id is null or p_sender_id is null
     or coalesce(btrim(p_recipient_phone), '') = ''
     or coalesce(btrim(p_idempotency_key), '') = '' then
    return query select 'invalid'::text, null::uuid, null::text;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('wa-send-sender:' || p_sender_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('wa-send-recipient:' || p_recipient_phone, 0));
  perform pg_advisory_xact_lock(hashtextextended('wa-send-company:' || p_company_id::text, 0));

  select * into v_existing
  from public.whatsapp_document_sends
  where company_id = p_company_id and sender_id = p_sender_id
    and idempotency_key = p_idempotency_key
  for update;
  if found then
    return query select
      case v_existing.status
        when 'sent' then 'already_sent'
        when 'reserved' then 'in_progress'
        when 'unknown' then 'unknown'
        else 'already_failed'
      end,
      v_existing.id, v_existing.provider_message_id;
    return;
  end if;

  select
    count(*) filter (where sender_id = p_sender_id),
    count(*) filter (where recipient_phone = p_recipient_phone),
    count(*)
  into v_sender_count, v_recipient_count, v_company_count
  from public.whatsapp_document_sends
  where created_at >= now() - interval '1 hour'
    and status in ('reserved', 'sent', 'unknown', 'failed')
    and (sender_id = p_sender_id
         or recipient_phone = p_recipient_phone
         or company_id = p_company_id);

  if v_sender_count >= 20 or v_recipient_count >= 5 or v_company_count >= 60 then
    return query select 'rate_limited'::text, null::uuid, null::text;
    return;
  end if;

  insert into public.whatsapp_document_sends(
    company_id, sender_id, sender_role, recipient_phone, document_type,
    document_number, document_label, document_kind, document_reference,
    pdf_sha256, idempotency_key, status)
  values (
    p_company_id, p_sender_id, p_sender_role, p_recipient_phone,
    left(p_document_type, 40), left(p_document_number, 60),
    left(p_document_label, 60), left(p_document_kind, 20),
    left(p_document_reference, 200), left(p_pdf_sha256, 64),
    left(p_idempotency_key, 200), 'reserved')
  returning id into v_id;

  return query select 'reserved'::text, v_id, null::text;
end
$$;
revoke all on function public.reserve_whatsapp_document_send(uuid,uuid,text,text,text,text,text,text,text,text,text)
  from public, anon, authenticated;
grant execute on function public.reserve_whatsapp_document_send(uuid,uuid,text,text,text,text,text,text,text,text,text)
  to service_role;

create or replace function public.finish_whatsapp_document_send(
  p_send_id uuid,
  p_status text,
  p_provider_message_id text default null,
  p_error text default null
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_status not in ('sent', 'failed', 'unknown') then
    raise exception 'invalid send status';
  end if;
  update public.whatsapp_document_sends
  set status = p_status,
      provider_message_id = coalesce(p_provider_message_id, provider_message_id),
      error = left(p_error, 200),
      updated_at = now()
  where id = p_send_id and status = 'reserved';
  return found;
end
$$;
revoke all on function public.finish_whatsapp_document_send(uuid,text,text,text)
  from public, anon, authenticated;
grant execute on function public.finish_whatsapp_document_send(uuid,text,text,text)
  to service_role;

-- ---------------------------------------------------------------------------
-- B-09 OTP session events: issuing a magic-link token is not a session.
-- Record link issuance accurately; the client confirms after verifyOtp.
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.finance_login_otp_events'::regclass
      and contype = 'c' and pg_get_constraintdef(oid) ilike '%outcome%'
  loop
    execute format('alter table public.finance_login_otp_events drop constraint %I', c.conname);
  end loop;
end
$$;
alter table public.finance_login_otp_events
  add constraint finance_login_otp_events_outcome_check
  check (outcome in (
    'accepted','unregistered','rate_limited','sent','send_failed',
    'verified','invalid','expired','locked','session_created',
    'session_failed','session_link_issued','session_confirmed'));

create or replace function public.record_finance_login_otp_session_event(
  p_app_user_id uuid,
  p_phone_hash text,
  p_ip_hash text,
  p_success boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.finance_login_otp_events(
    app_user_id, phone_hash, ip_hash, event_type, outcome)
  values (
    p_app_user_id, p_phone_hash, p_ip_hash, 'session',
    case when p_success then 'session_link_issued' else 'session_failed' end);
end
$$;
revoke all on function public.record_finance_login_otp_session_event(uuid,text,text,boolean)
  from public, anon, authenticated;
grant execute on function public.record_finance_login_otp_session_event(uuid,text,text,boolean)
  to service_role;

create or replace function public.confirm_finance_login_otp_session(
  p_app_user_id uuid,
  p_phone_hash text,
  p_ip_hash text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.finance_login_otp_events(
    app_user_id, phone_hash, ip_hash, event_type, outcome)
  values (p_app_user_id, p_phone_hash, p_ip_hash, 'session', 'session_confirmed');
end
$$;
revoke all on function public.confirm_finance_login_otp_session(uuid,text,text)
  from public, anon, authenticated;
grant execute on function public.confirm_finance_login_otp_session(uuid,text,text)
  to service_role;

-- ---------------------------------------------------------------------------
-- B-18 retention pruning (schedule daily; see docs/GOVERNANCE_TRACK_B.md).
-- OTP challenges 30d after consumption/expiry, OTP events 180d,
-- WhatsApp send log 180d, audit log 5 years. Returns rows deleted.
-- ---------------------------------------------------------------------------
create or replace function public.prune_retention_logs()
returns table(area text, deleted bigint)
language plpgsql security definer set search_path = ''
as $$
declare v_n bigint;
begin
  delete from public.finance_login_otp_challenges
  where coalesce(consumed_at, expires_at) < now() - interval '30 days';
  get diagnostics v_n = row_count;
  area := 'otp_challenges'; deleted := v_n; return next;

  delete from public.finance_login_otp_events
  where created_at < now() - interval '180 days';
  get diagnostics v_n = row_count;
  area := 'otp_events'; deleted := v_n; return next;

  delete from public.whatsapp_document_sends
  where created_at < now() - interval '180 days';
  get diagnostics v_n = row_count;
  area := 'whatsapp_sends'; deleted := v_n; return next;

  delete from public.activity_log
  where created_at < now() - interval '5 years';
  get diagnostics v_n = row_count;
  area := 'activity_log'; deleted := v_n; return next;
end
$$;
revoke all on function public.prune_retention_logs() from public, anon, authenticated;
grant execute on function public.prune_retention_logs() to service_role;

commit;
