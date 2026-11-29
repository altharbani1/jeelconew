create table public.maintenance_number_reservations (
 company_id uuid not null references public.companies(id), draft_id text not null,
 contract_year integer not null, number text not null,
 primary key(company_id,draft_id)
);
alter table public.maintenance_number_reservations enable row level security;
revoke all on public.maintenance_number_reservations from public, anon, authenticated;
create or replace function public.reserve_maintenance_number_for_draft(p_year integer,p_draft_id text)
returns text language plpgsql security definer set search_path='' as $$
declare company uuid; reserved text; reserved_year integer;
begin
 select company_id into company from public.app_users where id=auth.uid();
 if company is null or nullif(btrim(p_draft_id),'') is null then raise exception 'Invalid maintenance reservation'; end if;
 perform pg_advisory_xact_lock(hashtextextended(company::text || ':' || p_draft_id,0));
 select number,contract_year into reserved,reserved_year from public.maintenance_number_reservations where company_id=company and draft_id=p_draft_id;
 if found then return reserved; end if;
 reserved := public.reserve_maintenance_number(p_year);
 insert into public.maintenance_number_reservations values(company,p_draft_id,p_year,reserved);
 return reserved;
end $$;
revoke all on function public.reserve_maintenance_number_for_draft(integer,text) from public,anon;
grant execute on function public.reserve_maintenance_number_for_draft(integer,text) to authenticated;

create or replace function public.reconcile_maintenance_visit(p_id text,p_expected jsonb,p_replacement jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare company uuid; current_data jsonb;
begin
 select company_id into company from public.app_users where id=auth.uid();
 if company is null then raise exception 'Authentication required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(company::text || ':maintenance-visit:' || p_id,0));
 select data into current_data from public.jilco_realtime_data
 where company_id=company and collection='jilco_maintenance_visits' and record_id=p_id for update;
 if found then
   if p_expected is null or current_data->>'status' is distinct from p_expected->>'status'
     or current_data->>'scheduledDate' is distinct from p_expected->>'scheduledDate'
     or coalesce(current_data->>'workOrderStatus','not_started') is distinct from coalesce(p_expected->>'workOrderStatus','not_started')
     or nullif(current_data->>'ticketId','') is not null
     or nullif(current_data->>'technicianId','') is not null
     or current_data->>'status' not in ('pending','rescheduled')
     or coalesce(current_data->>'workOrderStatus','not_started') <> 'not_started'
     or (current_data->>'scheduledDate')::date < current_date then
     raise exception 'Visit changed or work started. Refresh before rescheduling.' using errcode='40001';
   end if;
   if p_replacement is null then
     delete from public.jilco_realtime_data where company_id=company and collection='jilco_maintenance_visits' and record_id=p_id;
   else
     update public.jilco_realtime_data set data=jsonb_set(current_data,'{scheduledDate}',p_replacement->'scheduledDate'),updated_at=now()
     where company_id=company and collection='jilco_maintenance_visits' and record_id=p_id;
   end if;
 elsif p_expected is null and p_replacement is not null then
   insert into public.jilco_realtime_data(company_id,collection,record_id,data,updated_at)
   values(company,'jilco_maintenance_visits',p_id,p_replacement,now());
 elsif p_replacement is not null then
   raise exception 'Visit no longer exists. Refresh before rescheduling.' using errcode='40001';
 end if;
end $$;
revoke all on function public.reconcile_maintenance_visit(text,jsonb,jsonb) from public,anon;
grant execute on function public.reconcile_maintenance_visit(text,jsonb,jsonb) to authenticated;
