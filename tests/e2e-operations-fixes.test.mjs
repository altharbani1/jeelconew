import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computeProjectFinance, contractDeliveryDate, derivedPurchaseStatus,
  effectiveContractBeforeTax, endOfServiceAmount, inventoryStockState,
  matchPurchaseProduct, normalizeEmployeeStatus, payrollProration,
  purchaseDueAmount, purchaseStockPlan, riyadhDateString,
  subcontractAdvanceRecoveryCap, subcontractRemaining, subcontractStats,
  validateProjectContract,
} from '../lib/projectFinance.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// 45: Riyadh date (22:30 UTC = 01:30 next day in Riyadh).
assert.equal(riyadhDateString(new Date('2027-01-01T22:30:00Z')), '2027-01-02');
for (const file of ['components/PurchaseModule.tsx', 'components/InventoryModule.tsx',
  'components/SubcontractModule.tsx', 'components/HRModule.tsx', 'components/ExpenseModule.tsx']) {
  assert.ok(!read(file).includes("toISOString().split('T')[0]"), `${file} uses Riyadh today`);
}

// 14/42: draft/cancelled contract cannot start a project; duplicate blocked;
// delivery date from contract (explicit or duration); amendment value wins.
assert.match(validateProjectContract({ contract: { id: 'C1', status: 'draft' } }), /مسودة/);
assert.match(validateProjectContract({ contract: { id: 'C1', status: 'cancelled' } }), /ملغي/);
assert.equal(validateProjectContract({ contract: { id: 'C1', status: 'active' } }), '');
assert.match(validateProjectContract({
  contract: { id: 'C1', status: 'approved' },
  projects: [{ id: 'P1', contractId: 'C1', number: 'PRJ-1' }],
}), /مسبقًا/);
assert.equal(contractDeliveryDate({ expectedDeliveryDate: '2027-06-01' }), '2027-06-01');
assert.equal(contractDeliveryDate({ date: '2027-01-15', durationMonths: 6 }), '2027-07-15');
assert.equal(effectiveContractBeforeTax(
  { id: 'C1', valueBeforeTax: 100000, amendments: [{ status: 'approved', newTotalValue: 138000, date: '2027-02-01' }] },
  { contractValueBeforeTax: 100000 }), 120000);

// 15: approved unpaid purchase is actual once, not actual+committed;
// issued tax notes adjust project invoiced/receivable.
const finance = computeProjectFinance({
  project: { id: 'P1', contractValueBeforeTax: 100000, costBudget: { purchases: 60000 } },
  invoices: [{ id: 'I1', number: 'INV-1', projectId: 'P1', grandTotal: 46000, paidAmount: 46000, status: 'paid' }],
  taxNotes: [
    { id: 'N1', kind: 'credit', status: 'issued', originalInvoiceNumber: 'INV-1', grandTotal: 11500 },
    { id: 'N2', kind: 'debit', status: 'draft', originalInvoiceNumber: 'INV-1', grandTotal: 9999 },
  ],
  purchases: [{ id: 'PU1', projectId: 'P1', totalAmount: 40000, taxAmount: 6000, grandTotal: 46000, paidAmount: 0, status: 'approved' }],
  supplierPayments: [],
});
assert.equal(finance.categories.purchases.actual, 40000);
assert.equal(finance.categories.purchases.committed, 0, 'unpaid remainder is not double-counted');
assert.equal(finance.categories.purchases.variance, 20000);
assert.equal(finance.invoiced, 34500, 'credit note reduces invoiced');
assert.equal(finance.receivable, 0);
assert.equal(finance.taxNoteAdjustment, -11500);

