create or replace function user_access_private.apply_profile_change() returns trigger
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
  insert into public.app_users(id,company_id,email,full_name,role,status,custom_permissions)
    values(new.id,company,new.email,change->>'name',change->>'role',change->>'status',permissions)
    on conflict(id) do update set email=excluded.email,full_name=excluded.full_name,
      role=excluded.role,status=excluded.status,
      custom_permissions=case when change ? 'permissions' then excluded.custom_permissions else public.app_users.custom_permissions end
    where public.app_users.company_id=excluded.company_id;
  if not found then raise exception 'User not found in company'; end if;
  if change->>'role'='technician' then
    -- Auth can attach managed_profile after inserting the initial auth row.
    -- Only the first managed profile can establish a new binding here.
    if tg_op='INSERT' or (
      old.raw_app_meta_data->'managed_profile' is null and change ? 'employee'
      and not exists(select from field_private.members m where m.account=new.id)
    ) then
      perform field_private.bind_employee(company,new.id,change->>'employee');
    elsif change->>'status'='active' and not exists(
      select from field_private.members m where m.account=new.id and m.company=(select company_id from public.app_users where id=new.id)
      and field_private.active_employee(m.company,m.employee)
    ) then raise exception 'Technician must be linked'; end if;
  end if;
  return new;
end $$;
