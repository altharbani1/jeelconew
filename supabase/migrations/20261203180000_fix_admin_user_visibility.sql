alter policy app_users_self_guard on public.app_users using (id = (select auth.uid()) or company_id = (select user_access_private.admin_company()));