// 18/35: duplicate lines aggregate; matching by part+supplier, not name
// alone; ambiguous/unmatched lines are reported, never silently stocked.
const products = [
  { id: 'A', name: 'كابل', partNumber: 'CB-1', supplierId: 'S1', currentQuantity: 0 },
  { id: 'B', name: 'كابل', partNumber: 'CB-2', supplierId: 'S1', currentQuantity: 0 },
  { id: 'C', name: 'محرك', partNumber: 'MT-1', supplierId: 'S2', currentQuantity: 0 },
];
const plan = purchaseStockPlan([
  { description: 'كابل', details: 'CB-1', quantity: 2 },
  { description: 'كابل', details: 'CB-1', quantity: 3 },
  { description: 'كابل', quantity: 1 },
  { description: 'محرك', details: 'MT-1', quantity: 1 },
], products, 'S1');
assert.deepEqual(plan.matched.map(e => [e.product.id, e.quantity]), [['A', 5]]);
assert.equal(plan.unmatched.length, 2, 'ambiguous name and other-supplier part do not match');
assert.equal(matchPurchaseProduct({ description: 'كابل', partNumber: 'CB-2' }, products, 'S1').id, 'B');
const purchaseSource = read('components/PurchaseModule.tsx');
assert.match(purchaseSource, /لا يمكن اعتماد الفاتورة: بنود غير مطابقة/);
assert.match(purchaseSource, /stockSyncKeys/, 'stock retry is detected, not double-counted');
assert.match(purchaseSource, /إدخال\/عكس المخزون لم يكتمل/, 'stock failure is surfaced for retry');
assert.match(purchaseSource, /عكس مخزون فاتورة شراء/, 'edit/delete reverses stock');
assert.match(purchaseSource, /دفعة مورد مرتبطة/, 'invoice with supplier payments cannot be deleted into orphans');

// 35: manually-paid without a payment stays due; status derives from payments.
assert.equal(purchaseDueAmount({ id: 'X', grandTotal: 11500, paidAmount: 11500, status: 'paid' }, []), 11500);
assert.equal(derivedPurchaseStatus({ id: 'X', grandTotal: 11500, status: 'paid' }, []), 'approved');
assert.equal(purchaseDueAmount(
  { id: 'X', grandTotal: 11500, status: 'approved' },
  [{ invoiceId: 'X', amount: 1500 }]), 10000);

// 19/37: advance recovery capped at advance actually paid minus prior
// recoveries; remaining measured on certified gross; stats exclude
// draft/cancelled contracts entirely.
const subcontract = {
  id: 'SUB1', status: 'active', totalAmount: 100000,
  payments: [
    { id: 'p1', status: 'paid', grossWorkValue: 40000, amount: 30000, advanceRecoveryAmount: 5000 },
    { id: 'p2', status: 'approved', grossWorkValue: 10000, amount: 9000, advanceRecoveryAmount: 2000 },
  ],
};
assert.equal(subcontractRemaining(subcontract), 50000, 'not inflated by net paid');
assert.equal(subcontractAdvanceRecoveryCap(subcontract, [
  { subcontractId: 'SUB1', type: 'advance', status: 'paid', amount: 20000 },
  { subcontractId: 'SUB1', type: 'advance', status: 'approved', amount: 99999 },
]), 13000);
assert.equal(subcontractAdvanceRecoveryCap(subcontract, []), 0, 'no paid advance, no recovery');
const stats = subcontractStats([
  subcontract,
  { id: 'D', status: 'draft', totalAmount: 50000, payments: [{ status: 'pending', amount: 7000, dueDate: '2020-01-01' }] },
  { id: 'C', status: 'cancelled', totalAmount: 60000, payments: [{ status: 'paid', amount: 8000 }] },
], '2027-01-02');
assert.equal(stats.totalCommitted, 100000);
assert.equal(stats.totalPaid, 30000);
assert.equal(stats.totalPending, 0, 'pending is awaiting approval only');
assert.equal(stats.totalApproved, 9000, 'approved awaiting payment is separate');
assert.equal(stats.totalUnpaid, 9000);
assert.equal(stats.overduePending, 0);

