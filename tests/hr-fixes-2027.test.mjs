// HR fixes package A: commissions, overtime, GOSI, HR permissions.
// Real Postgres (PGlite) with RLS as each role, mirroring
// tests/change-requests.test.mjs. Direct API attempts must fail server-side.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {
  commissionEligible, commissionRecordBasis, gosiAmounts,
  overtimeDerivedRate, employeeAlerts, isValidSaudiIban, isValidSaudiPhone,
} from '../lib/governance.mjs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const COMPANY = '10000000-0000-0000-0000-00000000000a';
const U = {
  admin: '20000000-0000-0000-0000-000000000001',
  manager: '20000000-0000-0000-0000-000000000002',
  manager2: '20000000-0000-0000-0000-000000000003',
  accountant: '20000000-0000-0000-0000-000000000004',
};

test('governance helpers: before-VAT commission, GOSI shares, overtime, alerts', () => {
  const commission = {
    accrualTrigger: 'collection', contractValue: 11500,
    contractValueBeforeVat: 10000, createdBy: 'a',
  };
  assert.equal(commissionRecordBasis(commission), 10000);
  // Fully collected before VAT qualifies (the old inclusive test failed).
  assert.equal(commissionEligible(commission, { collectedBeforeVat: 10000 }), true);
  assert.equal(commissionEligible(commission, { collectedBeforeVat: 9999 }), false);
  assert.equal(commissionEligible(
    { ...commission, collectionEvidenceRef: 'R-1', collectionConfirmedBy: 'b' }, {}), true);
  assert.equal(commissionEligible(
    { ...commission, collectionEvidenceRef: 'R-1', collectionConfirmedBy: 'a' }, {}), false);
  assert.equal(commissionEligible(
    { accrualTrigger: 'contract' }, { contractStatus: 'cancelled' }), false);

  const saudi = gosiAmounts(
    { basicSalary: 4800, housingAllowance: 1200, nationalIdType: 'saudi' });
  assert.deepEqual(saudi, { wage: 6000, employee: 585, employer: 705 });
  assert.notEqual(saudi.employer, saudi.employee);
  const resident = gosiAmounts(
    { basicSalary: 4800, housingAllowance: 1200, nationalIdType: 'non_saudi' });
  assert.deepEqual(resident, { wage: 6000, employee: 0, employer: 120 });
  const capped = gosiAmounts(
    { basicSalary: 50000, housingAllowance: 10000, nationalIdType: 'saudi' });
  assert.equal(capped.wage, 45000);
  assert.equal(overtimeDerivedRate({ basicSalary: 4800 }), 30); // 4800/30/8*1.5

  assert.equal(isValidSaudiPhone('0512345678'), true);
  assert.equal(isValidSaudiPhone('123'), false);
  assert.equal(isValidSaudiIban('SA1234567890123456789012'), true);
  assert.equal(isValidSaudiIban('SA123'), false);
  const alerts = employeeAlerts({
    status: 'active', basicSalary: 1000, phone: '0512345678',
    iqamaExpiry: '2027-01-20', passportExpiry: '2027-03-01',
    contractEndDate: '2027-04-01',
    documents: [{ title: 'شهادة سلامة', expiryDate: '2026-12-01' }],
  }, '2027-01-02');
  assert.ok(alerts.some(a => a.level === 'urgent' && a.label.includes('الإقامة')));
  assert.ok(alerts.some(a => a.level === 'soon'));
  assert.ok(alerts.some(a => a.level === 'watch'));
  assert.ok(alerts.some(a => a.level === 'expired'));
});

test('UI wiring: all employees selectable, approvals separated, alerts shown', () => {
  const ui = read('components/HRModule.tsx');
  assert.ok(!ui.includes("e.role === 'sales' || e.role === 'manager'"),
    'commission employee list must not filter by role');
  assert.ok(ui.includes('decide_hr_commission') || ui.includes('decideHRCommission'));
  assert.ok(ui.includes('overtimeStatus'));
  assert.ok(ui.includes('employeeAlerts'));
  assert.ok(ui.includes('employerGosiAmount'));
  assert.ok(!ui.includes('employerGosiAmount: roundMoney(gosi)'),
    'employer GOSI must not copy the employee deduction');
});

