alter table public.app_users
  add column if not exists status text not null default 'active' check (status in ('active','inactive')),
  add column if not exists custom_permissions text[];

create schema if not exists user_access_private;
revoke all on schema user_access_private from public;
grant usage on schema user_access_private to authenticated;

create function user_access_private.account_enabled() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.app_users where id = (select auth.uid()) and status = 'active') $$;
revoke all on function user_access_private.account_enabled() from public;
grant execute on function user_access_private.account_enabled() to authenticated;

do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') and c.relrowsecurity loop
    execute format('create policy managed_account_enabled on public.%I as restrictive for all to authenticated using ((select user_access_private.account_enabled())) with check ((select user_access_private.account_enabled()))',t.relname);
  end loop;
end $$;

create function user_access_private.guard_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'admin' and old.status='active' then
    if tg_op='UPDATE' then
      if new.role='admin' and new.status='active' and new.company_id=old.company_id then return new; end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended(old.company_id::text, 0));
    if not exists(select 1 from public.app_users where company_id=old.company_id and id<>old.id and role='admin' and status='active') then
      raise exception 'يجب الإبقاء على مدير نشط واحد على الأقل';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger managed_last_admin before update or delete on public.app_users
for each row execute function user_access_private.guard_admin();

-- Only the Admin API can write app_metadata. Apply its profile change in
-- the same transaction as the password/email/ban update, or roll both back.
create function user_access_private.apply_profile_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare change jsonb := new.raw_app_meta_data->'managed_profile'; company uuid; permissions text[];
begin
  if change is null then return new; end if;
  if tg_op='UPDATE' then
    if old.raw_app_meta_data->'managed_profile' is not distinct from change then return new; end if;
  end if;
  select company_id into company from public.app_users where id=(change->>'actor')::uuid and role='admin' and status='active' for share;
  if company is null then raise exception 'Active company administrator required'; end if;
  if jsonb_typeof(change->'permissions')='array' then
    permissions := array(select jsonb_array_elements_text(change->'permissions'));
  end if;
  if tg_op='INSERT' then
    insert into public.app_users(id,company_id,email,full_name,role,status,custom_permissions)
      values(new.id,company,new.email,change->>'name',change->>'role',change->>'status',permissions);
  else
    update public.app_users set email=new.email,full_name=change->>'name',role=change->>'role',
      status=change->>'status',custom_permissions=case when change ? 'permissions' then permissions else custom_permissions end
      where id=new.id and company_id=company;
    if not found then raise exception 'User not found in company'; end if;
  end if;
  return new;
end $$;
create trigger managed_profile_sync after insert or update of raw_app_meta_data on auth.users
for each row execute function user_access_private.apply_profile_change();

-- Profile administration is performed by the verified server function.
revoke insert, update, delete on public.app_users from authenticated, anon;
create function user_access_private.admin_company() returns uuid
language sql stable security definer set search_path = ''
as $$ select company_id from public.app_users where id=(select auth.uid()) and role='admin' and status='active' $$;
revoke all on function user_access_private.admin_company() from public;
grant execute on function user_access_private.admin_company() to authenticated;
create policy managed_admin_read on public.app_users for select to authenticated
using(company_id=(select user_access_private.admin_company()));