// 20/38: EOS stops at termination and follows reason; vacation/on_leave
// unified; payroll prorates join month and unpaid leave, paid leave full.
assert.equal(normalizeEmployeeStatus('on_leave'), 'vacation');
const eosEmployer = endOfServiceAmount({ joinDate: '2020-01-01', endDate: '2025-01-01', salary: 10000, reason: 'employer' });
const eosResign = endOfServiceAmount({ joinDate: '2020-01-01', endDate: '2025-01-01', salary: 10000, reason: 'resignation' });
assert.ok(eosEmployer > eosResign && eosResign > 0);
assert.equal(endOfServiceAmount({ joinDate: '2020-01-01', endDate: '2025-01-01', salary: 10000, reason: 'article80' }), 0);
assert.equal(endOfServiceAmount({ joinDate: '2026-01-01', endDate: '2027-01-01', salary: 10000, reason: 'resignation' }), 0);
const joinMidMonth = payrollProration(
  { id: 'E1', status: 'active', joinDate: '2027-01-16' }, '2027-01', []);
assert.equal(joinMidMonth.eligible, true);
assert.equal(joinMidMonth.payableDays, 16);
assert.ok(Math.abs(joinMidMonth.factor - 16 / 31) < 1e-9);
assert.equal(payrollProration(
  { id: 'E1', status: 'on_leave', joinDate: '2020-01-01' }, '2027-01', []).factor, 1,
  'paid leave stays in payroll at full fixed salary');
const unpaid = payrollProration(
  { id: 'E1', status: 'vacation', joinDate: '2020-01-01' }, '2027-01',
  [{ employeeId: 'E1', status: 'approved', type: 'unpaid', startDate: '2027-01-01', endDate: '2027-01-10' }]);
assert.equal(unpaid.payableDays, 21);
assert.equal(payrollProration(
  { id: 'E1', status: 'active', joinDate: '2027-02-01' }, '2027-01', []).eligible, false);

// 36: one reorder rule (explicit level only) + negative state/filter.
assert.equal(inventoryStockState({ currentQuantity: 3 }), 'ok', 'no hidden default limit');
assert.equal(inventoryStockState({ currentQuantity: 3, reorderLevel: 5 }), 'low');
assert.equal(inventoryStockState({ currentQuantity: -2, reorderLevel: 5 }), 'negative');
assert.equal(inventoryStockState({ currentQuantity: 0 }), 'out');
assert.match(read('components/InventoryModule.tsx'), /value="negative"/);

// 22/30/39/41/44: UI gates and labels in the owned modules.
assert.match(purchaseSource, /canApprovePurchases = hasPermission\('approve_payments'\)/);
assert.match(purchaseSource, /canDeletePurchases = hasPermission\('delete_records'\)/);
assert.match(purchaseSource, /currentUser\?\.name/, 'purchase header shows current user');
assert.ok(!purchaseSource.includes('>Mohammed<'), 'no fixed Mohammed header');
assert.match(read('components/InventoryModule.tsx'), /canAdjustStock/);
const projectSource = read('components/ProjectModule.tsx');
assert.match(projectSource, /المشروع مقفل؛ لا تُعدّل/);
assert.match(projectSource, /دور حسابك .* غير معروف/);
assert.match(projectSource, /contractDeliveryDate\(contract\)/);
for (const file of ['components/PurchaseModule.tsx', 'components/InventoryModule.tsx',
  'components/ProjectModule.tsx', 'components/ExpenseModule.tsx']) {
  assert.match(read(file), /print:\[&_td\]:whitespace-normal/, `${file} wide tables wrap in print/PDF`);
}

// Year boundary: subcontract test opens 2027; proposed SQL opens the
// 2027 period and carries HR permission + payroll proration fixes.
assert.match(read('tests/subcontracts.test.mjs'), /period-2027/);
const sql = read('supabase/migrations/20270102112000_e2e_fixes_operations.sql');
assert.match(sql, /2027-01-01/);
assert.match(sql, /custom_permissions is null or 'view_hr'/);
assert.match(sql, /on_leave/);
assert.match(sql, /v_factor/);

console.log('PASS: e2e operations fixes (project/purchase/inventory/subcontract/HR)');
