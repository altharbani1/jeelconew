// Load-fix track A: business logic & reconciliation (A-01..A-10 and
// related edge cases E06/E07/E08/E15/E17/E23/E26/E27/E31/E32/E34/E38/
// E39/E42/E45/E47/E48). Each test names the finding it pins down.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeBankLedger, computeReceivables, computePayables, computeExpectedCashFlow,
  collectPendingApprovals, canApproveAmount, approvalLimitFor, inventoryStock,
  managerMoney, inPeriod, daysBetween, isValidDay,
} from '../lib/managerDashboard.mjs';
import {
  calculateInvoiceAmounts, calculateInvoiceLine, allocateInvoiceLineTaxes, zatcaQrText,
} from '../lib/invoiceCalculations.mjs';
import { adjustedInvoiceAmounts } from '../lib/taxNotes.mjs';
import {
  computeProjectFinance, purchasePaidAmount, purchaseDueAmount, derivedPurchaseStatus,
  subcontractStats, inventoryStockState,
} from '../lib/projectFinance.mjs';
import { validatePaymentTerms, paymentTermAmounts } from '../lib/contracts.mjs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const TODAY = '2027-01-02';

test('A-01 opening paid amount is never subtracted twice', () => {
  const r = computeReceivables({
    invoices: [{ id: 'a', number: 'INV-A', customerName: 'عميل', grandTotal: 10000, paidAmount: 4000, openingPaidAmount: 1500, status: 'partial', dueDate: '2026-12-01' }],
    claims: [], taxNotes: [],
  }, TODAY);
  assert.equal(r.total, 6000);
  const adjusted = adjustedInvoiceAmounts(
    { number: 'INV-A', grandTotal: 10000, taxAmount: 1304.35, paidAmount: 4000, openingPaidAmount: 1500, items: [] }, []);
  assert.equal(adjusted.paidAmount, 4000);
  assert.equal(adjusted.remaining, 6000);
});

test('A-02 supplier/employee payments with bankAccountId decrease liquidity; screens offer the selector', () => {
  const ledger = computeBankLedger({
    accounts: [{ id: 'b', openingBalance: 100000 }],
    receipts: [], expenses: [],
    supplierPayments: [{ id: 's', amount: 30000, date: '2026-12-01', bankAccountId: 'b' }],
    employeePayments: [{ id: 'e', amount: 20000, date: '2026-12-01', bankAccountId: 'b' }],
  }, TODAY);
  assert.equal(ledger.totalBalance, 50000);
  assert.equal(ledger.unlinkedCount, 0);
  assert.match(read('components/PurchaseModule.tsx'), /حساب صرف دفعة المورد/);
  assert.match(read('components/PurchaseModule.tsx'), /bankAccountId: e\.target\.value/);
  assert.match(read('components/HRModule.tsx'), /حساب صرف الرواتب/);
  assert.match(read('components/HRModule.tsx'), /bankAccountId: payrollBankAccountId/);
  assert.match(read('types.ts'), /interface SupplierPayment \{[^}]*bankAccountId/s);
  assert.match(read('types.ts'), /interface EmployeePayment \{[^}]*bankAccountId/s);
});

test('A-03 manager dashboard passes taxNotes/supplierPayments/allProjects like the project screen', () => {
  const dashboard = read('components/ManagerDashboard.tsx');
  assert.match(dashboard, /taxNotes, supplierPayments, allProjects: projectRows/);
  // Shared contract: legacy contract-linked claim counts in neither
  // project twice (with allProjects), exactly once across the pair
  // only via explicit projectId.
  const projectA = { id: 'PA', contractId: 'C1', contractValueBeforeTax: 100000 };
  const projectB = { id: 'PB', contractId: 'C1', contractValueBeforeTax: 100000 };
  const claims = [{ id: 'cl', contractId: 'C1', claimAmount: 50000, status: 'approved' }];
  const contract = { id: 'C1', valueBeforeTax: 100000, totalValue: 115000 };
  const claimed = [projectA, projectB].map(p => computeProjectFinance({
    project: p, contract, claims, allProjects: [projectA, projectB],
  }).claimed);
  assert.deepEqual(claimed, [0, 0], 'shared-contract legacy claim is not doubled');
});

