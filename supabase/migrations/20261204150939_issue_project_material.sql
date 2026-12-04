-- Keep direct project-issue transaction inserts behind the same active-role
-- check without changing the existing manual or purchase inventory flows.
begin;

drop policy if exists inventory_project_issue_insert on public.jilco_realtime_data;
create policy inventory_project_issue_insert
on public.jilco_realtime_data as restrictive
for insert to authenticated
with check (
  collection <> 'jilco_inventory_transactions'
  or coalesce(data->>'referenceSource', '') <> 'project'
  or (
    company_id = (select au.company_id from public.app_users au where au.id = (select auth.uid()))
    and exists (
      select 1 from public.app_users au
      where au.id = (select auth.uid())
        and au.status = 'active'
        and au.role in ('admin', 'manager')
        and (au.role = 'admin' or au.custom_permissions is null
          or au.custom_permissions @> array['view_projects', 'view_inventory']::text[])
    )
  )
);

create or replace function public.issue_project_material(
  p_project_id text,
  p_product_id text,
  p_quantity numeric,
  p_note text,
  p_transaction_id text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_company_id uuid;
  v_role text;
  v_custom_permissions text[];
  v_project jsonb;
  v_product jsonb;
  v_existing_transaction jsonb;
  v_updated_product jsonb;
  v_transaction jsonb;
  v_stock numeric;
  v_unit_cost numeric;
  v_remaining numeric;
  v_project_name text;
  v_product_name text;
  v_updated_rows integer;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(btrim(p_project_id), '') is null
     or nullif(btrim(p_product_id), '') is null
     or nullif(btrim(p_transaction_id), '') is null then
    raise exception 'Project, product, and transaction ids are required' using errcode = '22023';
  end if;
  if p_quantity is null or p_quantity::text !~ '^[0-9]+(\.[0-9]+)?$' or p_quantity <= 0 then
    raise exception 'Quantity must be a finite positive number' using errcode = '22023';
  end if;

  select au.company_id, au.role, au.custom_permissions
    into v_company_id, v_role, v_custom_permissions
  from public.app_users au
  where au.id = v_user_id and au.status = 'active';
  if v_company_id is null or v_role not in ('admin', 'manager') then
    raise exception 'Active project manager or admin role required' using errcode = '42501';
  end if;
  if v_role = 'manager' and v_custom_permissions is not null
     and not (v_custom_permissions @> array['view_projects', 'view_inventory']::text[]) then
    raise exception 'Project and inventory access required' using errcode = '42501';
  end if;

  select record.data into v_project
  from public.jilco_realtime_data record
  where record.collection = 'jilco_projects'
    and record.record_id = p_project_id
    and record.company_id = v_company_id;
  if v_project is null or jsonb_typeof(v_project) <> 'object'
     or v_project->>'id' is distinct from p_project_id then
    raise exception 'Project not found in the current company' using errcode = 'P0002';
  end if;
  v_project_name := nullif(btrim(v_project->>'name'), '');
  if v_project_name is null then
    raise exception 'Project name is required to issue materials' using errcode = '23514';
  end if;

  select record.data into v_product
  from public.jilco_realtime_data record
  where record.collection = 'jilco_supplier_products'
    and record.record_id = p_product_id
    and record.company_id = v_company_id
  for update;
  if v_product is null or jsonb_typeof(v_product) <> 'object'
     or v_product->>'id' is distinct from p_product_id then
    raise exception 'Inventory product not found in the current company' using errcode = 'P0002';
  end if;

  select record.data into v_existing_transaction
  from public.jilco_realtime_data record
  where record.collection = 'jilco_inventory_transactions'
    and record.record_id = p_transaction_id
    and record.company_id = v_company_id;
  if v_existing_transaction is not null then
    if v_existing_transaction->>'id' is distinct from p_transaction_id
       or v_existing_transaction->>'productId' is distinct from p_product_id
       or v_existing_transaction->>'referenceId' is distinct from p_project_id
       or v_existing_transaction->>'referenceSource' is distinct from 'project'
       or coalesce(v_existing_transaction->>'notes', '') is distinct from coalesce(p_note, '') then
      raise exception 'Inventory transaction id already belongs to a different issue' using errcode = '23505';
    end if;
    if coalesce(v_existing_transaction->>'quantity', '') !~ '^[0-9]+(\.[0-9]+)?$' then
      raise exception 'Inventory transaction id already belongs to a different issue' using errcode = '23505';
    end if;
    if (v_existing_transaction->>'quantity')::numeric is distinct from p_quantity then
      raise exception 'Inventory transaction id already belongs to a different issue' using errcode = '23505';
    end if;
    return jsonb_build_object('transaction', v_existing_transaction, 'product', v_product);
  end if;

  v_product_name := nullif(btrim(v_product->>'name'), '');
  if v_product_name is null then
    raise exception 'Inventory product name is required' using errcode = '23514';
  end if;
  if coalesce(v_product->>'currentQuantity', '0') !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'Inventory stock must be a finite non-negative number' using errcode = '22023';
  end if;
  v_stock := coalesce((v_product->>'currentQuantity')::numeric, 0);
  if v_stock < 0 or v_stock::text !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'Inventory stock must be a finite non-negative number' using errcode = '22023';
  end if;
  if coalesce(v_product->>'purchasePrice', '') !~ '^[0-9]+(\.[0-9]+)?$' then
    raise exception 'Product purchase price must be a finite non-negative number' using errcode = '22023';
  end if;
  v_unit_cost := (v_product->>'purchasePrice')::numeric;

  if v_stock < p_quantity then
    raise exception 'Insufficient inventory stock' using errcode = '23514';
  end if;
  if exists (
    select 1 from public.jilco_realtime_data record
    where record.collection = 'jilco_inventory_transactions'
      and record.record_id = p_transaction_id
  ) then
    raise exception 'Inventory transaction id already exists' using errcode = '23505';
  end if;

  v_remaining := v_stock - p_quantity;
  v_updated_product := jsonb_set(v_product, '{currentQuantity}', to_jsonb(v_remaining), true);
  update public.jilco_realtime_data record
  set data = v_updated_product,
      updated_at = clock_timestamp()
  where record.collection = 'jilco_supplier_products'
    and record.record_id = p_product_id
    and record.company_id = v_company_id;
  get diagnostics v_updated_rows = row_count;
  if v_updated_rows <> 1 then
    raise exception 'Inventory product could not be updated' using errcode = 'P0002';
  end if;

  v_transaction := jsonb_build_object(
    'id', p_transaction_id,
    'productId', p_product_id,
    'productName', v_product_name,
    'date', to_char((clock_timestamp() at time zone 'Asia/Riyadh')::date, 'YYYY-MM-DD'),
    'type', 'out',
    'quantity', p_quantity,
    'referenceSource', 'project',
    'referenceId', p_project_id,
    'referenceName', v_project_name,
    'notes', coalesce(p_note, ''),
    'unitCost', v_unit_cost
  );

  insert into public.jilco_realtime_data(collection, record_id, data, company_id, updated_at)
  values ('jilco_inventory_transactions', p_transaction_id, v_transaction, v_company_id, clock_timestamp());

  return jsonb_build_object('transaction', v_transaction, 'product', v_updated_product);
end;
$$;

revoke all on function public.issue_project_material(text, text, numeric, text, text) from public, anon;
grant execute on function public.issue_project_material(text, text, numeric, text, text) to authenticated;

commit;
