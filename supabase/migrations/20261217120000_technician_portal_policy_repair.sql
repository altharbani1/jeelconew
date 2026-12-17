begin;

-- The initial tenant policy queried app_users from app_users itself, causing
-- recursive RLS evaluation. Keep self reads and the managed admin policy,
-- which are the current authorization paths.
drop policy if exists "Users can access their company data" on public.app_users;
drop policy if exists app_users_self_read on public.app_users;
create policy app_users_self_read on public.app_users for select to authenticated
  using (id = (select auth.uid()));

-- The portal migration is already deployed. Reconcile its restrictive policy
-- in place without replaying that migration or creating a duplicate policy.
drop policy if exists field_isolation on public.app_users;
create policy field_isolation on public.app_users as restrictive for all to authenticated
  using ((select field_private.office()) or id = (select auth.uid()))
  with check ((select field_private.office()));

commit;