async function setupDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on all functions in schema auth to anon, authenticated, service_role;
    create table public.companies (id uuid primary key, name text);
    create table public.app_users (
      id uuid primary key, company_id uuid, full_name text, email text,
      role text, status text default 'active', custom_permissions text[]);
    create table public.jilco_realtime_data (
      company_id uuid not null, collection text not null, record_id text not null,
      data jsonb not null, updated_at timestamptz not null default now(),
      primary key (company_id, collection, record_id));
    create table public.contracts (
      id uuid primary key default gen_random_uuid(), company_id uuid,
      legacy_id text, number text, status text default 'draft');
    create table public.receipts (
      id uuid primary key default gen_random_uuid(), company_id uuid,
      amount numeric, allocations jsonb not null default '[]'::jsonb,
      cheque_status text);
    alter table public.jilco_realtime_data enable row level security;
    create policy company_all on public.jilco_realtime_data
      for all to authenticated
      using (company_id = (select company_id from public.app_users where id = auth.uid()))
      with check (company_id = (select company_id from public.app_users where id = auth.uid()));
    grant select, insert, update, delete on all tables in schema public to authenticated;
  `);
  await db.exec(read('supabase/migrations/20261112163000_hr_integrity.sql'));
  await db.exec(read('supabase/migrations/20261112173000_hr_variable_pay.sql'));
  await db.exec(read('supabase/migrations/20261112183000_hr_partial_payments.sql'));
  await db.exec(read('supabase/migrations/20270102160000_hr_commissions_overtime.sql'));
  await db.query(`insert into public.companies values ($1, 'JEELCO')`, [COMPANY]);
  for (const [id, role, name] of [
    [U.admin, 'admin', 'Admin'], [U.manager, 'manager', 'Manager'],
    [U.manager2, 'manager', 'Manager Two'], [U.accountant, 'accountant', 'Accountant'],
  ]) {
    await db.query(
      `insert into public.app_users(id, company_id, full_name, role, status)
       values ($1, $2, $3, $4, 'active')`, [id, COMPANY, name, role]);
  }
  const seed = (collection, id, data) => db.query(
    `insert into public.jilco_realtime_data(company_id, collection, record_id, data)
     values ($1, $2, $3, $4)`,
    [COMPANY, collection, id, JSON.stringify({ id, ...data })]);
  await seed('jilco_hr_employees', 'E-1', {
    name: 'Saudi Tech', role: 'technician', status: 'active',
    nationalIdType: 'saudi', phone: '0511111111', nationalId: '1011111111',
    basicSalary: 4800, housingAllowance: 1200, transportAllowance: 0,
    otherAllowances: 0, annualLeaveBalance: 21, joinDate: '2026-01-01',
    custodyItems: [],
  });
  await seed('jilco_hr_employees', 'E-2', {
    name: 'Resident Tech', role: 'technician', status: 'active',
    nationalIdType: 'non_saudi', phone: '0522222222', nationalId: '2022222222',
    basicSalary: 4800, housingAllowance: 1200, transportAllowance: 0,
    otherAllowances: 0, annualLeaveBalance: 21, joinDate: '2026-01-01',
    custodyItems: [],
  });
  return { db, seed };
}

const asUser = async (db, userId, sql, params = []) => {
  await db.exec(`set role authenticated;
    select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec(`reset role;
      select set_config('request.jwt.claim.sub', '', false);`);
  }
};
const insertRecord = (db, user, collection, id, data) => asUser(db, user,
  `insert into public.jilco_realtime_data(company_id, collection, record_id, data)
   values ($1, $2, $3, $4) returning data`,
  [COMPANY, collection, id, JSON.stringify({ id, ...data })]);
const getRecord = async (db, collection, id) => (await db.query(
  `select data from public.jilco_realtime_data
    where company_id = $1 and collection = $2 and record_id = $3`,
  [COMPANY, collection, id])).rows[0]?.data;

async function generateAndApprove(db, {
  employeeId = 'E-1', month, net, generator = U.accountant, approver = U.manager,
  payrollId, applyGosi = true, gosiOverrideReason = null,
}) {
  const payroll = {
    id: payrollId, employeeId, month, status: 'pending', bonuses: 0,
    otherDeductions: 0, netSalary: net, applyGosiDeduction: applyGosi,
    ...(gosiOverrideReason ? { gosiOverrideReason } : {}),
  };
  await asUser(db, generator, `select public.save_pending_hr_payroll($1::jsonb)`,
    [JSON.stringify(payroll)]);
  const batch = [{ ...payroll, status: 'paid' }];
  const payments = [{
    id: `EP-${month}-${employeeId}`, payrollId, employeeId,
    amount: net, status: 'completed', paymentMethod: 'transfer',
  }];
  return asUser(db, approver,
    `select public.approve_hr_payroll_batch($1::jsonb, $2::jsonb) as result`,
    [JSON.stringify(batch), JSON.stringify(payments)]);
}