test('A-04/E16 amount coincidence does not hide a claim; explicit link dedups up to invoice due', () => {
  const coincidence = computeReceivables({
    invoices: [{ id: 'a', number: 'INV-A', customerId: 'C1', customerName: 'عميل', grandTotal: 8000, paidAmount: 0, status: 'pending', dueDate: '2026-12-01' }],
    claims: [{ id: 'c', number: 'CL-1', customerId: 'C1', customerName: 'عميل', claimAmount: 8000, paidAmount: 0, status: 'approved', dueDate: '2026-12-01' }],
    taxNotes: [],
  }, TODAY);
  assert.equal(coincidence.total, 16000);
  const linkedPartial = computeReceivables({
    invoices: [{ id: 'a', number: 'INV-A', customerName: 'عميل', grandTotal: 8000, paidAmount: 5000, status: 'partial', dueDate: '2026-12-01' }],
    claims: [{ id: 'c', customerName: 'عميل', claimAmount: 8000, paidAmount: 0, status: 'approved', invoiceId: 'a', dueDate: '2026-12-01' }],
    taxNotes: [],
  }, TODAY);
  assert.equal(linkedPartial.total, 8000, 'invoice due 3000 + uncovered claim remainder 5000');
});

test('A-05/E11 customer credit is a visible negative row and offsets the same customer', () => {
  const r = computeReceivables({
    invoices: [
      { id: 'a', number: 'INV-A', customerId: 'C1', customerName: 'عميل', grandTotal: 10000, paidAmount: 15000, status: 'paid', dueDate: '2026-12-01' },
      { id: 'b', number: 'INV-B', customerId: 'C1', customerName: 'عميل', grandTotal: 5000, paidAmount: 0, status: 'pending', dueDate: '2026-12-01' },
      { id: 'c', number: 'INV-C', customerId: 'C2', customerName: 'آخر', grandTotal: 7000, paidAmount: 0, status: 'pending', dueDate: '2026-12-01' },
    ],
    claims: [], taxNotes: [],
  }, TODAY);
  assert.equal(r.grossTotal, 12000);
  assert.equal(r.creditBalance, 5000);
  assert.equal(r.total, 7000);
  assert.ok(r.rows.some(row => row.kind === 'customer_credit' && row.amount === -5000));
  const c1 = r.customerBalances.find(c => c.customerId === 'C1');
  assert.equal(c1.amount, 0);
  assert.equal(c1.creditBalance, 5000);
  // Cash flow: credit offsets only its own customer's inflow.
  const flow = computeExpectedCashFlow({
    invoices: [
      { id: 'a', number: 'INV-A', customerId: 'C1', customerName: 'عميل', grandTotal: 10000, paidAmount: 15000, status: 'paid', dueDate: '2026-12-01' },
      { id: 'b', number: 'INV-B', customerId: 'C1', customerName: 'عميل', grandTotal: 5000, paidAmount: 0, status: 'pending', dueDate: '2026-12-01' },
      { id: 'c', number: 'INV-C', customerId: 'C2', customerName: 'آخر', grandTotal: 7000, paidAmount: 0, status: 'pending', dueDate: '2026-12-01' },
    ],
    claims: [], taxNotes: [], purchaseInvoices: [], payrolls: [], subcontracts: [],
  }, TODAY, 30);
  assert.equal(flow.grossInflow, 12000);
  assert.equal(flow.creditApplied, 5000);
  assert.equal(flow.inflow, 7000);
});

