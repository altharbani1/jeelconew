-- Read-only. Compare IDs within one company. No customer names or contract contents.
with records as (
  select company_id as tenant, collection, record_id as id, data as j
  from public.jilco_realtime_data
  where collection in ('jilco_maintenance_visits','jilco_maintenance_contracts',
    'jilco_hr_employees','jilco_maintenance_assets')
), links as (
  select v.tenant, v.j->>'contractId' contract_ref, c.id contract_id,
    c.j->>'customerId' client_ref, cust.id client_id,
    v.j->>'technicianId' employee_ref, emp.id employee_id,
    v.j->>'assetId' asset_ref, lift.id asset_id,
    r.number reservation, v.j->>'status' status,
    v.j->>'recurrenceKey' recurrence, v.j->>'sequenceNumber' seq
  from records v
  left join records c on c.tenant=v.tenant and c.collection='jilco_maintenance_contracts'
    and c.id=v.j->>'contractId'
  left join public.customers cust on cust.company_id=v.tenant
    and coalesce(nullif(cust.legacy_id,''),cust.id::text)=c.j->>'customerId'
  left join records emp on emp.tenant=v.tenant and emp.collection='jilco_hr_employees'
    and emp.id=v.j->>'technicianId'
  left join records lift on lift.tenant=v.tenant and lift.collection='jilco_maintenance_assets'
    and lift.id=v.j->>'assetId'
  left join public.maintenance_number_reservations r on r.company_id=v.tenant
    and r.draft_id=v.j->>'contractId'
  where v.collection='jilco_maintenance_visits'
)
select left(md5(contract_ref),7) as reference_tag,
  case when contract_id is null then 'missing_contract'
       when client_id is null then 'missing_customer' else 'matched' end as relation,
  count(*) as visits, count(reservation) as reserved, count(employee_ref) as assigned,
  count(employee_id) as linked_staff, count(asset_ref) as asset_refs, count(asset_id) as linked_assets,
  count(*) filter(where status='completed') as completed,
  count(*) filter(where recurrence=contract_ref||':'||seq) as scheduled_by_sequence
from links
group by tenant,contract_ref,contract_id,client_id
order by relation,reference_tag;
