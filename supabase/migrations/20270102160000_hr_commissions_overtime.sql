-- HR fixes package A (2027-01-02): employees, commissions, overtime,
-- GOSI and HR permissions. WPS / wage-protection file is deliberately
-- NOT implemented (deferred by Mohammed); employee IBAN is data only.
--
-- Root causes fixed here:
--  * Commission amount was recomputed server-side on the VAT-inclusive
--    contract value while the client used the before-VAT basis, and the
--    collection test compared a before-VAT collected amount with the
--    VAT-inclusive value, so a fully collected contract never qualified.
--    Everything is now before VAT (contractValueBeforeVat, else
--    contractValue / 1.15).
--  * Payroll summed every approved commission and every overtime hour
--    with no collection/delivery/cancelled-contract test and no overtime
--    approval. Eligibility is now enforced in hr_payroll_expected(),
--    shared by batch approval and decide_hr_payroll(), so direct API
--    calls cannot pay an ineligible commission or unapproved overtime.
--  * Employer GOSI was a copy of the employee deduction. Saudi: employee
--    9.75%, employer 11.75% (incl. 2% occupational hazards) on
--    basic+housing capped at the contributory wage cap. Resident:
--    employer hazards 2% only, no employee deduction.
--  * HR write policies allowed only admin/manager although the
--    accountant must enter data; approval/payment stay manager-only and
--    the payroll generator can no longer approve their own run.
--  * HR hard deletes are replaced by soft delete (deletedAt/deletedBy/
--    deleteReason) audited by the existing gov_b_audit trigger.
--
-- Collection linkage limit (documented): receipts have no contract FK.
-- Collection is proven server-side from (1) paid financial claims linked
-- by contractNumber, and (2) receipt allocations to invoices whose
-- archive record carries contractNumber. When neither chain exists, the
-- commission approver (never its creator) may record an evidence
-- reference (receipt number) at approval; payroll re-checks that
-- evidenced confirmation. Cheques count only when collected/cleared.
begin;

-- ---------------------------------------------------------------------------
-- Payroll rules: defaults merged under the stored effective-month rule.
-- ---------------------------------------------------------------------------
create or replace function public.hr_default_payroll_rules()
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'gosiRate', 0.0975,               -- Saudi employee share
    'gosiEmployerRate', 0.1175,       -- Saudi employer share incl. hazards
    'gosiResidentEmployerRate', 0.02, -- resident: hazards, employer only
    'gosiWageCap', 45000,             -- contributory wage cap (basic+housing)
    'daysPerMonth', 30,
    'hoursPerDay', 8,
    'commissionCapPercent', 10,
    'overtimeMonthlyCapHours', 120,
    'overtimeMultiplier', 1.5,
    'overtimeRestDayMultiplier', 1.5)
$$;
revoke all on function public.hr_default_payroll_rules() from public, anon, authenticated;