test('A-06/E18/E19/E20 manual paid status never hides a remainder', () => {
  const claim = computeReceivables({
    invoices: [], taxNotes: [],
    claims: [{ id: 'c', customerName: 'عميل', claimAmount: 10000, paidAmount: 6000, status: 'paid', dueDate: '2026-12-01' }],
  }, TODAY);
  assert.equal(claim.total, 4000);

  const purchase = { id: 'p', grandTotal: 10000, paidAmount: 8000, status: 'paid', date: '2026-12-01' };
  assert.equal(computePayables({
    purchaseInvoices: [purchase], payrolls: [], subcontracts: [],
  }).supplierDue, 2000);
  assert.equal(computeExpectedCashFlow({
    invoices: [], claims: [], taxNotes: [], purchaseInvoices: [purchase],
    payrolls: [], subcontracts: [],
  }, TODAY, 30).outflow, 2000);

  const payroll = { id: 'w', netSalary: 10000, paidAmount: 8000, status: 'paid', month: '2026-12' };
  assert.equal(computePayables({
    purchaseInvoices: [], payrolls: [payroll], subcontracts: [],
  }).payrollDue, 2000);
  assert.equal(computeExpectedCashFlow({
    invoices: [], claims: [], taxNotes: [], purchaseInvoices: [],
    payrolls: [payroll], subcontracts: [],
  }, TODAY, 30).outflow, 2000);
});

test('A-07/E24 bank ledger is as-of today; future movements are separate', () => {
  const ledger = computeBankLedger({
    accounts: [{ id: 'b', openingBalance: 100000 }],
    receipts: [{ id: 'r', amount: 50000, date: '2027-02-01', bankAccountId: 'b' }],
    expenses: [{ id: 'e', amount: 10000, date: '2027-01-02', bankAccountId: 'b' }],
    supplierPayments: [], employeePayments: [],
  }, TODAY);
  assert.equal(ledger.totalBalance, 90000);
  assert.equal(ledger.futureCount, 1);
  assert.equal(ledger.futureNet, 50000);
  assert.equal(ledger.accounts[0].futureBalance, 140000);
});

test('A-08/E21 purchase dueDate drives cash flow; type and screen carry it', () => {
  const flow = computeExpectedCashFlow({
    invoices: [], claims: [], taxNotes: [], payrolls: [], subcontracts: [],
    purchaseInvoices: [
      { id: 'far', grandTotal: 10000, paidAmount: 0, status: 'approved', date: '2026-12-01', dueDate: '2027-03-01' },
      { id: 'near', grandTotal: 4000, paidAmount: 0, status: 'approved', date: '2026-12-01', dueDate: '2027-01-20' },
      { id: 'legacy', grandTotal: 1000, paidAmount: 0, status: 'approved', date: '2026-12-01' },
    ],
  }, TODAY, 30);
  assert.equal(flow.outflow, 5000, 'far due date excluded, legacy falls back to invoice date');
  assert.match(read('types.ts'), /interface PurchaseInvoice \{[^}]*dueDate\?/s);
  assert.match(read('components/PurchaseModule.tsx'), /تاريخ استحقاق فاتورة الشراء/);
});

test('A-09/E47 payables read actual supplier payments, not the paidAmount field', () => {
  const purchase = { id: 'p', grandTotal: 11500, paidAmount: 11500, status: 'paid', date: '2026-12-01' };
  assert.equal(computePayables({
    purchaseInvoices: [purchase], payrolls: [], subcontracts: [], supplierPayments: [],
  }).supplierDue, 11500, 'paid status with no payments is fully due');
  assert.equal(computePayables({
    purchaseInvoices: [purchase], payrolls: [], subcontracts: [],
    supplierPayments: [{ id: 's1', invoiceId: 'p', amount: 1500, date: '2026-12-05' }],
  }).supplierDue, 10000);
  assert.equal(purchasePaidAmount(purchase, []), 0);
  assert.equal(purchaseDueAmount(purchase, []), 11500);
  assert.equal(derivedPurchaseStatus(purchase, []), 'approved');
});

