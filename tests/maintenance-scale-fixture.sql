create role authenticated; create role anon;
create schema auth; create schema storage;
create function auth.uid() returns uuid language sql as $$
  select current_setting('request.jwt.claim.sub',true)::uuid $$;
create table app_users(id uuid primary key,company_id uuid,role text,status text,full_name text, custom_permissions text[]);
create table projects(id uuid primary key,company_id uuid,name text);
create table jilco_realtime_data(company_id uuid,collection text,record_id text,data jsonb,updated_at timestamptz,unique(collection,record_id));
create table customers(id uuid primary key,company_id uuid,legacy_id text);
create table payroll(salary int); insert into payroll values(9000);
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text,unique(bucket_id,name));
insert into storage.objects values('company','prices');
create schema user_access_private;
create function user_access_private.admin_company() returns uuid language sql stable security definer set search_path='' as $$
  select company_id from public.app_users where id=(select auth.uid()) and role='admin' and status='active' $$;
alter table storage.objects enable row level security;
alter table app_users enable row level security;
create policy "Users can access their company data" on app_users for select to authenticated
  using(company_id=(select company_id from public.app_users where id=(select auth.uid())));
create policy app_users_self_guard on app_users as restrictive for select to authenticated
  using(id=(select auth.uid()) or company_id=(select user_access_private.admin_company()));
create policy managed_admin_read on app_users for select to authenticated
  using(company_id=(select user_access_private.admin_company()));
alter table projects enable row level security;
create policy project_tenant on projects for select to authenticated
  using(company_id=(select company_id from public.app_users where id=(select auth.uid())));
alter table jilco_realtime_data enable row level security;
create policy legacy on jilco_realtime_data for all to authenticated
  using(company_id=(select company_id from public.app_users where id=(select auth.uid())))
  with check(company_id=(select company_id from public.app_users where id=(select auth.uid())));
grant usage on schema auth,storage to authenticated;
grant select,insert,update,delete on all tables in schema public,storage to authenticated;
create function public.reserve_invoice_number(y int) returns int language plpgsql security definer as $$ begin return y; end $$;
