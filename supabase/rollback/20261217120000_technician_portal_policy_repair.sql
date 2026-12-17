-- Rollback for production project lloisgcoberpynrqzyji only.
-- Precondition verified before the forward migration: the old recursive
-- tenant policy and app_users_self_read were absent. The forward migration
-- drops and recreates field_isolation with the same expression; restore that
-- exact pre-migration definition here as well.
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
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'app_users'
      and policyname = 'field_isolation'
      and cmd = 'ALL'
  ) then
    raise exception 'Expected app_users field_isolation; refusing rollback';
  end if;
end;
$$;

drop policy app_users_self_read on public.app_users;
drop policy field_isolation on public.app_users;
create policy field_isolation on public.app_users as restrictive for all to authenticated
  using ((select field_private.office()) or id = (select auth.uid()))
  with check ((select field_private.office()));

commit;