test('A-10/E30 top debtors group by customerId, not name', () => {
  const r = computeReceivables({
    invoices: [
      { id: 'a', number: 'INV-A', customerId: 'C1', customerName: 'شركة واحدة', grandTotal: 7000, paidAmount: 0, status: 'pending', dueDate: '2026-12-01' },
      { id: 'b', number: 'INV-B', customerId: 'C2', customerName: 'شركة واحدة', grandTotal: 3000, paidAmount: 0, status: 'pending', dueDate: '2026-12-01' },
    ],
    claims: [], taxNotes: [],
  }, TODAY);
  assert.equal(r.topDebtors.length, 2);
  assert.deepEqual(r.topDebtors.map(d => [d.customerId, d.amount]), [['C1', 7000], ['C2', 3000]]);
});

test('A-10/E36 legacy approval without fingerprint does not hide a later edit', () => {
  const approval = {
    documentType: 'purchase_invoice', documentId: 'p1', status: 'approved',
    decidedAt: '2026-12-21T08:00:00.000Z',
  };
  const noStamp = collectPendingApprovals({
    purchaseInvoices: [{ id: 'p1', number: 'PI-1', grandTotal: 99999, status: 'draft', date: '2026-12-20' }],
    approvals: [approval],
  }, '2027-01-02T00:00:00Z');
  assert.equal(noStamp.length, 1, 'missing updatedAt cannot prove no edit');
  assert.equal(noStamp[0].legacyDecisionWithoutFingerprint, true);
  const editedAfter = collectPendingApprovals({
    purchaseInvoices: [{ id: 'p1', number: 'PI-1', grandTotal: 99999, status: 'draft', date: '2026-12-20', updatedAt: '2026-12-22T08:00:00Z' }],
    approvals: [approval],
  }, '2027-01-02T00:00:00Z');
  assert.equal(editedAfter.length, 1);
  const untouched = collectPendingApprovals({
    purchaseInvoices: [{ id: 'p1', number: 'PI-1', grandTotal: 5000, status: 'draft', date: '2026-12-20', updatedAt: '2026-12-20T08:00:00Z' }],
    approvals: [approval],
  }, '2027-01-02T00:00:00Z');
  assert.equal(untouched.length, 0, 'provably untouched stays decided');
});

test('A-10/E10 ZATCA QR truncates >255-byte seller name safely', () => {
  const qr = zatcaQrText({
    sellerName: 'شركة '.repeat(60), vatNumber: '311834758800003',
    timestamp: '2027-01-02T09:00:00', total: 115, taxAmount: 15,
  });
  const binary = atob(qr);
  assert.equal(binary.charCodeAt(0), 1);
  const nameLength = binary.charCodeAt(1);
  assert.ok(nameLength <= 255, `name field length ${nameLength}`);
  // The truncated name is valid UTF-8 (no split code point).
  const nameBytes = Uint8Array.from(binary.slice(2, 2 + nameLength), c => c.charCodeAt(0));
  assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(nameBytes));
});

test('E06 undefined isTaxInclusive means VAT-exclusive, consistently', () => {
  assert.equal(calculateInvoiceAmounts([{ total: 115 }], 0, undefined).grandTotal, 132.25);
  assert.equal(calculateInvoiceAmounts([{ total: 115 }], 0, false).grandTotal, 132.25);
  assert.equal(calculateInvoiceAmounts([{ total: 115 }], 0, true).grandTotal, 115);
  assert.equal(calculateInvoiceLine({ quantity: 1, unitPrice: 115 }, undefined).total, 132.25);
});

test('E07/E08 halala rounding is consistent and sign-symmetric', () => {
  assert.equal(managerMoney(1.005), 1.01);
  assert.equal(managerMoney(-1.005), -1.01);
  assert.equal(managerMoney(2.675), 2.68);
  const items = [0.05, 0.05, 0.05].map(t => ({ quantity: 1, unitPrice: t }));
  const invoice = calculateInvoiceAmounts(items.map(i => ({ total: i.unitPrice })), 0, false);
  const allocated = allocateInvoiceLineTaxes(items, 0, false);
  assert.equal(invoice.taxAmount, 0.02);
  assert.equal(
    Math.round(allocated.reduce((s, l) => s + l.taxAmount, 0) * 100) / 100,
    invoice.taxAmount, 'allocated line taxes sum to invoice tax');
});