create or replace function public.hr_rules_for(p_company uuid, p_month text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rules jsonb;
begin
  if auth.uid() is not null and not exists (
      select 1 from public.app_users
       where id = auth.uid() and company_id = p_company) then
    raise exception 'HR permission required' using errcode = '42501';
  end if;
  select data into v_rules from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_hr_payroll_rules'
     and data->>'effectiveMonth' <= p_month
     and nullif(data->>'deletedAt', '') is null
   order by data->>'effectiveMonth' desc limit 1;
  return public.hr_default_payroll_rules() || coalesce(v_rules, '{}'::jsonb);
end $$;
revoke all on function public.hr_rules_for(uuid, text) from public, anon;
grant execute on function public.hr_rules_for(uuid, text) to authenticated;

create or replace function public.get_hr_payroll_rules(p_month text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_company uuid;
begin
  select company_id into v_company from public.app_users
   where id = auth.uid() and status = 'active'
     and role in ('admin', 'manager', 'accountant')
     and (custom_permissions is null or 'view_hr' = any (custom_permissions));
  if v_company is null then
    raise exception 'HR permission required' using errcode = '42501';
  end if;
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Invalid payroll month' using errcode = '22023';
  end if;
  return public.hr_rules_for(v_company, p_month);
end $$;
revoke all on function public.get_hr_payroll_rules(text) from public, anon;
grant execute on function public.get_hr_payroll_rules(text) to authenticated;

-- Numeric JSON field or null (never raises on legacy text).
create or replace function public.hr_num(p_data jsonb, p_key text)
returns numeric language sql immutable set search_path = '' as $$
  select case when p_data->>p_key ~ '^-?[0-9]+(\.[0-9]+)?$'
              then (p_data->>p_key)::numeric end
$$;
revoke all on function public.hr_num(jsonb, text) from public, anon;
grant execute on function public.hr_num(jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Commission eligibility (before VAT everywhere).
-- ---------------------------------------------------------------------------
create or replace function public.hr_commission_basis(p_commission jsonb)
returns numeric language sql immutable set search_path = '' as $$
  select round(case
    when coalesce(public.hr_num(p_commission, 'contractValueBeforeVat'), 0) > 0
      then public.hr_num(p_commission, 'contractValueBeforeVat')
    when coalesce(public.hr_num(p_commission, 'contractValue'), 0) > 0
      then public.hr_num(p_commission, 'contractValue') / 1.15
    else 0 end, 2)
$$;
revoke all on function public.hr_commission_basis(jsonb) from public, anon;
grant execute on function public.hr_commission_basis(jsonb) to authenticated;

create or replace function public.hr_contract_status(p_company uuid, p_commission jsonb)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_status text;
begin
  select coalesce(data->>'status', data->'data'->>'status') into v_status
    from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_contracts_archive'
     and (record_id in (p_commission->>'contractId', p_commission->>'contractNumber')
          or coalesce(data->>'number', data->'data'->>'number') = p_commission->>'contractNumber')
   limit 1;
  if v_status is null and to_regclass('public.contracts') is not null then
    select status into v_status from public.contracts
     where company_id = p_company
       and (number = p_commission->>'contractNumber'
            or legacy_id in (p_commission->>'contractId', p_commission->>'contractNumber'))
     limit 1;
  end if;
  return v_status;
end $$;
revoke all on function public.hr_contract_status(uuid, jsonb) from public, anon, authenticated;

-- Collected amount BEFORE VAT from structural receipt chains.
create or replace function public.hr_collected_before_vat(p_company uuid, p_commission jsonb)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v_total numeric := 0; v_part numeric;
begin
  -- (1) Paid claims linked to the contract (claim -> receipt chain).
  select coalesce(sum(coalesce(public.hr_num(data, 'paidAmount'),
                               public.hr_num(data, 'claimAmount'), 0)), 0)
    into v_part
    from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_claims_archive'
     and data->>'contractNumber' = p_commission->>'contractNumber'
     and data->>'status' = 'paid'
     and nullif(data->>'deletedAt', '') is null
     and coalesce(data->>'archived', 'false') <> 'true';
  v_total := v_total + coalesce(v_part, 0);
  -- (2) Receipt allocations to invoices carrying the contract number.
  if to_regclass('public.receipts') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'receipts'
                    and column_name = 'allocations') then
    select coalesce(sum((a->>'amount')::numeric), 0) into v_part
      from public.receipts r
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(r.allocations) = 'array' then r.allocations else '[]'::jsonb end) a
     where r.company_id = p_company
       and coalesce(r.cheque_status, 'collected') in ('collected', 'cleared')
       and (a->>'amount') ~ '^[0-9]+(\.[0-9]+)?$'
       and exists (
         select 1 from public.jilco_realtime_data inv
          where inv.company_id = p_company
            and inv.collection = 'jilco_invoices_archive'
            and coalesce(inv.data->>'number', inv.data->'data'->>'number') = a->>'invoiceNumber'
            and coalesce(inv.data->>'contractNumber', inv.data->'data'->>'contractNumber')
                = p_commission->>'contractNumber');
    v_total := v_total + coalesce(v_part, 0);
  end if;
  return round(v_total / 1.15, 2);
end $$;
revoke all on function public.hr_collected_before_vat(uuid, jsonb) from public, anon, authenticated;

create or replace function public.hr_commission_eligible(p_company uuid, p_commission jsonb)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_trigger text := coalesce(nullif(p_commission->>'accrualTrigger', ''), 'contract');
  v_basis numeric := public.hr_commission_basis(p_commission);
  v_contract_status text;
begin
  if nullif(p_commission->>'deletedAt', '') is not null then return false; end if;
  v_contract_status := public.hr_contract_status(p_company, p_commission);
  if v_contract_status = 'cancelled' then return false; end if;
  if v_trigger = 'collection' then
    if v_basis <= 0 then return false; end if;
    if public.hr_collected_before_vat(p_company, p_commission) >= v_basis - 0.01 then
      return true;
    end if;
    -- Evidenced confirmation by the approver (never the creator).
    return nullif(p_commission->>'collectionEvidenceRef', '') is not null
       and nullif(p_commission->>'collectionConfirmedBy', '') is not null
       and p_commission->>'collectionConfirmedBy' is distinct from p_commission->>'createdBy';
  elsif v_trigger = 'delivery' then
    if v_contract_status = 'ended' then return true; end if;
    return nullif(p_commission->>'deliveryEvidenceRef', '') is not null
       and nullif(p_commission->>'deliveryConfirmedBy', '') is not null
       and p_commission->>'deliveryConfirmedBy' is distinct from p_commission->>'createdBy';
  end if;
  return true;
end $$;
revoke all on function public.hr_commission_eligible(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Canonical payroll computation shared by batch approval and
-- decide_hr_payroll(). Only eligible approved commissions and approved
-- overtime are summed; GOSI employee/employer shares are separate.
-- ---------------------------------------------------------------------------
create or replace function public.hr_payroll_expected(
  p_company uuid, p_month text, p_employee_id text,
  p_bonuses numeric, p_other_deductions numeric,
  p_apply_gosi boolean, p_gosi_override_reason text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_employee jsonb; v_rules jsonb;
  v_month_start date; v_month_end date; v_from date; v_to date;
  v_unpaid_days numeric; v_factor numeric;
  v_basic numeric; v_housing numeric; v_transport numeric; v_other numeric;
  v_salary numeric; v_commission numeric; v_commission_ids jsonb;
  v_loan numeric; v_loan_ids jsonb; v_absence numeric;
  v_overtime numeric; v_overtime_hours numeric; v_overtime_rest_hours numeric;
  v_gosi_wage numeric; v_gosi numeric; v_employer_gosi numeric;
  v_apply boolean := coalesce(p_apply_gosi, true);
begin
  v_rules := public.hr_rules_for(p_company, p_month);
  select data into v_employee from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_hr_employees'
     and record_id = p_employee_id
     and nullif(data->>'deletedAt', '') is null;
  v_month_start := (p_month || '-01')::date;
  v_month_end := (v_month_start + interval '1 month - 1 day')::date;
  v_from := greatest(v_month_start,
    coalesce(nullif(v_employee->>'joinDate', '')::date, v_month_start));
  v_to := least(v_month_end,
    coalesce(nullif(v_employee->>'terminationDate', '')::date, v_month_end));
  if v_employee is null
     or coalesce(v_employee->>'status', '') not in ('active', 'vacation', 'on_leave', 'terminated')
     or v_from > v_to
     or (v_employee->>'status' = 'terminated'
         and nullif(v_employee->>'terminationDate', '') is null) then
    raise exception 'Payroll employee is not payable for this month' using errcode = '22023';
  end if;
  if not v_apply and nullif(btrim(coalesce(p_gosi_override_reason, '')), '') is null then
    raise exception 'Disabling GOSI deduction requires a documented reason'
      using errcode = '22023';
  end if;
  select coalesce(sum(greatest(0,
      least((data->>'endDate')::date, v_to)
      - greatest((data->>'startDate')::date, v_from) + 1)), 0)
    into v_unpaid_days
    from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_hr_leaves'
     and data->>'employeeId' = p_employee_id
     and data->>'status' = 'approved' and data->>'type' = 'unpaid'
     and nullif(data->>'deletedAt', '') is null;
  v_factor := greatest(0, (v_to - v_from + 1) - v_unpaid_days)
    / extract(day from v_month_end)::numeric;
  v_basic := coalesce(public.hr_num(v_employee, 'basicSalary'), 0);
  v_housing := coalesce(public.hr_num(v_employee, 'housingAllowance'), 0);
  v_transport := coalesce(public.hr_num(v_employee, 'transportAllowance'), 0);
  v_other := coalesce(public.hr_num(v_employee, 'otherAllowances'), 0);
  v_salary := (v_basic + v_housing + v_transport + v_other) * v_factor;

  select coalesce(sum(public.hr_num(data, 'commissionAmount')), 0),
         coalesce(jsonb_agg(record_id order by record_id), '[]'::jsonb)
    into v_commission, v_commission_ids
    from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_hr_commissions'
     and data->>'employeeId' = p_employee_id and data->>'status' = 'approved'
     and left(coalesce(nullif(data->>'date', ''), data->>'approvalDate'), 7) <= p_month
     and public.hr_commission_eligible(p_company, data);

  select coalesce(sum(least(public.hr_num(data, 'monthlyInstallment'),
                            public.hr_num(data, 'remainingAmount'))), 0),
         coalesce(jsonb_agg(record_id order by record_id), '[]'::jsonb)
    into v_loan, v_loan_ids
    from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_hr_loans'
     and data->>'employeeId' = p_employee_id and data->>'status' = 'active'
     and data->>'startDate' <= p_month
     and coalesce(public.hr_num(data, 'remainingAmount'), 0) > 0
     and nullif(data->>'deletedAt', '') is null;

  select coalesce(sum((coalesce(public.hr_num(data, 'absenceDays'), 0)
      + coalesce(public.hr_num(data, 'delayHours'), 0)
        / (v_rules->>'hoursPerDay')::numeric)
      * (v_basic + v_housing + v_transport + v_other)
      / (v_rules->>'daysPerMonth')::numeric), 0)
    into v_absence
    from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_hr_attendance'
     and data->>'employeeId' = p_employee_id and data->>'month' = p_month
     and nullif(data->>'deletedAt', '') is null;

  -- Approved overtime only. Rest-day/holiday hours are separate.
  select round(coalesce(sum(
           coalesce(public.hr_num(data, 'overtimeHours'), 0)
             * coalesce(public.hr_num(data, 'overtimeRate'), 0)
           + coalesce(public.hr_num(data, 'overtimeRestDayHours'), 0)
             * coalesce(public.hr_num(data, 'overtimeRestDayRate'),
                        public.hr_num(data, 'overtimeRate'), 0)), 0), 2),
         coalesce(sum(coalesce(public.hr_num(data, 'overtimeHours'), 0)), 0),
         coalesce(sum(coalesce(public.hr_num(data, 'overtimeRestDayHours'), 0)), 0)
    into v_overtime, v_overtime_hours, v_overtime_rest_hours
    from public.jilco_realtime_data
   where company_id = p_company and collection = 'jilco_hr_attendance'
     and data->>'employeeId' = p_employee_id and data->>'month' = p_month
     and data->>'overtimeStatus' = 'approved'
     and nullif(data->>'deletedAt', '') is null;

  v_gosi_wage := least(v_basic + v_housing,
                       coalesce((v_rules->>'gosiWageCap')::numeric, 45000)) * v_factor;
  if not v_apply then
    v_gosi := 0; v_employer_gosi := 0;
  elsif v_employee->>'nationalIdType' = 'saudi' then
    v_gosi := round(v_gosi_wage * (v_rules->>'gosiRate')::numeric, 2);
    v_employer_gosi := round(v_gosi_wage * (v_rules->>'gosiEmployerRate')::numeric, 2);
  else
    v_gosi := 0;
    v_employer_gosi := round(v_gosi_wage
      * (v_rules->>'gosiResidentEmployerRate')::numeric, 2);
  end if;

  return jsonb_build_object(
    'employeeName', v_employee->>'name',
    'basicSalary', round(v_basic * v_factor, 2),
    'housingAllowance', round(v_housing * v_factor, 2),
    'transportAllowance', round(v_transport * v_factor, 2),
    'otherAllowances', round(v_other * v_factor, 2),
    'commissions', round(v_commission, 2),
    'commissionIds', v_commission_ids,
    'overtimeAmount', v_overtime,
    'overtimeHours', v_overtime_hours,
    'overtimeRestDayHours', v_overtime_rest_hours,
    'gosiDeduction', v_gosi,
    'employerGosiAmount', v_employer_gosi,
    'gosiWage', round(v_gosi_wage, 2),
    'applyGosiDeduction', v_apply,
    'gosiOverrideReason', case when v_apply then null else p_gosi_override_reason end,
    'loanDeduction', round(v_loan, 2),
    'loanIds', v_loan_ids,
    'absenceDeduction', round(v_absence, 2),
    'bonuses', coalesce(p_bonuses, 0),
    'otherDeductions', coalesce(p_other_deductions, 0),
    'netSalary', round(v_salary + v_commission + v_overtime
      + coalesce(p_bonuses, 0) - v_gosi - v_loan - v_absence
      - coalesce(p_other_deductions, 0), 2),
    'payrollRules', v_rules);
end $$;
revoke all on function public.hr_payroll_expected(uuid, text, text, numeric, numeric, boolean, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Write guards. Direct API writes cannot approve their own commission /
-- overtime, exceed caps, duplicate employee+contract commissions or
-- employee phone/ID, or hard-delete HR records.
-- ---------------------------------------------------------------------------
create or replace function public.validate_hr_variable_pay()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.collection = 'jilco_hr_commissions'
     and old.data->>'status' = 'paid' then
    raise exception 'Paid commission cannot be changed' using errcode = '23514';
  end if;
  -- Amount/rate derivation and approval separation live in
  -- guard_hr_fixes() below (runs after this trigger alphabetically).
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function public.guard_hr_fixes()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_rules jsonb;
  v_basis numeric; v_pct numeric; v_cap numeric;
  v_employee jsonb; v_derived numeric; v_derived_rest numeric;
  v_hours numeric; v_rest_hours numeric; v_rate numeric;
  v_phone text; v_national text; v_iban text;
  v_changed boolean;
begin
  if tg_op = 'DELETE' then
    if old.collection like 'jilco\_hr\_%' escape '\'
       and current_user in ('authenticated', 'anon') then
      raise exception 'HR records are soft-deleted only (deletedAt with reason)'
        using errcode = '23503';
    end if;
    return old;
  end if;
  if new.collection not like 'jilco\_hr\_%' escape '\' then
    return new;
  end if;
  if current_user not in ('authenticated', 'anon') then
    return new; -- server RPCs (security definer) already enforce rules
  end if;

  -- Soft-delete stamp integrity.
  if nullif(new.data->>'deletedAt', '') is not null
     and (tg_op = 'INSERT' or nullif(old.data->>'deletedAt', '') is null) then
    if nullif(btrim(coalesce(new.data->>'deleteReason', '')), '') is null then
      raise exception 'Soft delete requires a reason' using errcode = '22023';
    end if;
    new.data := new.data || jsonb_build_object('deletedBy', v_uid::text);
  end if;

  if new.collection = 'jilco_hr_employees' then
    if nullif(btrim(coalesce(new.data->>'name', '')), '') is null then
      raise exception 'Employee name is required' using errcode = '22023';
    end if;
    v_phone := regexp_replace(coalesce(new.data->>'phone', ''), '[^0-9]', '', 'g');
    v_national := regexp_replace(coalesce(new.data->>'nationalId', ''), '[^0-9]', '', 'g');
    v_iban := upper(regexp_replace(coalesce(new.data->>'iban', ''), '\s', '', 'g'));
    -- Format/duplicate checks apply on insert or when the field changes,
    -- so legacy rows are flagged in the UI instead of silently rewritten
    -- or blocking unrelated edits.
    if tg_op = 'INSERT' or v_phone is distinct from
         regexp_replace(coalesce(old.data->>'phone', ''), '[^0-9]', '', 'g') then
      if v_phone <> '' and v_phone !~ '^05[0-9]{8}$' then
        raise exception 'Employee phone must be 05xxxxxxxx' using errcode = '22023';
      end if;
      if v_phone <> '' and exists (
        select 1 from public.jilco_realtime_data r
         where r.company_id = new.company_id and r.collection = 'jilco_hr_employees'
           and r.record_id <> new.record_id
           and nullif(r.data->>'deletedAt', '') is null
           and regexp_replace(coalesce(r.data->>'phone', ''), '[^0-9]', '', 'g') = v_phone) then
        raise exception 'Employee phone already registered' using errcode = '23505';
      end if;
    end if;
    if tg_op = 'INSERT' or v_national is distinct from
         regexp_replace(coalesce(old.data->>'nationalId', ''), '[^0-9]', '', 'g') then
      if v_national <> '' and v_national !~ '^[0-9]{10}$' then
        raise exception 'Employee national ID / iqama must be 10 digits'
          using errcode = '22023';
      end if;
      if v_national <> '' and exists (
        select 1 from public.jilco_realtime_data r
         where r.company_id = new.company_id and r.collection = 'jilco_hr_employees'
           and r.record_id <> new.record_id
           and nullif(r.data->>'deletedAt', '') is null
           and regexp_replace(coalesce(r.data->>'nationalId', ''), '[^0-9]', '', 'g')
               = v_national) then
        raise exception 'Employee national ID already registered' using errcode = '23505';
      end if;
    end if;
    if v_iban <> '' and v_iban !~ '^SA[0-9]{22}$' then
      raise exception 'Employee IBAN must be SA followed by 22 digits'
        using errcode = '22023';
    end if;
    if v_iban <> '' then
      new.data := jsonb_set(new.data, '{iban}', to_jsonb(v_iban));
    end if;
    if coalesce(public.hr_num(new.data, 'basicSalary'), 0) < 0
       or coalesce(public.hr_num(new.data, 'housingAllowance'), 0) < 0
       or coalesce(public.hr_num(new.data, 'transportAllowance'), 0) < 0
       or coalesce(public.hr_num(new.data, 'otherAllowances'), 0) < 0 then
      raise exception 'Employee salary and allowances cannot be negative'
        using errcode = '22023';
    end if;
    v_changed := tg_op = 'INSERT'
      or public.hr_num(new.data, 'basicSalary')
         is distinct from public.hr_num(old.data, 'basicSalary');
    -- Explicit zero needs a reason; a missing legacy field is a
    -- data-quality alert in the UI, not a hard block.
    if v_changed and new.data ? 'basicSalary'
       and coalesce(public.hr_num(new.data, 'basicSalary'), 0) = 0
       and coalesce(new.data->>'status', 'active') <> 'terminated'
       and nullif(btrim(coalesce(new.data->>'zeroSalaryReason', '')), '') is null then
      raise exception 'Zero basic salary requires an explicit reason'
        using errcode = '22023';
    end if;
    v_changed := tg_op = 'INSERT'
      or public.hr_num(new.data, 'otherAllowances')
         is distinct from public.hr_num(old.data, 'otherAllowances');
    if v_changed and coalesce(public.hr_num(new.data, 'otherAllowances'), 0) > 0
       and nullif(btrim(coalesce(new.data->>'otherAllowancesNote', '')), '') is null then
      raise exception 'Other allowances require an explanation note'
        using errcode = '22023';
    end if;
    if nullif(new.data->>'managerId', '') is not null and (
         new.data->>'managerId' = new.record_id or not exists (
           select 1 from public.jilco_realtime_data r
            where r.company_id = new.company_id
              and r.collection = 'jilco_hr_employees'
              and r.record_id = new.data->>'managerId')) then
      raise exception 'Direct manager employee not found' using errcode = '23503';
    end if;
    if nullif(new.data->>'linkedUserId', '') is not null and not exists (
        select 1 from public.app_users au
         where au.company_id = new.company_id
           and au.id::text = new.data->>'linkedUserId') then
      raise exception 'Linked login user not found in this company'
        using errcode = '23503';
    end if;
    -- Expiry dates, when present, must be real ISO dates.
    if exists (select 1 from unnest(array['iqamaExpiry','passportExpiry',
          'contractEndDate','probationEndDate','birthDate']) k
        where nullif(new.data->>k, '') is not null
          and new.data->>k !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$') then
      raise exception 'Employee expiry/birth dates must be YYYY-MM-DD'
        using errcode = '22023';
    end if;

  elsif new.collection = 'jilco_hr_commissions' then
    if tg_op = 'INSERT' then
      if coalesce(new.data->>'status', 'pending') <> 'pending' then
        raise exception 'Commissions start pending and are approved separately'
          using errcode = '23514';
      end if;
      new.data := new.data || jsonb_build_object(
        'status', 'pending', 'createdBy', v_uid::text,
        'createdAt', now()::text);
      new.data := new.data - 'approvedBy' - 'approvedByName' - 'approvalDate'
        - 'collectionConfirmedBy' - 'collectionEvidenceRef'
        - 'deliveryConfirmedBy' - 'deliveryEvidenceRef';
    else
      if old.data->>'status' = 'approved' and (
           new.data->>'employeeId' is distinct from old.data->>'employeeId'
           or new.data->>'contractNumber' is distinct from old.data->>'contractNumber'
           or public.hr_num(new.data, 'commissionPercentage')
              is distinct from public.hr_num(old.data, 'commissionPercentage')
           or public.hr_num(new.data, 'contractValue')
              is distinct from public.hr_num(old.data, 'contractValue')) then
        raise exception 'Approved commission terms cannot be edited; reject and recreate'
          using errcode = '23514';
      end if;
      if new.data->>'status' is distinct from old.data->>'status' then
        raise exception 'Use decide_hr_commission to approve or reject a commission'
          using errcode = '42501';
      end if;
      new.data := jsonb_set(new.data, '{createdBy}',
        to_jsonb(coalesce(old.data->>'createdBy', v_uid::text)));
      new.data := new.data || jsonb_build_object('editedBy', v_uid::text);
    end if;
    if nullif(btrim(coalesce(new.data->>'contractNumber', '')), '') is null then
      raise exception 'Commission contract number is required' using errcode = '22023';
    end if;
    if not exists (select 1 from public.jilco_realtime_data r
        where r.company_id = new.company_id and r.collection = 'jilco_hr_employees'
          and r.record_id = new.data->>'employeeId'
          and nullif(r.data->>'deletedAt', '') is null) then
      raise exception 'Commission employee not found' using errcode = '23503';
    end if;
    if exists (select 1 from public.jilco_realtime_data r
        where r.company_id = new.company_id and r.collection = 'jilco_hr_commissions'
          and r.record_id <> new.record_id
          and r.data->>'employeeId' = new.data->>'employeeId'
          and r.data->>'contractNumber' = new.data->>'contractNumber'
          and coalesce(r.data->>'status', 'pending') <> 'rejected'
          and nullif(r.data->>'deletedAt', '') is null) then
      raise exception 'Duplicate commission for employee and contract'
        using errcode = '23505';
    end if;
    v_basis := public.hr_commission_basis(new.data);
    v_pct := public.hr_num(new.data, 'commissionPercentage');
    v_rules := public.hr_rules_for(new.company_id,
      coalesce(nullif(left(new.data->>'date', 7), ''), to_char(current_date, 'YYYY-MM')));
    v_cap := coalesce((v_rules->>'commissionCapPercent')::numeric, 10);
    if not coalesce(v_basis > 0 and v_pct > 0 and v_pct <= v_cap
        and new.data->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false) then
      raise exception 'Commission percentage must be above 0 and at most the cap (% percent) on the before-VAT value', v_cap
        using errcode = '23514';
    end if;
    new.data := new.data || jsonb_build_object(
      'contractValueBeforeVat', v_basis,
      'commissionAmount', round(v_basis * v_pct / 100, 2),
      'accrualTrigger', coalesce(nullif(new.data->>'accrualTrigger', ''), 'contract'));

  elsif new.collection = 'jilco_hr_attendance' then
    v_hours := coalesce(public.hr_num(new.data, 'overtimeHours'), 0);
    v_rest_hours := coalesce(public.hr_num(new.data, 'overtimeRestDayHours'), 0);
    if v_hours < 0 or v_rest_hours < 0 then
      raise exception 'Overtime hours cannot be negative' using errcode = '23514';
    end if;
    v_rules := public.hr_rules_for(new.company_id,
      coalesce(nullif(new.data->>'month', ''), to_char(current_date, 'YYYY-MM')));
    v_cap := coalesce((v_rules->>'overtimeMonthlyCapHours')::numeric, 120);
    if v_hours + v_rest_hours > v_cap then
      raise exception 'Overtime exceeds the monthly cap of % hours', v_cap
        using errcode = '23514';
    end if;
    select data into v_employee from public.jilco_realtime_data
     where company_id = new.company_id and collection = 'jilco_hr_employees'
       and record_id = new.data->>'employeeId';
    v_derived := round(coalesce(public.hr_num(v_employee, 'basicSalary'), 0)
      / (v_rules->>'daysPerMonth')::numeric
      / (v_rules->>'hoursPerDay')::numeric
      * (v_rules->>'overtimeMultiplier')::numeric, 2);
    v_derived_rest := round(coalesce(public.hr_num(v_employee, 'basicSalary'), 0)
      / (v_rules->>'daysPerMonth')::numeric
      / (v_rules->>'hoursPerDay')::numeric
      * (v_rules->>'overtimeRestDayMultiplier')::numeric, 2);
    v_rate := public.hr_num(new.data, 'overtimeRate');
    if v_hours + v_rest_hours > 0 then
      if v_rate is null or v_rate = 0 then
        v_rate := v_derived;
      elsif abs(v_rate - v_derived) > 0.01
         and nullif(btrim(coalesce(new.data->>'overtimeRateOverrideReason', '')), '')
             is null then
        raise exception 'Overtime rate differs from the derived 150 percent rate; a documented reason is required'
          using errcode = '23514';
      end if;
      new.data := new.data || jsonb_build_object(
        'overtimeRate', v_rate,
        'overtimeRestDayRate', coalesce(
          nullif(public.hr_num(new.data, 'overtimeRestDayRate'), 0), v_derived_rest),
        'overtimeDerivedRate', v_derived);
    end if;
    -- Any direct write that creates/changes overtime returns it to
    -- pending; approval is a separate manager RPC by another person.
    v_changed := tg_op = 'INSERT'
      or coalesce(public.hr_num(new.data, 'overtimeHours'), 0)
         is distinct from coalesce(public.hr_num(old.data, 'overtimeHours'), 0)
      or coalesce(public.hr_num(new.data, 'overtimeRestDayHours'), 0)
         is distinct from coalesce(public.hr_num(old.data, 'overtimeRestDayHours'), 0)
      or public.hr_num(new.data, 'overtimeRate')
         is distinct from public.hr_num(old.data, 'overtimeRate');
    if v_hours + v_rest_hours = 0 then
      new.data := new.data || jsonb_build_object('overtimeStatus', 'none');
    elsif v_changed then
      new.data := new.data || jsonb_build_object(
        'overtimeStatus', 'pending', 'overtimeEnteredBy', v_uid::text)
        - 'overtimeApprovedBy' - 'overtimeApprovedAt';
    elsif new.data->>'overtimeStatus' is distinct from old.data->>'overtimeStatus' then
      raise exception 'Use decide_hr_overtime to approve or reject overtime'
        using errcode = '42501';
    end if;

  elsif new.collection = 'jilco_hr_payroll_rules' then
    v_rules := public.hr_default_payroll_rules() || new.data;
    if not coalesce(
        new.data->>'effectiveMonth' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
        and (v_rules->>'gosiRate')::numeric between 0 and 1
        and (v_rules->>'gosiEmployerRate')::numeric between 0 and 1
        and (v_rules->>'gosiResidentEmployerRate')::numeric between 0 and 1
        and (v_rules->>'gosiWageCap')::numeric > 0
        and (v_rules->>'commissionCapPercent')::numeric between 0 and 100
        and (v_rules->>'overtimeMonthlyCapHours')::numeric between 0 and 744
        and (v_rules->>'overtimeMultiplier')::numeric between 1 and 5
        and (v_rules->>'overtimeRestDayMultiplier')::numeric between 1 and 5
        and (v_rules->>'daysPerMonth')::numeric between 1 and 31
        and (v_rules->>'hoursPerDay')::numeric between 1 and 24, false) then
      raise exception 'Invalid payroll rules' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_hr_fixes() from public, anon, authenticated;
drop trigger if exists zz_guard_hr_fixes on public.jilco_realtime_data;
create trigger zz_guard_hr_fixes
before insert or update or delete on public.jilco_realtime_data
for each row execute function public.guard_hr_fixes();

-- ---------------------------------------------------------------------------
-- Separate approvals: commission and overtime approver != creator/enterer.
-- ---------------------------------------------------------------------------
create or replace function public.decide_hr_commission(
  p_commission_id text, p_decision text, p_evidence_ref text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid; v_name text; v_commission jsonb;
begin
  select company_id, full_name into v_company, v_name from public.app_users
   where id = auth.uid() and status = 'active' and role in ('admin', 'manager')
     and (custom_permissions is null or 'view_hr' = any (custom_permissions));
  if v_company is null then
    raise exception 'Commission approval requires admin or manager' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid commission decision' using errcode = '22023';
  end if;
  select data into v_commission from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_commissions'
     and record_id = p_commission_id for update;
  if v_commission is null or coalesce(v_commission->>'status', '') <> 'pending'
     or nullif(v_commission->>'deletedAt', '') is not null then
    raise exception 'Commission is no longer pending' using errcode = '23514';
  end if;
  if nullif(v_commission->>'createdBy', '') is not null
     and v_commission->>'createdBy' = auth.uid()::text then
    raise exception 'Commission creator cannot approve their own commission'
      using errcode = '42501';
  end if;
  if p_decision = 'approved' then
    if public.hr_contract_status(v_company, v_commission) = 'cancelled' then
      raise exception 'Commission contract is cancelled' using errcode = '23514';
    end if;
    v_commission := v_commission || jsonb_build_object(
      'status', 'approved', 'approvalDate', current_date::text,
      'approvedBy', auth.uid()::text, 'approvedByName', coalesce(v_name, ''));
    if nullif(btrim(coalesce(p_evidence_ref, '')), '') is not null then
      if coalesce(v_commission->>'accrualTrigger', 'contract') = 'collection' then
        v_commission := v_commission || jsonb_build_object(
          'collectionEvidenceRef', btrim(p_evidence_ref),
          'collectionConfirmedBy', auth.uid()::text,
          'collectionConfirmedAt', now()::text);
      elsif v_commission->>'accrualTrigger' = 'delivery' then
        v_commission := v_commission || jsonb_build_object(
          'deliveryEvidenceRef', btrim(p_evidence_ref),
          'deliveryConfirmedBy', auth.uid()::text,
          'deliveryConfirmedAt', now()::text);
      end if;
    end if;
  else
    v_commission := v_commission || jsonb_build_object(
      'status', 'rejected', 'rejectedBy', auth.uid()::text,
      'rejectedByName', coalesce(v_name, ''), 'rejectedAt', now()::text);
  end if;
  update public.jilco_realtime_data set data = v_commission, updated_at = now()
   where company_id = v_company and collection = 'jilco_hr_commissions'
     and record_id = p_commission_id;
  return v_commission;
end $$;
revoke all on function public.decide_hr_commission(text, text, text) from public, anon;
grant execute on function public.decide_hr_commission(text, text, text) to authenticated;

create or replace function public.decide_hr_overtime(
  p_attendance_id text, p_decision text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_company uuid; v_name text; v_record jsonb;
begin
  select company_id, full_name into v_company, v_name from public.app_users
   where id = auth.uid() and status = 'active' and role in ('admin', 'manager')
     and (custom_permissions is null or 'view_hr' = any (custom_permissions));
  if v_company is null then
    raise exception 'Overtime approval requires admin or manager' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected')
     or (p_decision = 'rejected'
         and nullif(btrim(coalesce(p_reason, '')), '') is null) then
    raise exception 'Invalid overtime decision' using errcode = '22023';
  end if;
  select data into v_record from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_attendance'
     and record_id = p_attendance_id for update;
  if v_record is null or coalesce(v_record->>'overtimeStatus', '') <> 'pending' then
    raise exception 'Overtime is no longer pending' using errcode = '23514';
  end if;
  if nullif(v_record->>'overtimeEnteredBy', '') is not null
     and v_record->>'overtimeEnteredBy' = auth.uid()::text then
    raise exception 'Overtime enterer cannot approve their own overtime'
      using errcode = '42501';
  end if;
  v_record := v_record || jsonb_build_object(
    'overtimeStatus', p_decision,
    'overtimeApprovedBy', auth.uid()::text,
    'overtimeApprovedByName', coalesce(v_name, ''),
    'overtimeApprovedAt', now()::text,
    'overtimeDecisionReason', coalesce(p_reason, ''));
  update public.jilco_realtime_data set data = v_record, updated_at = now()
   where company_id = v_company and collection = 'jilco_hr_attendance'
     and record_id = p_attendance_id;
  return v_record;
end $$;
revoke all on function public.decide_hr_overtime(text, text, text) from public, anon;
grant execute on function public.decide_hr_overtime(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Pending payroll: generator is stamped server-side and preserved when
-- the approver re-saves; accountant may generate, manager approves.
-- ---------------------------------------------------------------------------
create or replace function public.save_pending_hr_payroll(p_payroll jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid; v_name text;
  v_id text := nullif(p_payroll->>'id', '');
  v_existing jsonb; v_saved jsonb;
begin
  select au.company_id, au.full_name into v_company, v_name
    from public.app_users au
   where au.id = auth.uid() and au.status = 'active'
     and au.role in ('admin', 'manager', 'accountant')
     and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions));
  if v_company is null then
    raise exception 'HR permission required' using errcode = '42501';
  end if;
  if v_id is null or nullif(p_payroll->>'employeeId', '') is null
     or coalesce(p_payroll->>'month', '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     or coalesce(public.hr_num(p_payroll, 'netSalary'), -1) < 0 then
    raise exception 'Invalid pending payroll' using errcode = '22023';
  end if;
  if not exists (select 1 from public.jilco_realtime_data r
      where r.company_id = v_company and r.collection = 'jilco_hr_employees'
        and r.record_id = p_payroll->>'employeeId') then
    raise exception 'Payroll employee not found' using errcode = '23503';
  end if;
  if exists (select 1 from public.jilco_realtime_data r
      where r.company_id = v_company and r.collection = 'jilco_hr_payrolls'
        and r.record_id <> v_id
        and r.data->>'employeeId' = p_payroll->>'employeeId'
        and r.data->>'month' = p_payroll->>'month'
        and coalesce(r.data->>'status', '') in ('approved', 'partial', 'paid')
        and nullif(r.data->>'deletedAt', '') is null) then
    raise exception 'Payroll already approved or paid for this employee and month'
      using errcode = '23514';
  end if;
  select data into v_existing from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_payrolls'
     and record_id = v_id for update;
  v_saved := p_payroll || jsonb_build_object(
    'status', 'pending',
    'generatedBy', coalesce(nullif(v_existing->>'generatedBy', ''), auth.uid()::text),
    'generatedByName', coalesce(nullif(v_existing->>'generatedByName', ''),
                                coalesce(v_name, '')),
    'generatedAt', coalesce(nullif(v_existing->>'generatedAt', ''), now()::text));
  insert into public.jilco_realtime_data (company_id, collection, record_id, data, updated_at)
  values (v_company, 'jilco_hr_payrolls', v_id, v_saved, now())
  on conflict (company_id, collection, record_id) do update
    set data = excluded.data, updated_at = now()
    where public.jilco_realtime_data.company_id = v_company
      and coalesce(public.jilco_realtime_data.data->>'status', 'pending')
          in ('pending', 'rejected');
  if not found then
    raise exception 'Payroll is no longer pending' using errcode = '23514';
  end if;
  return v_saved;
end $$;
revoke all on function public.save_pending_hr_payroll(jsonb) from public, anon;
grant execute on function public.save_pending_hr_payroll(jsonb) to authenticated;

-- Decide a pending run: manager only, generator cannot approve, amounts
-- are recalculated server-side (eligible commissions / approved overtime
-- / GOSI shares) and must match the generated run.
create or replace function public.decide_hr_payroll(
  p_payroll_ids text[], p_decision text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid; v_name text; v_count integer := 0;
  v_row record; v_expected jsonb; v_saved jsonb;
begin
  select au.company_id, au.full_name into v_company, v_name
    from public.app_users au
   where au.id = auth.uid() and au.status = 'active'
     and au.role in ('admin', 'manager')
     and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions));
  if v_company is null then
    raise exception 'Payroll decision requires admin or manager' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected')
     or coalesce(array_length(p_payroll_ids, 1), 0) = 0
     or (p_decision = 'rejected'
         and nullif(btrim(coalesce(p_reason, '')), '') is null) then
    raise exception 'Invalid payroll decision' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_company::text || ':hr-payroll', 0));
  for v_row in
    select record_id, data from public.jilco_realtime_data
     where company_id = v_company and collection = 'jilco_hr_payrolls'
       and record_id = any (p_payroll_ids)
       and coalesce(data->>'status', 'pending') = 'pending'
     order by record_id for update
  loop
    if nullif(v_row.data->>'generatedBy', '') is not null
       and v_row.data->>'generatedBy' = auth.uid()::text then
      raise exception 'Payroll generator cannot approve their own payroll run'
        using errcode = '42501';
    end if;
    if p_decision = 'approved' then
      v_expected := public.hr_payroll_expected(v_company, v_row.data->>'month',
        v_row.data->>'employeeId',
        coalesce(public.hr_num(v_row.data, 'bonuses'), 0),
        coalesce(public.hr_num(v_row.data, 'otherDeductions'), 0),
        coalesce((v_row.data->>'applyGosiDeduction')::boolean, true),
        v_row.data->>'gosiOverrideReason');
      if round(coalesce(public.hr_num(v_row.data, 'netSalary'), -1), 2)
           is distinct from (v_expected->>'netSalary')::numeric
         or (v_expected->>'netSalary')::numeric < 0 then
        raise exception 'Payroll inputs changed or the net salary is invalid; regenerate the run'
          using errcode = '22023';
      end if;
      v_saved := v_row.data || v_expected || jsonb_build_object(
        'status', 'approved', 'approvedAt', now()::text,
        'approvedBy', auth.uid()::text, 'approvedByName', coalesce(v_name, ''),
        'decisionReason', coalesce(p_reason, ''));
      -- Reserve loan installments at approval so the decide-then-pay
      -- path cannot deduct the same installment again next month.
      update public.jilco_realtime_data r
         set data = r.data || jsonb_build_object(
               'remainingAmount', greatest(0,
                 public.hr_num(r.data, 'remainingAmount')
                 - public.hr_num(r.data, 'monthlyInstallment')),
               'status', case when greatest(0,
                 public.hr_num(r.data, 'remainingAmount')
                 - public.hr_num(r.data, 'monthlyInstallment')) = 0
                 then 'paid' else 'active' end),
             updated_at = now()
       where r.company_id = v_company and r.collection = 'jilco_hr_loans'
         and r.record_id in (select jsonb_array_elements_text(v_expected->'loanIds'));
    else
      v_saved := v_row.data || jsonb_build_object(
        'status', 'rejected', 'approvedBy', auth.uid()::text,
        'approvedByName', coalesce(v_name, ''),
        'decisionReason', coalesce(p_reason, ''));
    end if;
    update public.jilco_realtime_data set data = v_saved, updated_at = now()
     where company_id = v_company and collection = 'jilco_hr_payrolls'
       and record_id = v_row.record_id;
    v_count := v_count + 1;
  end loop;
  if v_count <> array_length(p_payroll_ids, 1) then
    raise exception 'Some payroll records are no longer pending' using errcode = '23514';
  end if;
  return jsonb_build_object('decided', v_count, 'decision', p_decision);
end $$;
revoke all on function public.decide_hr_payroll(text[], text, text) from public, anon;
grant execute on function public.decide_hr_payroll(text[], text, text) to authenticated;

-- Batch approve + first payment. Requires the saved pending run so the
-- generator is server-stamped; generator cannot approve.
create or replace function public.approve_hr_payroll_batch(
  p_payrolls jsonb, p_payments jsonb,
  p_commission_updates jsonb default '[]'::jsonb,
  p_loan_updates jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_company_id uuid; v_role text; v_name text;
  v_item jsonb; v_id text; v_rows integer;
  v_payroll jsonb; v_pending jsonb; v_expected jsonb;
  v_month text; v_payment jsonb; v_payment_amount numeric;
  v_saved_payrolls jsonb := '[]'::jsonb;
  v_saved_payments jsonb := '[]'::jsonb;
  v_saved_commissions jsonb := '[]'::jsonb;
  v_saved_loans jsonb := '[]'::jsonb;
  v_commission_ids jsonb := '[]'::jsonb;
  v_loan_ids jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select au.company_id, au.role, au.full_name
    into v_company_id, v_role, v_name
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
  if jsonb_array_length(p_payrolls) = 0 or jsonb_array_length(p_payrolls) > 500
     or jsonb_array_length(p_payments) > 500
     or jsonb_array_length(p_commission_updates) > 2000
     or jsonb_array_length(p_loan_updates) > 2000 then
    raise exception 'Invalid payroll batch size' using errcode = '22023';
  end if;
  if jsonb_array_length(p_payments) <> jsonb_array_length(p_payrolls)
     or (select count(distinct value->>'payrollId')
           from jsonb_array_elements(p_payments)) <> jsonb_array_length(p_payrolls) then
    raise exception 'A unique payment is required for each payroll record'
      using errcode = '22023';
  end if;
  v_month := p_payrolls->0->>'month';
  perform pg_advisory_xact_lock(hashtextextended(v_company_id::text || ':hr-payroll', 0));
  perform 1 from public.jilco_realtime_data r
   where r.company_id = v_company_id
     and r.collection in ('jilco_hr_commissions', 'jilco_hr_loans', 'jilco_hr_attendance')
     and exists (select 1 from jsonb_array_elements(p_payrolls) x
                  where x->>'employeeId' = r.data->>'employeeId')
   order by r.collection, r.record_id for update of r;

  for v_item in select value from jsonb_array_elements(p_payrolls) loop
    v_id := nullif(v_item->>'id', '');
    if v_id is null or nullif(v_item->>'employeeId', '') is null
       or coalesce(v_item->>'status', '') <> 'paid'
       or coalesce(v_item->>'month', '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
      raise exception 'Invalid payroll record' using errcode = '22023';
    end if;
    if v_item->>'month' is distinct from v_month then
      raise exception 'Payroll batch must cover one month' using errcode = '22023';
    end if;
    select data into v_pending from public.jilco_realtime_data
     where company_id = v_company_id and collection = 'jilco_hr_payrolls'
       and record_id = v_id for update;
    if v_pending is null or coalesce(v_pending->>'status', '') <> 'pending'
       or v_pending->>'employeeId' is distinct from v_item->>'employeeId'
       or v_pending->>'month' is distinct from v_month then
      raise exception 'Save the generated payroll run as pending before approval'
        using errcode = '23514';
    end if;
    if nullif(v_pending->>'generatedBy', '') is not null
       and v_pending->>'generatedBy' = v_uid::text then
      raise exception 'Payroll generator cannot approve their own payroll run'
        using errcode = '42501';
    end if;
    v_expected := public.hr_payroll_expected(v_company_id, v_month,
      v_item->>'employeeId',
      coalesce(public.hr_num(v_item, 'bonuses'), 0),
      coalesce(public.hr_num(v_item, 'otherDeductions'), 0),
      coalesce((v_item->>'applyGosiDeduction')::boolean,
               (v_pending->>'applyGosiDeduction')::boolean, true),
      coalesce(v_item->>'gosiOverrideReason', v_pending->>'gosiOverrideReason'));
    if not coalesce((v_expected->>'netSalary')::numeric >= 0
        and coalesce(public.hr_num(v_item, 'bonuses'), 0) >= 0
        and coalesce(public.hr_num(v_item, 'otherDeductions'), 0) >= 0
        and round(public.hr_num(v_item, 'netSalary'), 2)
            = (v_expected->>'netSalary')::numeric, false) then
      raise exception 'Payroll inputs changed or the net salary is invalid'
        using errcode = '22023';
    end if;
    select value into v_payment from jsonb_array_elements(p_payments)
     where value->>'payrollId' = v_id;
    v_payment_amount := public.hr_num(v_payment, 'amount');
    if not coalesce(v_payment_amount between 0 and (v_expected->>'netSalary')::numeric
        and round(v_payment_amount, 2) = v_payment_amount
        and ((v_expected->>'netSalary')::numeric = 0 or v_payment_amount > 0), false) then
      raise exception 'Invalid employee payment amount' using errcode = '22023';
    end if;
    v_item := v_pending || v_item || v_expected || jsonb_build_object(
      'paidAmount', v_payment_amount,
      'status', case when v_payment_amount = (v_expected->>'netSalary')::numeric
                     then 'paid' else 'partial' end,
      'approvedBy', v_uid::text, 'approvedByName', coalesce(v_name, ''),
      'approvedAt', now()::text);
    if exists (select 1 from public.jilco_realtime_data r
        where r.company_id = v_company_id and r.collection = 'jilco_hr_payrolls'
          and r.record_id <> v_id
          and r.data->>'employeeId' = v_item->>'employeeId'
          and r.data->>'month' = v_month
          and r.data->>'status' in ('approved', 'paid', 'partial')
          and nullif(r.data->>'deletedAt', '') is null) then
      raise exception 'Payroll is already paid for employee % in %',
        v_item->>'employeeId', v_month using errcode = '23505';
    end if;
    update public.jilco_realtime_data
       set data = v_item, updated_at = now()
     where company_id = v_company_id and collection = 'jilco_hr_payrolls'
       and record_id = v_id;
    v_commission_ids := v_commission_ids || (v_expected->'commissionIds');
    v_loan_ids := v_loan_ids || (v_expected->'loanIds');
    v_saved_payrolls := v_saved_payrolls || jsonb_build_array(v_item);
  end loop;

  for v_item in select value from jsonb_array_elements(p_payments) loop
    v_id := nullif(v_item->>'id', '');
    select data into v_payroll from public.jilco_realtime_data
     where company_id = v_company_id and collection = 'jilco_hr_payrolls'
       and record_id = v_item->>'payrollId';
    if v_id is null or v_payroll is null
       or not exists (select 1 from jsonb_array_elements(p_payrolls) x
                       where x->>'id' = v_item->>'payrollId')
       or v_item->>'employeeId' is distinct from v_payroll->>'employeeId'
       or public.hr_num(v_item, 'amount')
          is distinct from public.hr_num(v_payroll, 'paidAmount')
       or v_id <> 'EP-' || v_month || '-' || (v_payroll->>'employeeId')
       or coalesce(v_item->>'status', '') <> 'completed'
       or coalesce(v_item->>'paymentMethod', 'transfer')
          not in ('cash', 'transfer', 'check') then
      raise exception 'Invalid employee payment record' using errcode = '22023';
    end if;
    if nullif(v_item->>'bankAccountId', '') is not null and not exists (
        select 1 from public.jilco_realtime_data
         where company_id = v_company_id and collection = 'jilco_bank_accounts'
           and record_id = v_item->>'bankAccountId'
           and coalesce(data->>'status', 'active') <> 'archived') then
      raise exception 'Bank account not found' using errcode = '22023';
    end if;
    v_item := v_item || jsonb_build_object(
      'employeeName', v_payroll->>'employeeName', 'date', current_date::text,
      'paymentMethod', coalesce(v_item->>'paymentMethod', 'transfer'),
      'paidBy', v_uid::text, 'paidByName', coalesce(v_name, ''));
    insert into public.jilco_realtime_data (company_id, collection, record_id, data, updated_at)
    values (v_company_id, 'jilco_hr_payments', v_id, v_item, now())
    on conflict (company_id, collection, record_id) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'Payment record id % already exists', v_id using errcode = '23505';
    end if;
    v_saved_payments := v_saved_payments || jsonb_build_array(v_item);
  end loop;

  with updated as (
    update public.jilco_realtime_data r
       set data = r.data || jsonb_build_object(
             'status', 'paid', 'paymentDate', current_date::text,
             'payrollId', (select x->>'id' from jsonb_array_elements(p_payrolls) x
                            where x->>'employeeId' = r.data->>'employeeId')),
           updated_at = now()
     where r.company_id = v_company_id and r.collection = 'jilco_hr_commissions'
       and r.record_id in (select jsonb_array_elements_text(v_commission_ids))
       and r.data->>'status' = 'approved'
    returning r.data)
  select coalesce(jsonb_agg(data), '[]'::jsonb) into v_saved_commissions from updated;

  with updated as (
    update public.jilco_realtime_data r
       set data = r.data || jsonb_build_object(
             'remainingAmount', greatest(0,
               public.hr_num(r.data, 'remainingAmount')
               - public.hr_num(r.data, 'monthlyInstallment')),
             'status', case when greatest(0,
               public.hr_num(r.data, 'remainingAmount')
               - public.hr_num(r.data, 'monthlyInstallment')) = 0
               then 'paid' else 'active' end),
           updated_at = now()
     where r.company_id = v_company_id and r.collection = 'jilco_hr_loans'
       and r.record_id in (select jsonb_array_elements_text(v_loan_ids))
    returning r.data)
  select coalesce(jsonb_agg(data), '[]'::jsonb) into v_saved_loans from updated;

  return jsonb_build_object(
    'success', true,
    'payrollCount', jsonb_array_length(p_payrolls),
    'paymentCount', jsonb_array_length(p_payments),
    'commissionCount', jsonb_array_length(v_saved_commissions),
    'loanCount', jsonb_array_length(v_saved_loans),
    'payrolls', v_saved_payrolls, 'payments', v_saved_payments,
    'commissionUpdates', v_saved_commissions, 'loanUpdates', v_saved_loans);
end $$;
revoke all on function public.approve_hr_payroll_batch(jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.approve_hr_payroll_batch(jsonb, jsonb, jsonb, jsonb) to authenticated;

-- Payroll payment: manager only; first payment settles the run's
-- commissions (decide-then-pay path included).
drop function if exists public.record_hr_payroll_payment(text, text, numeric, text);
create or replace function public.record_hr_payroll_payment(
  p_payroll_id text, p_payment_id text, p_amount numeric, p_payment_method text,
  p_bank_account_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid; v_name text; v_payroll jsonb; v_payment jsonb;
  v_paid numeric; v_net numeric;
begin
  select company_id, full_name into v_company, v_name from public.app_users
   where id = auth.uid() and status = 'active' and role in ('admin', 'manager')
     and (custom_permissions is null or 'view_hr' = any (custom_permissions));
  if v_company is null then
    raise exception 'Payroll payment requires admin or manager role' using errcode = '42501';
  end if;
  if not coalesce(length(p_payment_id) between 1 and 200 and p_amount > 0
      and p_amount < 'Infinity'::numeric and p_amount = round(p_amount, 2)
      and p_payment_method in ('cash', 'transfer', 'check'), false) then
    raise exception 'Invalid payroll payment' using errcode = '22023';
  end if;
  if nullif(p_bank_account_id, '') is not null and not exists (
      select 1 from public.jilco_realtime_data
       where company_id = v_company and collection = 'jilco_bank_accounts'
         and record_id = p_bank_account_id
         and coalesce(data->>'status', 'active') <> 'archived') then
    raise exception 'Bank account not found' using errcode = '22023';
  end if;
  select data into v_payroll from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_payrolls'
     and record_id = p_payroll_id
     and data->>'status' in ('approved', 'partial', 'paid')
   for update;
  if not found then
    raise exception 'Approved payroll not found' using errcode = '22023';
  end if;
  select data into v_payment from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_payments'
     and record_id = p_payment_id;
  if found then
    if v_payment->>'payrollId' is distinct from p_payroll_id
       or public.hr_num(v_payment, 'amount') is distinct from p_amount
       or v_payment->>'paymentMethod' is distinct from p_payment_method
       or nullif(v_payment->>'bankAccountId', '')
          is distinct from nullif(p_bank_account_id, '') then
      raise exception 'Payment identifier already used' using errcode = '23505';
    end if;
    return jsonb_build_object('payroll', v_payroll, 'payment', v_payment);
  end if;
  v_net := public.hr_num(v_payroll, 'netSalary');
  v_paid := coalesce(public.hr_num(v_payroll, 'paidAmount'),
    case when v_payroll->>'status' = 'paid' then v_net else 0 end);
  if v_paid is null or v_paid + p_amount > v_net then
    raise exception 'Payment exceeds remaining payroll balance' using errcode = '22023';
  end if;
  v_payment := jsonb_build_object(
    'id', p_payment_id, 'payrollId', p_payroll_id,
    'employeeId', v_payroll->>'employeeId',
    'employeeName', v_payroll->>'employeeName',
    'date', current_date::text, 'amount', p_amount,
    'paymentMethod', p_payment_method, 'status', 'completed',
    'paidBy', auth.uid()::text, 'paidByName', coalesce(v_name, ''),
    'description', 'راتب شهر ' || (v_payroll->>'month'));
  if nullif(p_bank_account_id, '') is not null then
    v_payment := v_payment || jsonb_build_object('bankAccountId', p_bank_account_id);
  end if;
  insert into public.jilco_realtime_data (company_id, collection, record_id, data, updated_at)
  values (v_company, 'jilco_hr_payments', p_payment_id, v_payment, now());
  if v_paid = 0 and jsonb_typeof(v_payroll->'commissionIds') = 'array' then
    update public.jilco_realtime_data r
       set data = r.data || jsonb_build_object(
             'status', 'paid', 'paymentDate', current_date::text,
             'payrollId', p_payroll_id), updated_at = now()
     where r.company_id = v_company and r.collection = 'jilco_hr_commissions'
       and r.record_id in (select jsonb_array_elements_text(v_payroll->'commissionIds'))
       and r.data->>'status' = 'approved';
  end if;
  v_paid := v_paid + p_amount;
  v_payroll := v_payroll || jsonb_build_object(
    'paidAmount', v_paid,
    'status', case when v_paid = v_net then 'paid' else 'partial' end);
  update public.jilco_realtime_data set data = v_payroll, updated_at = now()
   where company_id = v_company and collection = 'jilco_hr_payrolls'
     and record_id = p_payroll_id;
  return jsonb_build_object('payroll', v_payroll, 'payment', v_payment);
end $$;
revoke all on function public.record_hr_payroll_payment(text, text, numeric, text, text)
  from public, anon;
grant execute on function public.record_hr_payroll_payment(text, text, numeric, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- HR permissions: accountant sees and enters; approval/payment manager
-- only (RPCs above); hard delete denied for every HR collection.
-- ---------------------------------------------------------------------------
drop policy if exists hr_realtime_role_insert on public.jilco_realtime_data;
create policy hr_realtime_role_insert
on public.jilco_realtime_data as restrictive for insert to authenticated
with check (
  collection not like 'jilco\_hr\_%' escape '\'
  or exists (select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.company_id = jilco_realtime_data.company_id
      and au.status = 'active'
      and au.role in ('admin', 'manager', 'accountant')
      and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions))));
drop policy if exists hr_realtime_role_update on public.jilco_realtime_data;
create policy hr_realtime_role_update
on public.jilco_realtime_data as restrictive for update to authenticated
using (
  collection not like 'jilco\_hr\_%' escape '\'
  or exists (select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.company_id = jilco_realtime_data.company_id
      and au.status = 'active'
      and au.role in ('admin', 'manager', 'accountant')
      and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions))))
with check (
  collection not like 'jilco\_hr\_%' escape '\'
  or exists (select 1 from public.app_users au
    where au.id = (select auth.uid())
      and au.company_id = jilco_realtime_data.company_id
      and au.status = 'active'
      and au.role in ('admin', 'manager', 'accountant')
      and (au.custom_permissions is null or 'view_hr' = any (au.custom_permissions))));
drop policy if exists hr_realtime_role_delete on public.jilco_realtime_data;
create policy hr_realtime_role_delete
on public.jilco_realtime_data as restrictive for delete to authenticated
using (collection not like 'jilco\_hr\_%' escape '\');

-- Payroll rules collection was missing from the gov collection matrix,
-- so stored rules were denied by RLS and defaults always applied.
-- (Matrix copied from 20270102140000 with the one HR row added; write
-- is manager-only so caps/GOSI rates are not accountant-editable.)
create or replace function public.gov_collection_matrix()
returns table(collection text, sel_perms text[], sel_roles text[],
              write_perm text, write_roles text[], delete_records boolean)
language sql immutable set search_path = '' as $$
  select * from (values
    ('jilco_config_db', array['view_dashboard','view_company_profile','view_quotes','view_invoices','view_receipts','view_contracts'], array['manager','sales','accountant'], 'edit_company_settings', array['manager'], true),
    ('jilco_customers', array['view_customers','view_invoices','view_receipts','view_claims','view_contracts'], array['manager','sales','accountant'], 'view_customers', array['manager','sales'], false),
    ('jilco_quotes_archive', array['view_quotes'], array['manager','sales'], 'view_quotes', array['manager','sales'], false),
    ('jilco_contracts_archive', array['view_contracts'], array['manager','sales','accountant'], 'view_contracts', array['manager','sales','accountant'], false),
    ('jilco_invoices_archive', array['view_invoices'], array['manager','accountant'], 'view_invoices', array['manager','accountant'], false),
    ('jilco_receipts_archive', array['view_receipts'], array['manager','accountant'], 'view_receipts', array['manager','accountant'], false),
    ('jilco_warranties_archive', array['view_warranties'], array['manager','sales'], 'view_warranties', array['manager','sales'], false),
    ('jilco_specs_db', array['view_specs_manager','view_quotes','view_calculator'], array['manager','sales'], 'view_specs_manager', array['manager'], true),
    ('jilco_smart_elevators', array['view_smart_elevator'], array['manager','sales'], 'view_smart_elevator', array['manager','sales'], false),
    ('jilco_calculator_prices_v6', array['view_calculator'], array['manager','sales'], 'view_calculator', array['manager','sales'], false),
    ('jilco_expenses_archive', array['view_expenses'], array['manager','accountant'], 'view_expenses', array['manager','accountant'], false),
    ('jilco_claims_archive', array['view_claims'], array['manager','accountant'], 'view_claims', array['manager','accountant'], false),
    ('jilco_purchase_invoices', array['view_purchases'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
    ('jilco_supplier_payments', array['view_purchases'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
    ('jilco_suppliers', array['view_purchases'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
    ('jilco_supplier_products', array['view_purchases','view_inventory'], array['manager','accountant'], 'view_purchases', array['manager','accountant'], true),
    ('jilco_inventory_transactions', array['view_inventory'], array['manager','accountant'], 'view_inventory', array['manager','accountant'], false),
    ('jilco_tax_notes', array['view_invoices'], array['manager','accountant'], 'view_invoices', array['manager','accountant'], false),
    ('jilco_documents', array['view_documents'], array['manager','accountant','technician'], 'view_documents', array['manager','accountant'], false),
    ('jilco_projects', array['view_projects'], array['manager','accountant','technician'], 'view_projects', array['manager','accountant'], false),
    ('jilco_phases', array['view_projects'], array['manager','accountant','technician'], 'view_projects', array['manager','accountant'], false),
    ('subcontractors', array['view_subcontracts'], array['manager','accountant'], 'view_subcontracts', array['manager','accountant'], false),
    ('subcontracts', array['view_subcontracts'], array['manager','accountant'], 'view_subcontracts', array['manager','accountant'], false),
    ('jilco_hr_employees', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_commissions', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_payrolls', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_payments', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_loans', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_attendance', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_leaves', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager','accountant'], true),
    ('jilco_hr_payroll_rules', array['view_hr'], array['manager','accountant'], 'view_hr', array['manager'], true),
    ('jilco_maintenance_assets', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_schedule', array['manager','technician'], true),
    ('jilco_maintenance_contracts', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_schedule', array['manager','technician'], true),
    ('jilco_maintenance_tickets', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_tickets', array['manager','technician'], true),
    ('jilco_maintenance_ticket_events', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_tickets', array['manager','technician'], true),
    ('jilco_maintenance_visits', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_schedule', array['manager','technician'], true),
    ('jilco_maintenance_appointments', array['view_maintenance'], array['manager','accountant','technician'], 'manage_maintenance_schedule', array['manager','technician'], true),
    ('jilco_maintenance_part_usages', array['view_maintenance','manage_maintenance_parts'], array['manager','accountant','technician'], 'manage_maintenance_parts', array['manager','accountant','technician'], true)
  ) as t(collection, sel_perms, sel_roles, write_perm, write_roles, delete_records)
$$;
revoke all on function public.gov_collection_matrix() from public, anon;
grant execute on function public.gov_collection_matrix() to authenticated;

-- Legacy overtime already entered before approval existed is
-- grandfathered as approved (visible as legacy), never silently dropped
-- from a future run. New/changed overtime starts pending (guard above).
update public.jilco_realtime_data
   set data = data || jsonb_build_object(
         'overtimeStatus', 'approved',
         'overtimeEnteredBy', coalesce(data->>'overtimeEnteredBy', 'legacy'),
         'overtimeApprovedBy', 'legacy-pre-2027-01-02'),
       updated_at = now()
 where collection = 'jilco_hr_attendance'
   and coalesce(public.hr_num(data, 'overtimeHours'), 0)
       + coalesce(public.hr_num(data, 'overtimeRestDayHours'), 0) > 0
   and nullif(data->>'overtimeStatus', '') is null;

-- Unique indexes where existing data allows; duplicates in live data
-- must not abort the migration (guard trigger enforces going forward,
-- UI surfaces data-quality alerts for the manager to resolve).
do $$ begin
  begin
    create unique index if not exists hr_commission_employee_contract_unique
      on public.jilco_realtime_data
        (company_id, (data->>'employeeId'), (data->>'contractNumber'))
      where collection = 'jilco_hr_commissions'
        and coalesce(data->>'status', 'pending') <> 'rejected'
        and nullif(data->>'deletedAt', '') is null
        and nullif(data->>'contractNumber', '') is not null;
  exception when unique_violation then
    raise notice 'hr commission duplicates exist; unique index skipped';
  end;
  begin
    create unique index if not exists hr_employee_phone_unique
      on public.jilco_realtime_data
        (company_id, (regexp_replace(coalesce(data->>'phone', ''), '[^0-9]', '', 'g')))
      where collection = 'jilco_hr_employees'
        and nullif(data->>'deletedAt', '') is null
        and regexp_replace(coalesce(data->>'phone', ''), '[^0-9]', '', 'g') <> '';
  exception when unique_violation then
    raise notice 'hr employee phone duplicates exist; unique index skipped';
  end;
  begin
    create unique index if not exists hr_employee_national_id_unique
      on public.jilco_realtime_data
        (company_id, (regexp_replace(coalesce(data->>'nationalId', ''), '[^0-9]', '', 'g')))
      where collection = 'jilco_hr_employees'
        and nullif(data->>'deletedAt', '') is null
        and regexp_replace(coalesce(data->>'nationalId', ''), '[^0-9]', '', 'g') <> '';
  exception when unique_violation then
    raise notice 'hr employee national id duplicates exist; unique index skipped';
  end;
end $$;

commit;
