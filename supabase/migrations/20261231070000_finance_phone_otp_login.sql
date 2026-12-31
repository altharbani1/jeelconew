-- JEELCO Finance — WhatsApp phone OTP login (same Meta template as maintenance)
-- Phone identities are server-only; OTP codes are stored only as HMAC-SHA256.
-- No self-registration: only active app_users with known roles and email.

create table if not exists public.login_phone_identities (
  app_user_id uuid primary key references public.app_users(id) on delete cascade,
  company_id uuid not null,
  phone_normalized text not null unique check (phone_normalized ~ '^9665[0-9]{8}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists login_phone_identities_company_idx
  on public.login_phone_identities(company_id);
alter table public.login_phone_identities enable row level security;
revoke all on public.login_phone_identities from public, anon, authenticated;
grant all on public.login_phone_identities to service_role;

create table if not exists public.finance_login_otp_challenges (
  id uuid primary key,
  app_user_id uuid not null references public.app_users(id) on delete cascade,
  phone_normalized text not null check (phone_normalized ~ '^9665[0-9]{8}$'),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending_send'
    check (status in ('pending_send','sent','send_failed','verified','expired','locked','superseded')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 10),
  provider_message_id text,
  send_error_code text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  sent_at timestamptz,
  consumed_at timestamptz,
  check (expires_at > created_at)
);

create index if not exists finance_login_otp_challenges_phone_created_idx
  on public.finance_login_otp_challenges (phone_normalized, created_at desc);
create index if not exists finance_login_otp_challenges_profile_created_idx
  on public.finance_login_otp_challenges (app_user_id, created_at desc);

create table if not exists public.finance_login_otp_events (
  id uuid primary key default gen_random_uuid(),
  app_user_id uuid references public.app_users(id) on delete set null,
  challenge_id uuid references public.finance_login_otp_challenges(id) on delete set null,
  phone_hash text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
  ip_hash text check (ip_hash is null or ip_hash ~ '^[0-9a-f]{64}$'),
  event_type text not null check (event_type in (
    'request','send','verify','session'
  )),
  outcome text not null check (outcome in (
    'accepted','unregistered','rate_limited','sent','send_failed',
    'verified','invalid','expired','locked','session_created','session_failed'
  )),
  created_at timestamptz not null default now()
);

create index if not exists finance_login_otp_events_phone_created_idx
  on public.finance_login_otp_events (phone_hash, created_at desc);
create index if not exists finance_login_otp_events_ip_created_idx
  on public.finance_login_otp_events (ip_hash, created_at desc)
  where ip_hash is not null;

alter table public.finance_login_otp_challenges enable row level security;
alter table public.finance_login_otp_events enable row level security;
revoke all on public.finance_login_otp_challenges from public, anon, authenticated;
revoke all on public.finance_login_otp_events from public, anon, authenticated;
grant all on public.finance_login_otp_challenges to service_role;
grant all on public.finance_login_otp_events to service_role;

-- بدء طلب: بوابة معدل موحدة للمسجل وغير المسجل، ثم إنشاء تحدٍّ فقط
-- لحساب فعال موجود غير عميل. الاستجابة الخارجية العامة مسؤولية الدالة.
create or replace function public.begin_finance_login_otp(
  p_challenge_id uuid,
  p_phone_normalized text,
  p_code_hash text,
  p_phone_hash text,
  p_ip_hash text
)
returns table(result_status text, result_app_user_id uuid, retry_after_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app_user_id uuid;
  v_last_request timestamptz;
  v_phone_requests integer;
  v_ip_requests integer;
  v_retry integer;
begin
  if p_phone_normalized !~ '^9665[0-9]{8}$'
     or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_phone_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid otp request';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('jeelco-finance-login-otp-phone:' || p_phone_hash, 0));
  if p_ip_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended('jeelco-finance-login-otp-ip:' || p_ip_hash, 0));
  end if;

  select max(created_at), count(*) filter (
           where created_at >= now() - interval '1 hour'
         )
    into v_last_request, v_phone_requests
  from public.finance_login_otp_events
  where phone_hash = p_phone_hash
    and event_type = 'request'
    and outcome in ('accepted','unregistered');

  if p_ip_hash is not null then
    select count(*) into v_ip_requests
    from public.finance_login_otp_events
    where ip_hash = p_ip_hash
      and event_type = 'request'
      and outcome in ('accepted','unregistered')
      and created_at >= now() - interval '1 hour';
  else
    v_ip_requests := 0;
  end if;

  if v_last_request is not null
     and v_last_request > now() - interval '60 seconds' then
    v_retry := greatest(1, ceil(extract(epoch from
      (v_last_request + interval '60 seconds' - now())))::integer);
    insert into public.finance_login_otp_events(phone_hash, ip_hash, event_type, outcome)
    values (p_phone_hash, p_ip_hash, 'request', 'rate_limited');
    return query select 'rate_limited'::text as result_status, null::uuid as result_app_user_id, v_retry as retry_after_seconds;
    return;
  end if;

  if coalesce(v_phone_requests, 0) >= 5 or coalesce(v_ip_requests, 0) >= 20 then
    insert into public.finance_login_otp_events(phone_hash, ip_hash, event_type, outcome)
    values (p_phone_hash, p_ip_hash, 'request', 'rate_limited');
    return query select 'rate_limited'::text as result_status, null::uuid as result_app_user_id, 3600 as retry_after_seconds;
    return;
  end if;

  select au.id into v_app_user_id
  from public.login_phone_identities i
  join public.app_users au on au.id = i.app_user_id
  where i.phone_normalized = p_phone_normalized
    and au.status = 'active'
    and au.company_id is not null
    and au.email is not null and btrim(au.email) <> ''
    and au.role in ('admin','manager','sales','accountant','technician')
  limit 1;

  if v_app_user_id is null then
    insert into public.finance_login_otp_events(phone_hash, ip_hash, event_type, outcome)
    values (p_phone_hash, p_ip_hash, 'request', 'unregistered');
    return query select 'unregistered'::text as result_status, null::uuid as result_app_user_id, 60 as retry_after_seconds;
    return;
  end if;

  update public.finance_login_otp_challenges
  set status = 'superseded', consumed_at = now()
  where phone_normalized = p_phone_normalized
    and consumed_at is null
    and status in ('pending_send','sent');

  insert into public.finance_login_otp_challenges(
    id, app_user_id, phone_normalized, code_hash, expires_at
  ) values (
    p_challenge_id, v_app_user_id, p_phone_normalized, p_code_hash,
    now() + interval '10 minutes'
  );

  insert into public.finance_login_otp_events(
    app_user_id, challenge_id, phone_hash, ip_hash, event_type, outcome
  ) values (
    v_app_user_id, p_challenge_id, p_phone_hash, p_ip_hash, 'request', 'accepted'
  );

  return query select 'created'::text as result_status, v_app_user_id as result_app_user_id, 60 as retry_after_seconds;
end;
$$;

create or replace function public.finish_finance_login_otp_send(
  p_challenge_id uuid,
  p_success boolean,
  p_provider_message_id text,
  p_error_code text,
  p_phone_hash text,
  p_ip_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app_user_id uuid;
begin
  update public.finance_login_otp_challenges
  set status = case when p_success then 'sent' else 'send_failed' end,
      provider_message_id = case when p_success then p_provider_message_id else null end,
      send_error_code = case when p_success then null else left(coalesce(p_error_code, 'send_failed'), 80) end,
      sent_at = case when p_success then now() else sent_at end,
      consumed_at = case when p_success then consumed_at else now() end
  where id = p_challenge_id
    and status = 'pending_send'
  returning app_user_id into v_app_user_id;

  if v_app_user_id is null then return false; end if;

  insert into public.finance_login_otp_events(
    app_user_id, challenge_id, phone_hash, ip_hash, event_type, outcome
  ) values (
    v_app_user_id, p_challenge_id, p_phone_hash, p_ip_hash, 'send',
    case when p_success then 'sent' else 'send_failed' end
  );
  return true;
end;
$$;

create or replace function public.verify_finance_login_otp(
  p_phone_normalized text,
  p_code_hash text,
  p_phone_hash text,
  p_ip_hash text
)
returns table(result_status text, result_app_user_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_challenge public.finance_login_otp_challenges%rowtype;
  v_ip_failures integer := 0;
  v_profile_active boolean;
begin
  if p_phone_normalized !~ '^9665[0-9]{8}$'
     or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_phone_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid otp verify';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('jeelco-finance-login-otp-verify:' || p_phone_hash, 0));

  if p_ip_hash is not null then
    select count(*) into v_ip_failures
    from public.finance_login_otp_events
    where ip_hash = p_ip_hash
      and event_type = 'verify'
      and outcome in ('invalid','expired','locked')
      and created_at >= now() - interval '15 minutes';
    if v_ip_failures >= 20 then
      insert into public.finance_login_otp_events(phone_hash, ip_hash, event_type, outcome)
      values (p_phone_hash, p_ip_hash, 'verify', 'locked');
      return query select 'locked'::text as result_status, null::uuid as result_app_user_id;
      return;
    end if;
  end if;

  select * into v_challenge
  from public.finance_login_otp_challenges
  where phone_normalized = p_phone_normalized
    and consumed_at is null
    and status = 'sent'
  order by created_at desc
  limit 1
  for update;

  if not found then
    insert into public.finance_login_otp_events(phone_hash, ip_hash, event_type, outcome)
    values (p_phone_hash, p_ip_hash, 'verify', 'invalid');
    return query select 'invalid'::text as result_status, null::uuid as result_app_user_id;
    return;
  end if;

  if v_challenge.expires_at <= now() then
    update public.finance_login_otp_challenges
    set status = 'expired', consumed_at = now()
    where id = v_challenge.id;
    insert into public.finance_login_otp_events(
      app_user_id, challenge_id, phone_hash, ip_hash, event_type, outcome
    ) values (
      v_challenge.app_user_id, v_challenge.id, p_phone_hash, p_ip_hash,
      'verify', 'expired'
    );
    return query select 'expired'::text as result_status, null::uuid as result_app_user_id;
    return;
  end if;

  if v_challenge.attempts >= v_challenge.max_attempts then
    update public.finance_login_otp_challenges
    set status = 'locked', consumed_at = now()
    where id = v_challenge.id;
    insert into public.finance_login_otp_events(
      app_user_id, challenge_id, phone_hash, ip_hash, event_type, outcome
    ) values (
      v_challenge.app_user_id, v_challenge.id, p_phone_hash, p_ip_hash,
      'verify', 'locked'
    );
    return query select 'locked'::text as result_status, null::uuid as result_app_user_id;
    return;
  end if;

  if v_challenge.code_hash <> p_code_hash then
    update public.finance_login_otp_challenges
    set attempts = attempts + 1,
        status = case when attempts + 1 >= max_attempts then 'locked' else status end,
        consumed_at = case when attempts + 1 >= max_attempts then now() else consumed_at end
    where id = v_challenge.id;
    insert into public.finance_login_otp_events(
      app_user_id, challenge_id, phone_hash, ip_hash, event_type, outcome
    ) values (
      v_challenge.app_user_id, v_challenge.id, p_phone_hash, p_ip_hash,
      'verify',
      case when v_challenge.attempts + 1 >= v_challenge.max_attempts
        then 'locked' else 'invalid' end
    );
    return query select
      (case when v_challenge.attempts + 1 >= v_challenge.max_attempts
        then 'locked' else 'invalid' end)::text as result_status,
      null::uuid as result_app_user_id;
    return;
  end if;

  select (au.status = 'active' and au.company_id is not null
          and au.email is not null and btrim(au.email) <> ''
          and au.role in ('admin','manager','sales','accountant','technician')
          and i.phone_normalized = p_phone_normalized)
    into v_profile_active
  from public.app_users au
  join public.login_phone_identities i on i.app_user_id = au.id
  where au.id = v_challenge.app_user_id;

  update public.finance_login_otp_challenges
  set status = case when coalesce(v_profile_active, false) then 'verified' else 'locked' end,
      consumed_at = now()
  where id = v_challenge.id;

  insert into public.finance_login_otp_events(
    app_user_id, challenge_id, phone_hash, ip_hash, event_type, outcome
  ) values (
    v_challenge.app_user_id, v_challenge.id, p_phone_hash, p_ip_hash,
    'verify',
    case when coalesce(v_profile_active, false) then 'verified' else 'locked' end
  );

  if not coalesce(v_profile_active, false) then
    return query select 'locked'::text as result_status, null::uuid as result_app_user_id;
    return;
  end if;

  return query select 'verified'::text as result_status, v_challenge.app_user_id as result_app_user_id;
end;
$$;

create or replace function public.record_finance_login_otp_session_event(
  p_app_user_id uuid,
  p_phone_hash text,
  p_ip_hash text,
  p_success boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.finance_login_otp_events(
    app_user_id, phone_hash, ip_hash, event_type, outcome
  ) values (
    p_app_user_id, p_phone_hash, p_ip_hash, 'session',
    case when p_success then 'session_created' else 'session_failed' end
  );
end;
$$;

revoke all on function public.begin_finance_login_otp(uuid,text,text,text,text)
  from public, anon, authenticated;
revoke all on function public.finish_finance_login_otp_send(uuid,boolean,text,text,text,text)
  from public, anon, authenticated;
revoke all on function public.verify_finance_login_otp(text,text,text,text)
  from public, anon, authenticated;
revoke all on function public.record_finance_login_otp_session_event(uuid,text,text,boolean)
  from public, anon, authenticated;
grant execute on function public.begin_finance_login_otp(uuid,text,text,text,text)
  to service_role;
grant execute on function public.finish_finance_login_otp_send(uuid,boolean,text,text,text,text)
  to service_role;
grant execute on function public.verify_finance_login_otp(text,text,text,text)
  to service_role;
grant execute on function public.record_finance_login_otp_session_event(uuid,text,text,boolean)
  to service_role;

comment on table public.finance_login_otp_challenges is
  'تحديات دخول OTP واتساب: HMAC للرمز فقط، صلاحية 10 دقائق، كتابة خادمية فقط.';
comment on table public.finance_login_otp_events is
  'سجل إرسال وتحقق OTP دون رمز ودون رقم صريح؛ الرقم وIP بصيغة HMAC.';

-- Link Mohammed's current mobile to the unique active finance admin named محمد الشهري.
insert into public.login_phone_identities(app_user_id, company_id, phone_normalized)
select id, company_id, '966564359821'
from public.app_users
where full_name = 'محمد الشهري' and role = 'admin' and status = 'active' and company_id is not null
on conflict (app_user_id) do update
  set company_id = excluded.company_id,
      phone_normalized = excluded.phone_normalized,
      updated_at = now();

comment on table public.login_phone_identities is
  'هويات دخول جوال جيلكو المالية: خادمية فقط، رقم فريد لكل مستخدم مالية.';
