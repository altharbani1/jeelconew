import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBankLedger, computeReceivables, computePayables, computeExpectedCashFlow,
  collectPendingApprovals, buildApprovalRecord, canApproveAmount, inventoryStock,
  endOfServiceAccrual, endOfServiceSummary, latePhases, monthlyCashSeries, periodRange,
} from '../lib/managerDashboard.mjs';

test('bank ledger: opening balance plus linked movements, unlinked separated', () => {
  const ledger = computeBankLedger({
    accounts: [{ id: 'bank1', name: 'الراجحي', type: 'bank', openingBalance: 100000 }],
    receipts: [
      { id: 'r1', amount: 5000, date: '2027-01-01', bankAccountId: 'bank1' },
      { id: 'r2', amount: 700, date: '2027-01-01' },
    ],
    expenses: [{ id: 'e1', amount: 2000, date: '2027-01-02', bankAccountId: 'bank1' }],
    supplierPayments: [{ id: 's1', amount: 1000, date: '2027-01-02', bankAccountId: 'bank1' }],
    employeePayments: [{ id: 'p1', amount: 500, date: '2027-01-02', bankAccountId: 'bank1' }],
  });
  assert.equal(ledger.accounts[0].balance, 101500);
  assert.equal(ledger.totalBalance, 101500);
  assert.equal(ledger.unlinkedCount, 1);
  assert.equal(ledger.unlinkedNet, 700);
});

test('receivables and payables derive from documents', () => {
  const receivables = computeReceivables({
    invoices: [
      { id: 'i1', number: 'INV-1', customerName: 'أ', grandTotal: 11500, paidAmount: 1500, dueDate: '2026-12-01', status: 'partial' },
      { id: 'i2', customerName: 'ب', grandTotal: 1000, paidAmount: 1000, status: 'paid' },
      { id: 'i3', customerName: 'ج', grandTotal: 500, status: 'cancelled' },
    ],
    claims: [{ id: 'c1', customerName: 'أ', claimAmount: 2000, paidAmount: 500, dueDate: '2027-01-20', status: 'submitted' }],
  }, '2027-01-02');
  assert.equal(receivables.total, 11500);
  assert.equal(receivables.overdue, 10000);
  assert.equal(receivables.topDebtors[0].customer, 'أ');
  assert.equal(receivables.topDebtors[0].amount, 11500);

  const payables = computePayables({
    purchaseInvoices: [
      { id: 'p1', grandTotal: 3000, paidAmount: 1000, status: 'approved' },
      { id: 'p2', grandTotal: 900, status: 'draft' },
    ],
    payrolls: [{ id: 'w1', netSalary: 4000, paidAmount: 1000, status: 'approved' }],
    subcontracts: [{ id: 's1', status: 'active', payments: [
      { id: 'sp1', amount: 800, status: 'approved' },
      { id: 'sp2', amount: 600, status: 'paid' },
    ] }],
  });
  assert.equal(payables.total, 5800);
});

test('expected cash flow is an estimate from due dates within horizon', () => {
  const flow = computeExpectedCashFlow({
    invoices: [{ id: 'i1', customerName: 'أ', grandTotal: 10000, paidAmount: 0, dueDate: '2027-01-20', status: 'pending' },
      { id: 'i2', customerName: 'ب', grandTotal: 9000, dueDate: '2027-03-01', status: 'pending' }],
    purchaseInvoices: [{ id: 'p1', grandTotal: 3000, paidAmount: 0, dueDate: '2027-01-10', status: 'approved' }],
    payrolls: [{ id: 'w1', netSalary: 4000, month: '2027-01', status: 'approved' }],
  }, '2027-01-02', 30);
  assert.equal(flow.estimate, true);
  assert.equal(flow.inflow, 10000);
  assert.equal(flow.outflow, 7000);
  assert.equal(flow.net, 3000);
});

