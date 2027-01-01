-- Proposed E2E operations fixes (2027-01-02). NOT applied by this change;
-- review and apply through the normal migration path.
--
-- 1) Year boundary: open the 2027 accounting period for every company so
--    subcontract voucher payments dated in 2027 can post. Existing
--    periods (including a closed 2027 period) are left untouched.
alter table public.accounting_periods disable trigger accounting_write_guard;
insert into public.accounting_periods (id, company_id, period_start, period_end, status)
select 'period-2027-' || c.id::text, c.id, date '2027-01-01', date '2027-12-31', 'open'
from public.companies c
where not exists (
  select 1 from public.accounting_periods p
  where p.company_id = c.id
    and p.period_start <= date '2027-12-31' and p.period_end >= date '2027-01-01'
)
on conflict do nothing;
alter table public.accounting_periods enable trigger accounting_write_guard;

-- 2) HR policies: respect account activity and custom permissions.
--    Select: active admin/manager/accountant whose custom permissions
--    (when set) include view_hr. Write: active admin/manager likewise.
drop policy if exists hr_realtime_role_select on public.jilco_realtime_data;
create policy hr_realtime_role_select
on public.jilco_realtime_data as restrictive for select to authenticated
using (
  collection not like 'jilco\_hr\_%' escape '\'
  or exists (
    select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.company_id = jilco_realtime_data.company_id
      and au.status = 'active'
      and au.role in ('admin', 'manager', 'accountant')
      and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions))
  )
);
drop policy if exists hr_realtime_role_insert on public.jilco_realtime_data;
create policy hr_realtime_role_insert
on public.jilco_realtime_data as restrictive for insert to authenticated
with check (
  collection not like 'jilco\_hr\_%' escape '\'
  or exists (
    select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.company_id = jilco_realtime_data.company_id
      and au.status = 'active'
      and au.role in ('admin', 'manager')
      and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions))
  )
);
drop policy if exists hr_realtime_role_update on public.jilco_realtime_data;
create policy hr_realtime_role_update
on public.jilco_realtime_data as restrictive for update to authenticated
using (
  collection not like 'jilco\_hr\_%' escape '\'
  or exists (
    select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.company_id = jilco_realtime_data.company_id
      and au.status = 'active'
      and au.role in ('admin', 'manager')
      and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions))
  )
)
with check (
  collection not like 'jilco\_hr\_%' escape '\'
  or exists (
    select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.company_id = jilco_realtime_data.company_id
      and au.status = 'active'
      and au.role in ('admin', 'manager')
      and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions))
  )
);
drop policy if exists hr_realtime_role_delete on public.jilco_realtime_data;
create policy hr_realtime_role_delete
on public.jilco_realtime_data as restrictive for delete to authenticated
using (
  collection not like 'jilco\_hr\_%' escape '\'
  or exists (
    select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.company_id = jilco_realtime_data.company_id
      and au.status = 'active'
      and au.role in ('admin', 'manager')
      and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions))
  )
);