test('commission: before-VAT amount, cap, duplicate, separation, collection gate', async () => {
  const { db, seed } = await setupDb();
  // Accountant enters; amount derives before VAT (11500/1.15 * 5% = 500).
  const created = await insertRecord(db, U.accountant, 'jilco_hr_commissions', 'COM-1', {
    employeeId: 'E-1', employeeName: 'Saudi Tech', contractNumber: 'CTR-1',
    contractValue: 11500, commissionPercentage: 5, status: 'pending',
    accrualTrigger: 'collection', date: '2027-01-10',
  });
  assert.equal(Number(created.rows[0].data.commissionAmount), 500);
  assert.equal(Number(created.rows[0].data.contractValueBeforeVat), 10000);
  assert.equal(created.rows[0].data.createdBy, U.accountant);
  // Duplicate employee+contract and over-cap percentage are refused.
  await assert.rejects(insertRecord(db, U.accountant, 'jilco_hr_commissions', 'COM-DUP', {
    employeeId: 'E-1', contractNumber: 'CTR-1', contractValue: 11500,
    commissionPercentage: 5, status: 'pending', date: '2027-01-10',
  }), /Duplicate commission/);
  await assert.rejects(insertRecord(db, U.accountant, 'jilco_hr_commissions', 'COM-CAP', {
    employeeId: 'E-1', contractNumber: 'CTR-2', contractValue: 11500,
    commissionPercentage: 11, status: 'pending', date: '2027-01-10',
  }), /at most the cap/);
  // Direct approval through the API is refused; accountant cannot decide.
  await assert.rejects(asUser(db, U.accountant,
    `update public.jilco_realtime_data
        set data = data || '{"status":"approved"}'::jsonb where record_id = 'COM-1'`),
    /decide_hr_commission/);
  await assert.rejects(asUser(db, U.accountant,
    `select public.decide_hr_commission('COM-1', 'approved')`), /admin or manager/);
  // Manager approves (not the creator).
  const approved = await asUser(db, U.manager,
    `select public.decide_hr_commission('COM-1', 'approved') as r`);
  assert.equal(approved.rows[0].r.status, 'approved');
  assert.equal(approved.rows[0].r.approvedBy, U.manager);
  // Creator cannot approve their own commission.
  await insertRecord(db, U.manager, 'jilco_hr_commissions', 'COM-SELF', {
    employeeId: 'E-2', contractNumber: 'CTR-9', contractValue: 11500,
    commissionPercentage: 5, status: 'pending', accrualTrigger: 'contract',
    date: '2027-01-10',
  });
  await assert.rejects(asUser(db, U.manager,
    `select public.decide_hr_commission('COM-SELF', 'approved')`), /own commission/);

  // Before collection the commission must not enter the payroll, even
  // when the batch is called directly with the inflated net.
  await assert.rejects(generateAndApprove(db, {
    month: '2027-01', net: 5915, payrollId: 'PR-JAN-BAD',
  }), /net salary is invalid/);
  const jan = await generateAndApprove(db, {
    month: '2027-01', net: 5415, payrollId: 'PR-JAN',
  });
  assert.equal(Number(jan.rows[0].result.payrolls[0].commissions), 0);
  assert.equal(Number(jan.rows[0].result.payrolls[0].gosiDeduction), 585);
  assert.equal(Number(jan.rows[0].result.payrolls[0].employerGosiAmount), 705);
  assert.equal((await getRecord(db, 'jilco_hr_commissions', 'COM-1')).status, 'approved');

  // Paid claim linked to the contract proves collection (11500 incl. VAT
  // = 10000 before VAT); February payroll now includes the 500.
  await seed('jilco_claims_archive', 'CLM-1', {
    contractNumber: 'CTR-1', status: 'paid', claimAmount: 11500, paidAmount: 11500,
  });
  const feb = await generateAndApprove(db, {
    month: '2027-02', net: 5915, payrollId: 'PR-FEB',
  });
  assert.equal(Number(feb.rows[0].result.payrolls[0].commissions), 500);
  assert.equal((await getRecord(db, 'jilco_hr_commissions', 'COM-1')).status, 'paid');
  await db.close();
});