test('approvals collect pending states, skip decided, escalate old, enforce limits', () => {
  const items = collectPendingApprovals({
    purchaseInvoices: [{ id: 'p1', number: 'PI-1', grandTotal: 60000, status: 'draft', createdAt: '2026-12-29T00:00:00Z' }],
    contracts: [{ id: 'c1', number: 'CT-1', totalValue: 100000, status: 'draft', date: '2027-01-01' }],
    claims: [{ id: 'cl1', claimAmount: 5000, status: 'submitted', date: '2027-01-01', updatedAt: '2027-01-01T08:00:00Z' }],
    approvals: [{ documentType: 'claim', documentId: 'cl1', status: 'approved', decidedAt: '2027-01-01T09:00:00Z' }],
    payrolls: [
      { id: 'w1', month: '2026-12', netSalary: 3000, status: 'draft' },
      { id: 'w2', month: '2026-12', netSalary: 2000, status: 'pending' },
    ],
  }, '2027-01-02T00:00:00Z');
  assert.equal(items.length, 3);
  assert.equal(items[0].documentType, 'purchase_invoice');
  assert.equal(items[0].escalated, true);
  assert.equal(items.find(i => i.documentType === 'payroll').amount, 5000);
  assert.equal(canApproveAmount('manager', 60000), false);
  assert.equal(canApproveAmount('manager', 40000), true);
  assert.equal(canApproveAmount('admin', 999999), true);
  assert.throws(() => buildApprovalRecord(items[0], 'rejected', { id: 'u1' }, ''));
  const record = buildApprovalRecord(items[0], 'approved', { id: 'u1', name: 'محمد', role: 'admin' });
  assert.equal(record.status, 'approved');
  assert.equal(record.decidedByName, 'محمد');
});

test('inventory reorder level and value', () => {
  const stock = inventoryStock({
    products: [
      { id: 'a', name: 'محرك', purchasePrice: 100, currentQuantity: 3, reorderLevel: 5, reorderQuantity: 10 },
      { id: 'b', name: 'حبل', purchasePrice: 50, reorderLevel: 2 },
    ],
    transactions: [
      { id: 't1', productId: 'b', type: 'in', quantity: 10 },
      { id: 't2', productId: 'b', type: 'out', quantity: 4 },
    ],
  });
  assert.equal(stock[0].belowReorder, true);
  assert.equal(stock[0].value, 300);
  assert.equal(stock[1].quantity, 6);
  assert.equal(stock[1].belowReorder, false);
});

test('end of service accrual follows half month then full month', () => {
  const junior = endOfServiceAccrual(
    { id: 'e1', name: 'أ', status: 'active', joinDate: '2025-01-02', basicSalary: 4000, housingAllowance: 1000 },
    '2027-01-02');
  assert.ok(Math.abs(junior.accrued - 5000) < 30, String(junior.accrued));
  const senior = endOfServiceAccrual(
    { id: 'e2', name: 'ب', status: 'active', joinDate: '2020-01-02', basicSalary: 6000 },
    '2027-01-02');
  // 5 years x 0.5 + 2 years x 1 = 4.5 months
  assert.ok(Math.abs(senior.accrued - 27000) < 120, String(senior.accrued));
  const summary = endOfServiceSummary([
    { id: 'e1', status: 'active', joinDate: '2025-01-02', basicSalary: 4000 },
    { id: 'e3', status: 'terminated', joinDate: '2020-01-02', basicSalary: 9000 },
  ], '2027-01-02');
  assert.equal(summary.rows.length, 1);
});

test('late phases, monthly series and period ranges', () => {
  const late = latePhases([
    { id: 'ph1', projectId: 'pr1', name: 'تركيب', status: 'in_progress', endDate: '2026-12-20' },
    { id: 'ph2', projectId: 'pr1', name: 'تسليم', status: 'completed', endDate: '2026-12-20' },
  ], [{ id: 'pr1', name: 'مشروع أ' }], '2027-01-02');
  assert.equal(late.length, 1);
  assert.equal(late[0].lateDays, 13);
  assert.equal(late[0].projectName, 'مشروع أ');

  const series = monthlyCashSeries({
    receipts: [{ amount: 1000, date: '2027-01-01' }],
    expenses: [{ amount: 400, date: '2026-12-15' }],
  }, '2027-01-02', 6);
  assert.equal(series.length, 6);
  assert.equal(series[5].inflow, 1000);
  assert.equal(series[4].outflow, 400);

  assert.deepEqual(periodRange('month', '2027-01-02'), { from: '2027-01-01', to: '2027-01-02' });
  assert.deepEqual(periodRange('quarter', '2027-05-10'), { from: '2027-04-01', to: '2027-05-10' });
});