-- 3) Payroll approval recalculation: paid leave stays in the run and
--    fixed salary prorates for mid-month join/termination and approved
--    unpaid leave (mirrors payrollProration in lib/projectFinance.mjs).
create or replace function public.approve_hr_payroll_batch(
  p_payrolls jsonb,
  p_payments jsonb,
  p_commission_updates jsonb default '[]'::jsonb,
  p_loan_updates jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_company_id uuid;
  v_role text;
  v_item jsonb;
  v_id text;
  v_rows integer;
  v_employee jsonb;
  v_payroll jsonb;
  v_original jsonb;
  v_month text;
  v_expected numeric;
  v_payment_amount numeric;
  v_payment jsonb;
  v_salary numeric;
  v_loan numeric;
  v_commission numeric;
  v_overtime numeric;
  v_absence numeric;
  v_gosi numeric;
  v_rules jsonb;
  v_saved_payrolls jsonb := '[]'::jsonb;
  v_saved_payments jsonb := '[]'::jsonb;
  v_saved_commissions jsonb;
  v_saved_loans jsonb := '[]'::jsonb;
  v_factor numeric;
  v_month_start date;
  v_month_end date;
  v_from date;
  v_to date;
  v_unpaid_days numeric;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select au.company_id, au.role
    into v_company_id, v_role
    from public.app_users au
   where au.id = v_uid and au.status = 'active'
     and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions));

  if v_company_id is null then
    raise exception 'The current user is not assigned to a company' using errcode = '42501';
  end if;
  if coalesce(v_role, '') not in ('admin', 'manager') then
    raise exception 'Payroll approval requires admin or manager role' using errcode = '42501';
  end if;

  if jsonb_typeof(p_payrolls) is distinct from 'array'
     or jsonb_typeof(p_payments) is distinct from 'array'
     or jsonb_typeof(p_commission_updates) is distinct from 'array'
     or jsonb_typeof(p_loan_updates) is distinct from 'array' then
    raise exception 'All payroll batch arguments must be JSON arrays' using errcode = '22023';
  end if;
  if jsonb_array_length(p_payrolls) = 0
     or jsonb_array_length(p_payrolls) > 500
     or jsonb_array_length(p_payments) > 500
     or jsonb_array_length(p_commission_updates) > 2000
     or jsonb_array_length(p_loan_updates) > 2000 then
    raise exception 'Invalid payroll batch size' using errcode = '22023';
  end if;

  if jsonb_array_length(p_payments) <> jsonb_array_length(p_payrolls)
     or (select count(distinct value->>'payrollId') from jsonb_array_elements(p_payments)) <> jsonb_array_length(p_payrolls) then
    raise exception 'A unique payment is required for each payroll record' using errcode = '22023';
  end if;
  v_month := p_payrolls->0->>'month';
  perform pg_advisory_xact_lock(hashtextextended(v_company_id::text || ':hr-payroll', 0));
  v_rules := public.get_hr_payroll_rules(v_month);
  -- Keep the input snapshot stable until commissions and loan balances are updated.
  perform 1 from public.jilco_realtime_data r
   where r.company_id = v_company_id
     and r.collection in ('jilco_hr_commissions', 'jilco_hr_loans', 'jilco_hr_attendance')
     and exists (select 1 from jsonb_array_elements(p_payrolls) x
                  where x->>'employeeId' = r.data->>'employeeId')
   order by r.collection, r.record_id
   for update of r;

  for v_item in select value from jsonb_array_elements(p_payrolls) loop
    v_id := nullif(v_item->>'id', '');
    if v_id is null
       or nullif(v_item->>'employeeId', '') is null
       or coalesce(v_item->>'status', '') <> 'paid'
       or coalesce(v_item->>'month', '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
      raise exception 'Invalid payroll record' using errcode = '22023';
    end if;

    if v_item->>'month' is distinct from v_month then
      raise exception 'Payroll batch must cover one month' using errcode = '22023';
    end if;
    select data into v_employee from public.jilco_realtime_data
     where company_id = v_company_id and collection = 'jilco_hr_employees'
       and record_id = v_item->>'employeeId'
     for update;
    -- Paid leave (vacation/on_leave) stays in the run; a terminated
    -- employee is payable only for the part of the month worked.
    v_month_start := (v_month || '-01')::date;
    v_month_end := (v_month_start + interval '1 month - 1 day')::date;
    v_from := greatest(v_month_start, coalesce(nullif(v_employee->>'joinDate', '')::date, v_month_start));
    v_to := least(v_month_end, coalesce(nullif(v_employee->>'terminationDate', '')::date, v_month_end));
    if not found
       or coalesce(v_employee->>'status', '') not in ('active', 'vacation', 'on_leave', 'terminated')
       or v_from > v_to
       or (v_employee->>'status' = 'terminated' and nullif(v_employee->>'terminationDate', '') is null) then
      raise exception 'Payroll employee is not payable for this month' using errcode = '22023';
    end if;
    select coalesce(sum(greatest(0,
        least((data->>'endDate')::date, v_to) - greatest((data->>'startDate')::date, v_from) + 1)), 0)
      into v_unpaid_days
      from public.jilco_realtime_data
     where company_id = v_company_id and collection = 'jilco_hr_leaves'
       and data->>'employeeId' = v_item->>'employeeId'
       and data->>'status' = 'approved' and data->>'type' = 'unpaid';
    v_factor := greatest(0, (v_to - v_from + 1) - v_unpaid_days)
      / extract(day from v_month_end)::numeric;
    v_salary := (coalesce((v_employee->>'basicSalary')::numeric, 0)
      + coalesce((v_employee->>'housingAllowance')::numeric, 0)
      + coalesce((v_employee->>'transportAllowance')::numeric, 0)
      + coalesce((v_employee->>'otherAllowances')::numeric, 0)) * v_factor;
    select coalesce(sum((data->>'commissionAmount')::numeric), 0) into v_commission
      from public.jilco_realtime_data where company_id = v_company_id and collection = 'jilco_hr_commissions'
       and data->>'employeeId' = v_item->>'employeeId' and data->>'status' = 'approved'
       and left(coalesce(nullif(data->>'date', ''), data->>'approvalDate'), 7) <= v_month;
    select coalesce(sum(least((data->>'monthlyInstallment')::numeric, (data->>'remainingAmount')::numeric)), 0)
      into v_loan from public.jilco_realtime_data
     where company_id = v_company_id and collection = 'jilco_hr_loans'
       and data->>'employeeId' = v_item->>'employeeId' and data->>'status' = 'active'
       and data->>'startDate' <= v_month and (data->>'remainingAmount')::numeric > 0;
    select coalesce(sum(((data->>'absenceDays')::numeric
      + (data->>'delayHours')::numeric / (v_rules->>'hoursPerDay')::numeric)
      * (v_salary / nullif(v_factor, 0)) / (v_rules->>'daysPerMonth')::numeric), 0)
      into v_absence from public.jilco_realtime_data
     where company_id = v_company_id and collection = 'jilco_hr_attendance'
       and data->>'employeeId' = v_item->>'employeeId' and data->>'month' = v_month;
    select round(coalesce(sum(coalesce((data->>'overtimeHours')::numeric, 0)
      * coalesce((data->>'overtimeRate')::numeric, 0)), 0), 2) into v_overtime
      from public.jilco_realtime_data
     where company_id = v_company_id and collection = 'jilco_hr_attendance'
       and data->>'employeeId' = v_item->>'employeeId' and data->>'month' = v_month;
    v_gosi := case when (v_item->>'applyGosiDeduction')::boolean and v_employee->>'nationalIdType' = 'saudi'
      then (coalesce((v_employee->>'basicSalary')::numeric, 0) + coalesce((v_employee->>'housingAllowance')::numeric, 0))
        * v_factor * (v_rules->>'gosiRate')::numeric
      else 0 end;
    v_expected := round(v_salary + v_commission + v_overtime + (v_item->>'bonuses')::numeric
      - v_gosi - v_loan - v_absence - (v_item->>'otherDeductions')::numeric, 2);
    if not coalesce(v_expected >= 0 and v_expected < 'Infinity'::numeric
      and (v_item->>'bonuses')::numeric >= 0 and (v_item->>'otherDeductions')::numeric >= 0
      and round((v_item->>'netSalary')::numeric, 2) = v_expected, false) then
      raise exception 'Payroll inputs changed or the net salary is invalid' using errcode = '22023';
    end if;
    select value into v_payment from jsonb_array_elements(p_payments)
     where value->>'payrollId' = v_id;
    v_payment_amount := (v_payment->>'amount')::numeric;
    if not coalesce(v_payment_amount between 0 and v_expected
       and round(v_payment_amount, 2) = v_payment_amount
       and (v_expected = 0 or v_payment_amount > 0), false) then
      raise exception 'Invalid employee payment amount' using errcode = '22023';
    end if;

    v_item := v_item || jsonb_build_object(
      'paidAmount', v_payment_amount,
      'status', case when v_payment_amount = v_expected then 'paid' else 'partial' end,
      'employeeName', v_employee->>'name',
      'basicSalary', round(coalesce((v_employee->>'basicSalary')::numeric, 0) * v_factor, 2),
      'housingAllowance', round(coalesce((v_employee->>'housingAllowance')::numeric, 0) * v_factor, 2),
      'transportAllowance', round(coalesce((v_employee->>'transportAllowance')::numeric, 0) * v_factor, 2),
      'otherAllowances', round(coalesce((v_employee->>'otherAllowances')::numeric, 0) * v_factor, 2),
      'commissions', v_commission, 'overtimeAmount', v_overtime, 'gosiDeduction', v_gosi, 'loanDeduction', v_loan,
      'absenceDeduction', v_absence, 'netSalary', v_expected, 'payrollRules', v_rules
    );

    if exists (
      select 1 from public.jilco_realtime_data r
       where r.company_id = v_company_id
         and r.collection = 'jilco_hr_payrolls'
         and r.data->>'employeeId' = v_item->>'employeeId'
         and r.data->>'month' = v_item->>'month'
         and r.data->>'status' in ('paid', 'partial')
    ) then
      raise exception 'Payroll is already paid for employee % in %', v_item->>'employeeId', v_item->>'month'
        using errcode = '23505';
    end if;

    insert into public.jilco_realtime_data (company_id, collection, record_id, data, updated_at)
    values (v_company_id, 'jilco_hr_payrolls', v_id, v_item, now())
    on conflict (collection, record_id) do update
      set data = excluded.data, updated_at = excluded.updated_at
      where public.jilco_realtime_data.company_id = excluded.company_id
        and public.jilco_realtime_data.data->>'status' = 'pending'
        and public.jilco_realtime_data.data->>'employeeId' = excluded.data->>'employeeId'
        and public.jilco_realtime_data.data->>'month' = excluded.data->>'month';
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'Payroll record id % conflicts with an existing record', v_id using errcode = '23505';
    end if;
    v_saved_payrolls := v_saved_payrolls || jsonb_build_array(v_item);
  end loop;

  for v_item in select value from jsonb_array_elements(p_payments) loop
    v_id := nullif(v_item->>'id', '');
    select data into v_payroll from public.jilco_realtime_data
     where company_id = v_company_id and collection = 'jilco_hr_payrolls'
       and record_id = v_item->>'payrollId';
    if v_id is null
       or v_payroll is null
       or not exists (select 1 from jsonb_array_elements(p_payrolls) x where x->>'id' = v_item->>'payrollId')
       or v_item->>'employeeId' is distinct from v_payroll->>'employeeId'
       or (v_item->>'amount')::numeric is distinct from (v_payroll->>'paidAmount')::numeric
       or v_id <> 'EP-' || v_month || '-' || (v_payroll->>'employeeId')
       or coalesce(v_item->>'status', '') <> 'completed'
       or coalesce(v_item->>'paymentMethod', 'transfer') not in ('cash', 'transfer', 'check')
       or not exists (
         select 1 from public.jilco_realtime_data r
          where r.company_id = v_company_id
            and r.collection = 'jilco_hr_payrolls'
            and r.record_id = v_item->>'payrollId'
       ) then
      raise exception 'Invalid employee payment record' using errcode = '22023';
    end if;

    v_item := v_item || jsonb_build_object(
      'employeeName', v_payroll->>'employeeName', 'date', current_date,
      'paymentMethod', coalesce(v_item->>'paymentMethod', 'transfer'));
    insert into public.jilco_realtime_data (company_id, collection, record_id, data, updated_at)
    values (v_company_id, 'jilco_hr_payments', v_id, v_item, now())
    on conflict (collection, record_id) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'Payment record id % belongs to another company', v_id using errcode = '23505';
    end if;
    v_saved_payments := v_saved_payments || jsonb_build_array(v_item);
  end loop;

  with updated as (
    update public.jilco_realtime_data r
       set data = r.data || jsonb_build_object('status', 'paid', 'paymentDate', current_date, 'payrollId', (select x->>'id' from jsonb_array_elements(p_payrolls) x where x->>'employeeId' = r.data->>'employeeId')), updated_at = now()
     where r.company_id = v_company_id and r.collection = 'jilco_hr_commissions'
       and r.data->>'status' = 'approved' and left(coalesce(nullif(r.data->>'date', ''), r.data->>'approvalDate'), 7) <= v_month
       and exists (select 1 from jsonb_array_elements(p_payrolls) x where x->>'employeeId' = r.data->>'employeeId')
    returning r.data
  )
  select coalesce(jsonb_agg(data), '[]'::jsonb) into v_saved_commissions from updated;

  for v_original in
    select r.data || jsonb_build_object('recordId', r.record_id) from public.jilco_realtime_data r
     where r.company_id = v_company_id and r.collection = 'jilco_hr_loans'
       and r.data->>'status' = 'active' and r.data->>'startDate' <= v_month
       and (r.data->>'remainingAmount')::numeric > 0
       and exists (select 1 from jsonb_array_elements(p_payrolls) x where x->>'employeeId' = r.data->>'employeeId')
     for update
  loop
    v_expected := greatest(0, (v_original->>'remainingAmount')::numeric - (v_original->>'monthlyInstallment')::numeric);
    update public.jilco_realtime_data
       set data = data || jsonb_build_object('remainingAmount', v_expected,
         'status', case when v_expected = 0 then 'paid' else 'active' end), updated_at = now()
     where company_id = v_company_id and collection = 'jilco_hr_loans' and record_id = v_original->>'recordId'
     returning data into v_item;
    v_saved_loans := v_saved_loans || jsonb_build_array(v_item);
  end loop;
  return jsonb_build_object(
    'success', true,
    'payrollCount', jsonb_array_length(p_payrolls),
    'paymentCount', jsonb_array_length(p_payments),
    'commissionCount', jsonb_array_length(v_saved_commissions),
    'loanCount', jsonb_array_length(v_saved_loans),
    'payrolls', v_saved_payrolls,
    'payments', v_saved_payments,
    'commissionUpdates', v_saved_commissions,
    'loanUpdates', v_saved_loans
  );
end
$$;

revoke all on function public.approve_hr_payroll_batch(jsonb, jsonb, jsonb, jsonb) from public;
revoke all on function public.approve_hr_payroll_batch(jsonb, jsonb, jsonb, jsonb) from anon;
grant execute on function public.approve_hr_payroll_batch(jsonb, jsonb, jsonb, jsonb) to authenticated;