test('E15 tax notes on a cancelled invoice keep their signed effect', () => {
  const base = {
    invoices: [{ id: 'a', number: 'INV-A', customerName: 'عميل', customerId: 'C1', grandTotal: 10000, paidAmount: 0, status: 'cancelled' }],
    claims: [],
  };
  const debit = computeReceivables({
    ...base,
    taxNotes: [{ id: 'n', kind: 'debit', status: 'issued', originalInvoiceNumber: 'INV-A', grandTotal: 2000, customerName: 'عميل', customerId: 'C1', date: '2026-12-15' }],
  }, TODAY);
  assert.equal(debit.total, 2000);
  const credit = computeReceivables({
    ...base,
    taxNotes: [{ id: 'n', kind: 'credit', status: 'issued', originalInvoiceNumber: 'INV-A', grandTotal: 2000, customerName: 'عميل', customerId: 'C1', date: '2026-12-15' }],
  }, TODAY);
  assert.equal(credit.creditBalance, 2000);
  assert.equal(credit.total, -2000);
});

test('E17 claim linked to a fully-paid invoice shows its remainder', () => {
  const r = computeReceivables({
    invoices: [{ id: 'a', number: 'INV-A', customerId: 'C1', customerName: 'عميل', grandTotal: 8000, paidAmount: 8000, status: 'paid', dueDate: '2026-12-01' }],
    claims: [{ id: 'c', number: 'CL-1', customerId: 'C1', customerName: 'عميل', claimAmount: 8000, paidAmount: 0, status: 'approved', invoiceId: 'a', dueDate: '2026-12-01' }],
    taxNotes: [],
  }, TODAY);
  assert.equal(r.total, 8000);
  assert.equal(r.rows[0].kind, 'claim');
});

test('E23 draft subcontract approved certificate is not an obligation', () => {
  const subcontracts = [{ id: 's', status: 'draft', payments: [{ id: 'p', amount: 9000, status: 'approved', dueDate: '2026-12-01' }] }];
  assert.equal(computePayables({
    purchaseInvoices: [], payrolls: [], subcontracts,
  }).subcontractDue, 0);
  assert.equal(computeExpectedCashFlow({
    invoices: [], claims: [], taxNotes: [], purchaseInvoices: [], payrolls: [], subcontracts,
  }, TODAY, 30).outflow, 0);
});

test('E26 negative amounts are flagged/excluded, never silently reversed', () => {
  const ledger = computeBankLedger({
    accounts: [{ id: 'b', openingBalance: 0 }],
    receipts: [{ id: 'r', amount: -1000, date: '2026-12-01', bankAccountId: 'b' }],
    expenses: [{ id: 'e', amount: -500, date: '2026-12-01', bankAccountId: 'b' }],
    supplierPayments: [{ id: 's', amount: -200, date: '2026-12-01', bankAccountId: 'b' }],
    employeePayments: [],
  }, TODAY);
  assert.equal(ledger.totalBalance, 0);
  assert.equal(ledger.invalidCount, 3);
  assert.ok(ledger.invalidMovements.every(m => m.reason === 'negative_amount'));
  // A negative supplier payment does not increase a purchase due.
  assert.equal(purchasePaidAmount({ id: 'p', grandTotal: 1000 },
    [{ invoiceId: 'p', amount: -500 }]), 0);
});

test('E27 archived account balance stays visible and labelled, out of liquidity', () => {
  const ledger = computeBankLedger({
    accounts: [
      { id: 'old', name: 'قديم', openingBalance: 100000, status: 'archived' },
      { id: 'b', name: 'رئيسي', openingBalance: 5000 },
    ],
    receipts: [{ id: 'r', amount: 5000, date: '2026-12-01', bankAccountId: 'old' }],
    expenses: [], supplierPayments: [], employeePayments: [],
  }, TODAY);
  assert.equal(ledger.totalBalance, 5000);
  assert.equal(ledger.archivedBalance, 105000);
  const archived = ledger.accounts.find(a => a.id === 'old');
  assert.equal(archived.archived, true);
  assert.equal(archived.balance, 105000);
  assert.equal(ledger.unlinkedCount, 0, 'archived-linked movement is linked');
});