test('cancelled contract commission never pays; delivery needs evidence', async () => {
  const { db, seed } = await setupDb();
  await seed('jilco_contracts_archive', 'CTR-C', {
    number: 'CTR-C', status: 'cancelled', totalValue: 11500,
  });
  await insertRecord(db, U.accountant, 'jilco_hr_commissions', 'COM-C', {
    employeeId: 'E-1', contractNumber: 'CTR-C', contractValue: 11500,
    commissionPercentage: 5, status: 'pending', accrualTrigger: 'contract',
    date: '2027-01-10',
  });
  await assert.rejects(asUser(db, U.manager,
    `select public.decide_hr_commission('COM-C', 'approved')`), /cancelled/);

  await insertRecord(db, U.accountant, 'jilco_hr_commissions', 'COM-D', {
    employeeId: 'E-1', contractNumber: 'CTR-D', contractValue: 11500,
    commissionPercentage: 5, status: 'pending', accrualTrigger: 'delivery',
    date: '2027-01-10',
  });
  await asUser(db, U.manager, `select public.decide_hr_commission('COM-D', 'approved')`);
  const jan = await generateAndApprove(db, {
    month: '2027-01', net: 5415, payrollId: 'PR-D-JAN',
  });
  assert.equal(Number(jan.rows[0].result.payrolls[0].commissions), 0);
  await db.close();
});

test('overtime: derived 150% rate, cap, approval separation, payroll gate', async () => {
  const { db } = await setupDb();
  const entered = await insertRecord(db, U.accountant, 'jilco_hr_attendance', 'ATT-1', {
    employeeId: 'E-1', month: '2027-01', absenceDays: 0, delayHours: 0,
    overtimeHours: 10,
  });
  assert.equal(Number(entered.rows[0].data.overtimeRate), 30);
  assert.equal(entered.rows[0].data.overtimeStatus, 'pending');
  // Unapproved overtime is excluded even via direct batch call.
  await assert.rejects(generateAndApprove(db, {
    month: '2027-01', net: 5715, payrollId: 'PR-OT-BAD',
  }), /net salary is invalid/);
  // Enterer (manager) cannot approve own overtime; another manager can.
  await insertRecord(db, U.manager, 'jilco_hr_attendance', 'ATT-2', {
    employeeId: 'E-2', month: '2027-01', absenceDays: 0, delayHours: 0,
    overtimeHours: 2, overtimeRestDayHours: 1,
  });
  await assert.rejects(asUser(db, U.manager,
    `select public.decide_hr_overtime('ATT-2', 'approved')`), /own overtime/);
  await asUser(db, U.manager2, `select public.decide_hr_overtime('ATT-2', 'approved')`);
  await asUser(db, U.manager, `select public.decide_hr_overtime('ATT-1', 'approved')`);
  const jan = await generateAndApprove(db, {
    month: '2027-01', net: 5715, payrollId: 'PR-OT-JAN',
  });
  assert.equal(Number(jan.rows[0].result.payrolls[0].overtimeAmount), 300);
  assert.equal(Number(jan.rows[0].result.payrolls[0].overtimeHours), 10);
  // Monthly cap and undocumented rate override are refused.
  await assert.rejects(insertRecord(db, U.accountant, 'jilco_hr_attendance', 'ATT-CAP', {
    employeeId: 'E-1', month: '2027-02', absenceDays: 0, delayHours: 0,
    overtimeHours: 121,
  }), /monthly cap/);
  await assert.rejects(insertRecord(db, U.accountant, 'jilco_hr_attendance', 'ATT-RATE', {
    employeeId: 'E-1', month: '2027-02', absenceDays: 0, delayHours: 0,
    overtimeHours: 5, overtimeRate: 99,
  }), /documented reason/);
  const override = await insertRecord(db, U.accountant, 'jilco_hr_attendance', 'ATT-RATE', {
    employeeId: 'E-1', month: '2027-02', absenceDays: 0, delayHours: 0,
    overtimeHours: 5, overtimeRate: 99,
    overtimeRateOverrideReason: 'اتفاق موثق لمشروع طارئ',
  });
  assert.equal(Number(override.rows[0].data.overtimeRate), 99);
  await db.close();
});

