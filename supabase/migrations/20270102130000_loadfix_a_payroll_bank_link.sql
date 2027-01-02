-- Load-fix A-02: additional payroll payments carry the bank/cash
-- account they were paid from, so the manager bank ledger decreases
-- by salary payments. Same body as 20261112183000 plus
-- p_bank_account_id (default null keeps 4-argument calls working).

drop function if exists public.record_hr_payroll_payment(text, text, numeric, text);

create or replace function public.record_hr_payroll_payment(
  p_payroll_id text, p_payment_id text, p_amount numeric, p_payment_method text,
  p_bank_account_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_payroll jsonb;
  v_payment jsonb;
  v_paid numeric;
  v_net numeric;
begin
  select company_id into v_company from public.app_users
    where id = auth.uid() and role in ('admin', 'manager');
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
       and coalesce(data->>'status', 'active') <> 'archived'
  ) then
    raise exception 'Bank account not found' using errcode = '22023';
  end if;

  select data into v_payroll from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_payrolls' and record_id = p_payroll_id
     and data->>'status' in ('partial', 'paid')
   for update;
  if not found then
    raise exception 'Approved payroll not found' using errcode = '22023';
  end if;

  select data into v_payment from public.jilco_realtime_data
   where company_id = v_company and collection = 'jilco_hr_payments' and record_id = p_payment_id;
  if found then
    if v_payment->>'payrollId' is distinct from p_payroll_id
       or (v_payment->>'amount')::numeric is distinct from p_amount
       or v_payment->>'paymentMethod' is distinct from p_payment_method
       or nullif(v_payment->>'bankAccountId', '') is distinct from nullif(p_bank_account_id, '') then
      raise exception 'Payment identifier already used' using errcode = '23505';
    end if;
    return jsonb_build_object('payroll', v_payroll, 'payment', v_payment);
  end if;

  v_net := (v_payroll->>'netSalary')::numeric;
  v_paid := coalesce((v_payroll->>'paidAmount')::numeric,
    case when v_payroll->>'status' = 'paid' then v_net end);
  if v_paid is null or v_paid + p_amount > v_net then
    raise exception 'Payment exceeds remaining payroll balance' using errcode = '22023';
  end if;

  v_payment := jsonb_build_object(
    'id', p_payment_id, 'payrollId', p_payroll_id,
    'employeeId', v_payroll->>'employeeId', 'employeeName', v_payroll->>'employeeName',
    'date', current_date, 'amount', p_amount, 'paymentMethod', p_payment_method,
    'status', 'completed', 'description', 'راتب شهر ' || (v_payroll->>'month')
  );
  if nullif(p_bank_account_id, '') is not null then
    v_payment := v_payment || jsonb_build_object('bankAccountId', p_bank_account_id);
  end if;
  insert into public.jilco_realtime_data (company_id, collection, record_id, data, updated_at)
  values (v_company, 'jilco_hr_payments', p_payment_id, v_payment, now());

  v_paid := v_paid + p_amount;
  v_payroll := v_payroll || jsonb_build_object('paidAmount', v_paid,
    'status', case when v_paid = v_net then 'paid' else 'partial' end);
  update public.jilco_realtime_data set data = v_payroll, updated_at = now()
   where company_id = v_company and collection = 'jilco_hr_payrolls' and record_id = p_payroll_id;
  return jsonb_build_object('payroll', v_payroll, 'payment', v_payment);
end
$$;

revoke all on function public.record_hr_payroll_payment(text, text, numeric, text, text) from public, anon;
grant execute on function public.record_hr_payroll_payment(text, text, numeric, text, text) to authenticated;