test('E31 null entries never crash aggregations', () => {
  assert.doesNotThrow(() => computeReceivables(
    { invoices: [null, {}, { id: 'x' }], claims: [null], taxNotes: [null] }, TODAY));
  assert.equal(computePayables({
    purchaseInvoices: [null, {}], payrolls: [null],
    subcontracts: [null, { id: 's', status: 'active', payments: [null, { id: 'p', amount: 100, status: 'approved' }] }],
  }).subcontractDue, 100);
  assert.doesNotThrow(() => computeBankLedger({
    accounts: [null, {}], receipts: [null], expenses: [null],
    supplierPayments: [null], employeePayments: [null],
  }, TODAY));
  assert.doesNotThrow(() => collectPendingApprovals({
    purchaseInvoices: [null], contracts: [null], quotes: [null], claims: [null],
    payrolls: [null], leaves: [null], commissions: [null],
    subcontracts: [{ id: 's', status: 'active', payments: [null] }],
  }, '2027-01-02T00:00:00Z'));
  assert.doesNotThrow(() => subcontractStats(
    [{ id: 's', status: 'active', payments: [null] }], TODAY));
  assert.doesNotThrow(() => inventoryStock(
    { products: [null, {}], transactions: [null, {}] }));
});

test('E32 invalid dates are rejected safely', () => {
  assert.equal(isValidDay('2027-01-99'), false);
  assert.equal(isValidDay('2027-02-30'), false);
  assert.equal(isValidDay('2027-01-02'), true);
  assert.equal(inPeriod('2027-01-99', { from: '2027-01-01', to: '2027-01-31' }), false);
  assert.equal(inPeriod('not-a-date', { from: '2027-01-01', to: '2027-01-31' }), false);
  assert.equal(daysBetween('2027-13-01', TODAY), null);
  const ledger = computeBankLedger({
    accounts: [{ id: 'b', openingBalance: 1000 }],
    receipts: [{ id: 'r', amount: 500, date: '2027-01-99', bankAccountId: 'b' }],
    expenses: [], supplierPayments: [], employeePayments: [],
  }, TODAY);
  assert.equal(ledger.totalBalance, 1000);
  assert.equal(ledger.invalidMovements[0].reason, 'invalid_date');
});

test('E34 manager limit 0 disables; custom admin limit is respected', () => {
  assert.equal(approvalLimitFor('manager', { limits: { manager: 0 } }), 0);
  assert.equal(canApproveAmount('manager', 0, { limits: { manager: 0 } }), false);
  assert.equal(canApproveAmount('manager', 1, { limits: { manager: 0 } }), false);
  assert.equal(approvalLimitFor('admin', { limits: { admin: 1000 } }), 1000);
  assert.equal(canApproveAmount('admin', 1000, { limits: { admin: 1000 } }), true);
  assert.equal(canApproveAmount('admin', 999999, { limits: { admin: 1000 } }), false);
  assert.equal(canApproveAmount('admin', 999999), true, 'unconfigured admin stays unlimited');
  assert.equal(canApproveAmount('manager', 0), true, 'default manager may decide leave');
});

