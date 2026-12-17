-- Rollback for production project lloisgcoberpynrqzyji only.
-- Precondition verified before the forward migration: the old recursive
-- tenant policy and app_users_self_read were absent; field_isolation already
-- had the exact definition recreated by the forward migration.
-- This script removes only the one policy added by the forward migration.
begin;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'app_users'
      and policyname = 'app_users_self_read'
      and cmd = 'SELECT'
  ) then
    raise exception 'Expected app_users_self_read from migration 20261217120000; refusing rollback';
  end if;
end;
$$;

drop policy app_users_self_read on public.app_users;

commit;
