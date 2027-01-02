-- Final batch (Mohammed: one upload only).
-- 1) Logo/stamp objects live at the jilco-assets root; the company
--    select policy only matched owner or <company_id>/ folder, so
--    non-owner office users could not sign them and the company
--    profile disagreed with printed documents. Identity assets at
--    the root are readable by active office roles (they print on
--    every document anyway); writes stay company-folder only.
drop policy if exists jilco_assets_root_identity_select on storage.objects;
create policy jilco_assets_root_identity_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'jilco-assets'
    and position('/' in name) = 0
    and exists (
      select 1 from public.app_users au
      where au.id = (select auth.uid())
        and au.status = 'active'
        and au.role in ('admin','manager','accountant','sales')
    )
  );

-- 2) Company documents upload to the private app-files bucket under
--    <company_id>/documents/<uuid>.<ext>. The bucket had no permissive
--    policy at all, so any real upload was denied. Add company-scoped
--    permissive policies plus a restrictive tenant guard.
drop policy if exists app_files_company_insert on storage.objects;
create policy app_files_company_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'app-files'
    and (storage.foldername(name))[1] = (select user_access_private.current_company())::text
    and (storage.foldername(name))[2] = 'documents'
    and exists (
      select 1 from public.app_users au
      where au.id = (select auth.uid()) and au.status = 'active'
        and au.role in ('admin','manager','accountant')
    )
  );

drop policy if exists app_files_company_select on storage.objects;
create policy app_files_company_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'app-files'
    and (storage.foldername(name))[1] = (select user_access_private.current_company())::text
  );

drop policy if exists app_files_company_delete on storage.objects;
create policy app_files_company_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'app-files'
    and (storage.foldername(name))[1] = (select user_access_private.current_company())::text
    and exists (
      select 1 from public.app_users au
      where au.id = (select auth.uid()) and au.status = 'active'
        and au.role in ('admin','manager','accountant')
    )
  );

drop policy if exists app_files_tenant_guard on storage.objects;
create policy app_files_tenant_guard on storage.objects
  as restrictive for all to authenticated
  using (
    bucket_id <> 'app-files'
    or (storage.foldername(name))[1] = (select user_access_private.current_company())::text
  )
  with check (
    bucket_id <> 'app-files'
    or (storage.foldername(name))[1] = (select user_access_private.current_company())::text
  );

notify pgrst, 'reload schema';