test('payroll permissions: accountant generates, generator cannot approve, GOSI resident', async () => {
  const { db } = await setupDb();
  const rules = await asUser(db, U.accountant,
    `select public.get_hr_payroll_rules('2027-01') as r`);
  assert.equal(Number(rules.rows[0].r.gosiRate), 0.0975);
  assert.equal(Number(rules.rows[0].r.gosiEmployerRate), 0.1175);
  assert.equal(Number(rules.rows[0].r.gosiResidentEmployerRate), 0.02);
  // Accountant generates but cannot approve or pay.
  await assert.rejects(generateAndApprove(db, {
    month: '2027-01', net: 5415, payrollId: 'PR-P1', approver: U.accountant,
  }), /admin or manager/);
  // Manager-generated run cannot be approved by the same manager.
  await asUser(db, U.manager, `select public.save_pending_hr_payroll($1::jsonb)`,
    [JSON.stringify({
      id: 'PR-P2', employeeId: 'E-1', month: '2027-01', status: 'pending',
      bonuses: 0, otherDeductions: 0, netSalary: 5415, applyGosiDeduction: true,
    })]);
  await assert.rejects(asUser(db, U.manager,
    `select public.decide_hr_payroll(array['PR-P2'], 'approved')`), /generator cannot/);
  const decided = await asUser(db, U.manager2,
    `select public.decide_hr_payroll(array['PR-P2'], 'approved') as r`);
  assert.equal(decided.rows[0].r.decided, 1);
  await assert.rejects(asUser(db, U.accountant,
    `select public.record_hr_payroll_payment('PR-P2', 'PAY-1', 5415, 'transfer')`),
    /admin or manager/);
  const paid = await asUser(db, U.manager,
    `select public.record_hr_payroll_payment('PR-P2', 'PAY-1', 5415, 'transfer') as r`);
  assert.equal(paid.rows[0].r.payroll.status, 'paid');
  // Resident: no employee deduction, employer hazards 2% only.
  const resident = await generateAndApprove(db, {
    employeeId: 'E-2', month: '2027-01', net: 6000, payrollId: 'PR-P3',
  });
  assert.equal(Number(resident.rows[0].result.payrolls[0].gosiDeduction), 0);
  assert.equal(Number(resident.rows[0].result.payrolls[0].employerGosiAmount), 120);
  // Disabling GOSI without a documented reason is refused server-side.
  await assert.rejects(generateAndApprove(db, {
    month: '2027-02', net: 6000, payrollId: 'PR-P4', applyGosi: false,
  }), /documented reason/);
  await db.close();
});

test('employee file validation and soft delete with audit fields', async () => {
  const { db } = await setupDb();
  await assert.rejects(insertRecord(db, U.accountant, 'jilco_hr_employees', 'E-DUP', {
    name: 'Dup', role: 'technician', status: 'active', phone: '0511111111',
    basicSalary: 1000, joinDate: '2027-01-01', custodyItems: [],
  }), /phone already registered/);
  await assert.rejects(insertRecord(db, U.accountant, 'jilco_hr_employees', 'E-IBAN', {
    name: 'Bad Iban', role: 'technician', status: 'active', phone: '0533333333',
    basicSalary: 1000, iban: 'SA123', joinDate: '2027-01-01', custodyItems: [],
  }), /IBAN must be SA/);
  await assert.rejects(insertRecord(db, U.accountant, 'jilco_hr_employees', 'E-ZERO', {
    name: 'Zero', role: 'technician', status: 'active', phone: '0544444444',
    basicSalary: 0, joinDate: '2027-01-01', custodyItems: [],
  }), /Zero basic salary/);
  const ok = await insertRecord(db, U.accountant, 'jilco_hr_employees', 'E-3', {
    name: 'New Hire', role: 'admin', status: 'active', phone: '0555555555',
    nationalId: '1033333333', nationalIdType: 'saudi', basicSalary: 3000,
    housingAllowance: 750, iban: 'SA12 3456 7890 1234 5678 9012',
    bankName: 'مصرف الراجحي', iqamaExpiry: '2027-03-01',
    joinDate: '2027-01-01', custodyItems: [],
  });
  assert.equal(ok.rows[0].data.iban, 'SA1234567890123456789012');
  // Hard delete is refused for every HR collection; soft delete needs reason.
  const deleted = await asUser(db, U.manager,
    `delete from public.jilco_realtime_data where record_id = 'E-3' returning record_id`);
  assert.equal(deleted.rows.length, 0, 'RLS must refuse HR hard delete');
  await assert.rejects(asUser(db, U.manager,
    `update public.jilco_realtime_data
        set data = data || jsonb_build_object('deletedAt', now()::text)
      where record_id = 'E-3'`), /Soft delete requires a reason/);
  await asUser(db, U.manager,
    `update public.jilco_realtime_data
        set data = data || jsonb_build_object(
          'deletedAt', now()::text, 'deleteReason', 'سجل تجريبي مكرر')
      where record_id = 'E-3'`);
  const soft = await getRecord(db, 'jilco_hr_employees', 'E-3');
  assert.equal(soft.deletedBy, U.manager);
  assert.ok(soft.deletedAt && soft.deleteReason);
  await db.close();
});