test('E38 reorder level: undefined/zero/negative are consistent', () => {
  const stock = inventoryStock({
    products: [
      { id: 'a', name: 'أ', purchasePrice: 10, currentQuantity: 0 },
      { id: 'b', name: 'ب', purchasePrice: 10, currentQuantity: 0, reorderLevel: 0 },
      { id: 'c', name: 'ج', purchasePrice: 10, currentQuantity: -3, reorderLevel: 5 },
      { id: 'd', name: 'د', purchasePrice: 10, currentQuantity: 2, reorderLevel: -1 },
    ],
    transactions: [],
  });
  const byId = Object.fromEntries(stock.map(p => [p.id, p]));
  assert.equal(byId.a.belowReorder, false, 'no level, no reorder alert');
  assert.equal(byId.a.outOfStock, true);
  assert.equal(byId.b.belowReorder, true, 'explicit zero level alerts at zero');
  assert.equal(byId.c.negativeStock, true);
  assert.equal(byId.d.reorderLevel, null, 'negative level is invalid, treated as none');
  assert.equal(byId.d.reorderLevelInvalid, true);
  assert.equal(byId.d.belowReorder, false);
  assert.equal(inventoryStockState({ currentQuantity: 2, reorderLevel: -1 }), 'ok');
  assert.equal(inventoryStockState({ currentQuantity: 0, reorderLevel: 0 }), 'out');
});

test('E39 currentQuantity is the documented source; variance vs movements is exposed', () => {
  const [row] = inventoryStock({
    products: [{ id: 'a', name: 'أ', purchasePrice: 10, currentQuantity: 100, reorderLevel: 5 }],
    transactions: [{ id: 't', productId: 'a', type: 'out', quantity: 100 }],
  });
  assert.equal(row.quantity, 100);
  assert.equal(row.quantitySource, 'currentQuantity');
  assert.equal(row.movementQuantity, -100);
  assert.equal(row.quantityVariance, 200);
  assert.equal(row.hasQuantityVariance, true);
  const [fallback] = inventoryStock({
    products: [{ id: 'b', name: 'ب', purchasePrice: 10, reorderLevel: 5 }],
    transactions: [{ id: 't', productId: 'b', type: 'in', quantity: 7 }],
  });
  assert.equal(fallback.quantity, 7);
  assert.equal(fallback.quantitySource, 'transactions');
});

test('E42 payment terms 33.33 x 3 pass and amounts sum to the total', () => {
  const terms = [
    { name: 'أ', percentage: 33.33 },
    { name: 'ب', percentage: 33.33 },
    { name: 'ج', percentage: 33.33 },
  ];
  assert.equal(validatePaymentTerms(terms), '');
  const amounts = paymentTermAmounts(terms, 100000);
  assert.equal(Math.round(amounts.reduce((s, t) => s + t.amount, 0) * 100) / 100, 100000);
});

test('E45 unknown material cost yields a labelled partial margin', () => {
  const f = computeProjectFinance({
    project: { id: 'P1', contractValueBeforeTax: 100000, costBudget: { purchases: 50000 } },
    inventoryTransactions: [{ id: 'm', type: 'out', referenceSource: 'project', referenceId: 'P1', productName: 'كابل', quantity: 1 }],
    purchases: [{ id: 'pu', projectId: 'P1', totalAmount: 40000, taxAmount: 6000, grandTotal: 46000, paidAmount: 46000, status: 'paid' }],
    supplierPayments: [{ id: 'sp', invoiceId: 'pu', amount: 46000 }],
  });
  assert.equal(f.actualCost, 40000);
  assert.equal(f.profit, 60000);
  assert.equal(f.margin, 60);
  assert.equal(f.marginPartial, true);
  assert.equal(f.complete, false);
  assert.ok(f.warnings.some(w => w.includes('جزئي')));
});

test('E48 subcontract stats separate approved from pending', () => {
  const stats = subcontractStats([{ id: 's', status: 'active', totalAmount: 100000, payments: [
    { id: 'a', amount: 10000, status: 'paid' },
    { id: 'b', amount: 20000, status: 'approved', dueDate: '2026-12-01' },
    { id: 'c', amount: 30000, status: 'pending', dueDate: '2026-12-01' },
  ] }], TODAY);
  assert.equal(stats.totalPaid, 10000);
  assert.equal(stats.totalPending, 30000);
  assert.equal(stats.totalApproved, 20000);
  assert.equal(stats.totalUnpaid, 50000);
  assert.equal(stats.overduePending, 1);
  assert.equal(stats.overdueApproved, 1);
});
