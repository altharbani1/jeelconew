import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const FILES = {
  hr: 'components/HRModule.tsx',
  inventory: 'components/InventoryModule.tsx',
  users: 'components/UserManagementModule.tsx',
  company: 'components/CompanyProfileModule.tsx',
  activity: 'components/ActivityLogModule.tsx',
};

test('HR, inventory and admin modules share the JEELCO Tajawal voucher design', async () => {
  const sources = await Promise.all(Object.values(FILES).map(read));
  for (const source of sources) {
    assert.match(source, /voucherFontStyle/);
    assert.match(source, /voucherBtnPrimaryClass/);
    assert.match(source, /brand-navy|#1b2b5b/);
    assert.match(source, /brand-teal|#087474/);
    assert.match(source, /bg-brand-surface/);
    assert.doesNotMatch(source, /jilco-|gold-|font-mono|rounded-xl|rounded-2xl|opacity-0|group-hover/);
  }
});

test('HR covers employees, payrolls, loans, attendance, leaves and commissions with filters and stats', async () => {
  const hr = await read(FILES.hr);
  for (const label of ['الموظفون', 'الرواتب', 'السلف', 'الحضور', 'الإجازات', 'العمولات']) {
    assert.match(hr, new RegExp(label));
  }
  for (const id of ['hr-employee-search', 'hr-employee-status-filter', 'hr-commission-status-filter',
    'hr-loan-status-filter', 'hr-attendance-month-filter', 'hr-leave-status-filter']) {
    assert.match(hr, new RegExp(id));
  }
  assert.match(hr, /<VoucherStats/);
  assert.match(hr, /filteredCommissions/);
  assert.match(hr, /filteredLoans/);
  assert.match(hr, /filteredAttendance/);
  assert.match(hr, /filteredLeaves/);
  // mobile bottom nav with overflow sheet, no clipped tabs
  assert.match(hr, /تنقل الموارد البشرية/);
  assert.match(hr, /HR_TABS\.slice\(4\)/);
  assert.match(hr, /المزيد/);
  // no fabricated seed employee
  assert.doesNotMatch(hr, /INITIAL_EMPLOYEES|محمد علي/);
});

test('HR forms save from the top and payroll print stays disabled before approval', async () => {
  const hr = await read(FILES.hr);
  for (const handler of ['handleSaveEmployee', 'handleSaveCommission', 'handleSaveLoan', 'handleSaveAttendance', 'handleSaveLeave']) {
    const uses = hr.match(new RegExp(`onClick=\\{${handler}\\}`, 'g')) || [];
    assert.ok(uses.length >= 2, `${handler} should be reachable from form top and bottom`);
  }
  assert.match(hr, /احفظ واعتمد المسير أولًا/);
  assert.match(hr, /disabled=\{generatedPayrolls\.some\(record => record\.status === 'pending'\)/);
  assert.match(hr, /<ShareButton disabled=\{hasPending\}/);
  assert.match(hr, /مسودة غير محفوظة — احفظ واعتمد المسير أولًا/);
  // approved register, payslip, commission slip and employee statement print docs
  assert.match(hr, /طباعة المسير المعتمد/);
  assert.match(hr, /kind: 'payslip'/);
  assert.match(hr, /كشف راتب/);
  assert.match(hr, /كشف عمولة/);
  assert.match(hr, /id="printable-area"[^>]*jf-print-doc/);
  // national id is masked in the printed statement
  assert.match(hr, /maskId\(employee\.nationalId\)/);
  // focus trap must target the whole dialog, not the new save-on-top header
  assert.match(hr, /closest\('\[role="dialog"\]'\)/);
  assert.doesNotMatch(hr, /رقم الهوية\/الإقامة: \{employee\.nationalId\}/);
});

test('inventory has stock stats, filters, safe adjustment and a print report', async () => {
  const inventory = await read(FILES.inventory);
  assert.match(inventory, /قيمة المخزون بسعر الشراء/);
  assert.match(inventory, /inventory-stock-filter/);
  assert.match(inventory, /inventory-type-filter/);
  assert.match(inventory, /inventory-source-filter/);
  // an out-adjustment larger than the balance is rejected, never clamped
  assert.match(inventory, /adjustType === 'out' && adjustQuantity > qty\(adjustProduct\)/);
  assert.doesNotMatch(inventory, /Math\.max\(0, \(adjustProduct\.currentQuantity/);
  assert.match(inventory, /adjustSaving/);
  assert.match(inventory, /disabled=\{adjustSaving \|\| adjustInvalid\}/);
  assert.match(inventory, /id="printable-area"[^>]*jf-print-doc/);
  assert.match(inventory, /تنقل المخزون/);
});

test('user management shows clear permissions and never exposes passwords', async () => {
  const users = await read(FILES.users);
  assert.match(users, /<VoucherStats/);
  assert.match(users, /users-role-filter/);
  assert.match(users, /users-status-filter/);
  assert.match(users, /عرض الصلاحيات بالتفصيل/);
  assert.match(users, /effectivePermissions/);
  assert.match(users, /صلاحيات مخصصة يدويًا/);
  assert.match(users, /لا يمكنك حذف حسابك الحالي/);
  assert.match(users, /لا يمكن حذف آخر مدير نظام نشط/);
  assert.doesNotMatch(users, /\{user\.password\}/);
  assert.match(users, /autoComplete="new-password"/);
  // permission comparison must not mutate state or role defaults
  assert.match(users, /\[\.\.\.selectedPermissions\]\.sort\(\)/);
  assert.doesNotMatch(users, /selectedPermissions\.sort\(\)/);
});

test('company profile masks bank secrets and blocks print while unsaved', async () => {
  const company = await read(FILES.company);
  assert.match(company, /اكتمال الملف/);
  assert.match(company, /printBlocked = dirty \|\| saving \|\| uploadingImage/);
  assert.match(company, /احفظ ملف الشركة أولًا/);
  assert.match(company, /<ShareButton disabled=\{printBlocked\}/);
  assert.match(company, /type=\{visible \? 'text' : 'password'\}/);
  assert.match(company, /maskTail\(bank\.iban\)/);
  assert.match(company, /id="printable-area"[^>]*jf-print-doc/);
  assert.match(company, /jf-draft-banner/);
});

test('activity log redacts secrets, filters by date and prints a report', async () => {
  const activity = await read(FILES.activity);
  assert.match(activity, /redactSecrets/);
  assert.match(activity, /كلمة المرور/);
  assert.match(activity, /activity-from/);
  assert.match(activity, /activity-to/);
  assert.match(activity, /<VoucherStats/);
  assert.match(activity, /id="printable-area"[^>]*jf-print-doc/);
  assert.match(activity, /isAdmin && \(/);
  assert.doesNotMatch(activity, /\{log\.details\}/);
});
