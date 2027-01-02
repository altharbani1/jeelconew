// Governance track A (A-01..A-24): pure-rule tests + migration contract.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  validateClaimTransition, claimCountsTowardContract, approvePurchaseWithStock,
  approvalDecisionCheck, purchaseTaxAmounts, expenseVatSplit, vatPeriodReport,
  computeOperatingResult, validateDocumentDate, nextDocumentNumber,
  validateReceiptAllocations, receiptUnallocated, creditBalanceAction,
  chequeLiquidityDate, isPendingCheque, weightedAverageCost, inventoryUnitCost,
  validateSerialNumbers, commissionBasis, commissionEligible,
  isDerivedExpenseCategory, canLoadCollection, GOVERNING_FIELDS, friendlyError,
} from '../lib/governance.mjs';
import { roundMoney } from '../lib/money.mjs';
import { quoteMoney } from '../lib/quotes.mjs';
import { computeBankLedger, collectPendingApprovals } from '../lib/managerDashboard.mjs';
import { computeProjectFinance } from '../lib/projectFinance.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`ok ${name}`); };
const checkAsync = async (name, fn) => { await fn(); passed += 1; console.log(`ok ${name}`); };

// A-01 claim state machine
check('A-01 transitions', () => {
  assert.equal(validateClaimTransition('pending', 'approved'), '');
  assert.equal(validateClaimTransition('pending', 'rejected'), '');
  assert.equal(validateClaimTransition('approved', 'paid'), '');
  assert.equal(validateClaimTransition('rejected', 'pending'), '');
  assert.notEqual(validateClaimTransition('paid', 'pending'), '');
  assert.notEqual(validateClaimTransition('approved', 'rejected'), '');
  assert.equal(claimCountsTowardContract({ status: 'rejected' }), false);
  assert.equal(claimCountsTowardContract({ status: 'approved' }), true);
});

// A-02 purchase approval stock, snapshot, retry without double count
await checkAsync('A-02 approve purchase with stock + retry', async () => {
  const products = [{ id: 'p1', name: 'Motor', partNumber: 'M-1', supplierId: 's1', currentQuantity: 2, purchasePrice: 100, averageCost: 100 }];
  const invoice = { id: 'inv1', number: 'PINV-1', supplierId: 's1', status: 'draft', grandTotal: 345,
    items: [{ description: 'Motor', partNumber: 'M-1', quantity: 3, unitPrice: 100 }] };
  const savedProducts = []; const savedTrx = []; const savedInvoices = [];
  const saveInventoryRecord = async (collection, id, data) => {
    (collection === 'jilco_supplier_products' ? savedProducts : savedTrx).push(data); return true;
  };
  const savePurchaseRecord = async (collection, id, data) => { savedInvoices.push(data); return true; };
  const result = await approvePurchaseWithStock({ invoice, products, savePurchaseRecord, saveInventoryRecord, actor: { id: 'u1' } });
  assert.equal(savedProducts[0].currentQuantity, 5);
  assert.equal(result.invoice.stockApplied, true);
  assert.deepEqual(result.invoice.stockAppliedItems, [{ productId: 'p1', quantity: 3 }]);
  // Retry with the sync key present must not add quantity again.
  const retryProducts = [{ ...savedProducts[0] }];
  const before = savedProducts.length;
  await approvePurchaseWithStock({ invoice, products: retryProducts, inventoryTransactions: savedTrx,
    savePurchaseRecord, saveInventoryRecord, actor: { id: 'u1' } });
  assert.equal(savedProducts.length, before);
  await assert.rejects(() => approvePurchaseWithStock({
    invoice: { ...invoice, id: 'inv2', items: [{ description: 'Unknown', quantity: 1, unitPrice: 10 }] },
    products, savePurchaseRecord, saveInventoryRecord,
  }), /غير مطابقة/);
});

// A-03 + A-15 bank ledger sees subcontract payments, pending cheque excluded
check('A-03/A-15 ledger subcontract + cheque', () => {
  const ledger = computeBankLedger({
    accounts: [{ id: 'acc1', name: 'Bank', type: 'bank', openingBalance: 10000, openingDate: '2027-01-01', status: 'active' }],
    receipts: [{ id: 'r1', number: 'RV-1', date: '2027-01-05', amount: 1000, paymentMethod: 'check',
      chequeStatus: 'received', chequeDueDate: '2027-02-01', bankAccountId: 'acc1' }],
    subcontracts: [{ id: 'sc1', payments: [{ id: 'pay1', status: 'paid', amount: 2000,
      paymentDate: '2027-01-06', paymentMethod: 'transfer', bankAccountId: 'acc1' }] }],
    subcontractVouchers: [{ id: 'v1', type: 'advance', status: 'paid', amount: 500,
      paymentDate: '2027-01-07', paymentMethod: 'transfer', bankAccountId: 'acc1' }],
  }, '2027-01-31');
  const account = ledger.accounts.find(a => a.id === 'acc1');
  assert.equal(account.balance, 10000 - 2000 - 500);
  assert.equal(ledger.pendingChequeCount, 1);
});

// A-04 operating result before VAT incl subcontract + accrued salaries
check('A-04 operating result', () => {
  const result = computeOperatingResult({ revenueBeforeVat: 100000, purchasesBeforeVat: 30000,
    subcontractCertified: 20000, expensesBeforeVat: 5000, accruedSalaries: 15000, employerGosi: 1500 });
  assert.equal(result.netProfit, 28500);
  assert.equal(result.basis, 'before_vat_accrual');
});

// A-05/A-13 approval gate
check('A-05/A-13 approval check', () => {
  assert.notEqual(approvalDecisionCheck({ role: 'manager', amount: 5000, actorId: 'u1', createdBy: 'u1' }), '');
  assert.equal(approvalDecisionCheck({ role: 'admin', amount: 5000, actorId: 'u1', createdBy: 'u1' }), '');
  assert.equal(approvalDecisionCheck({ role: 'manager', amount: 500, actorId: 'u1', createdBy: 'u1' }), '');
  assert.notEqual(approvalDecisionCheck({ role: 'manager', amount: 100, documentAmount: 200 }), '');
});

// A-07/A-18 VAT treatments + period report + expense split
check('A-07/A-18 VAT', () => {
  assert.deepEqual(purchaseTaxAmounts(115, 'inclusive'),
    { treatment: 'inclusive', baseAmount: 100, taxAmount: 15, recoverableTax: 15, nonRecoverableTax: 0, grandTotal: 115, costAmount: 100 });
  assert.equal(purchaseTaxAmounts(100, 'zero').taxAmount, 0);
  assert.equal(purchaseTaxAmounts(100, 'exempt').recoverableTax, 0);
  const rc = purchaseTaxAmounts(100, 'reverse_charge');
  assert.equal(rc.grandTotal, 100); assert.equal(rc.recoverableTax, 15);
  assert.equal(purchaseTaxAmounts(100, 'exclusive', 0.15, 50).recoverableTax, 7.5);
  assert.equal(expenseVatSplit(115, { hasTaxInvoice: true }).recoverableTax, 15);
  assert.equal(expenseVatSplit(115, { hasTaxInvoice: false }).taxAmount, 0);
  const report = vatPeriodReport({ outputVat: 1500, taxNoteVat: -150,
    purchases: [{ status: 'approved', recoverableTaxAmount: 300 }],
    subcontractCertificates: [{ status: 'paid', vatAmount: 200 }],
    expenses: [{ status: 'paid', recoverableTaxAmount: 50 }] });
  assert.equal(report.netVatPayable, 800);
  assert.equal(isDerivedExpenseCategory('salary'), true);
});

// A-09 project finance double-count guard + profit to date (shape level)
check('A-09 project finance fields', () => {
  const finance = computeProjectFinance({ project: { id: 'pr1', contractId: 'c1' },
    contract: { id: 'c1', totalValue: 115000 }, claims: [], invoices: [], receipts: [],
    purchases: [], supplierPayments: [], taxNotes: [], allProjects: [], subcontracts: [],
    expenses: [], inventoryTransactions: [] });
  assert.ok('profitToDate' in finance && 'marginToDate' in finance && 'invoicedBeforeVat' in finance);
});

// A-10 closed period
check('A-10 closed period', () => {
  const periods = [{ id: 'p1', status: 'closed', startDate: '2027-01-01', endDate: '2027-01-31' }];
  assert.notEqual(validateDocumentDate(periods, '2027-01-15'), '');
  assert.equal(validateDocumentDate(periods, '2027-02-01'), '');
  assert.equal(validateDocumentDate(periods, '2027-01-15', { isAdjustment: true }), '');
});

// A-11 numbering never reuses deleted sequence
check('A-11 next document number', () => {
  assert.equal(nextDocumentNumber([{ number: 'PV-2027-001' }, { number: 'PV-2027-003' }], 'PV', 2027), 'PV-2027-004');
});

// A-12 pending payroll appears in approval inbox
check('A-12 pending payroll in inbox', () => {
  const items = collectPendingApprovals({ payrolls: [
    { id: 'pay-1', month: '2027-01', status: 'pending', netSalary: 5000, createdAt: '2027-01-28' }] });
  assert.equal(items.length, 1);
  assert.equal(items[0].documentType, 'payroll');
  assert.equal(items[0].amount, 5000);
});

// A-14 allocations + credit action
check('A-14 allocations', () => {
  assert.equal(validateReceiptAllocations(1000,
    [{ invoiceNumber: 'INV-1', amount: 600 }, { invoiceNumber: 'INV-2', amount: 400 }],
    { 'INV-1': 600, 'INV-2': 500 }), '');
  assert.notEqual(validateReceiptAllocations(1000, [{ invoiceNumber: 'INV-1', amount: 700 }], { 'INV-1': 600 }), '');
  assert.equal(receiptUnallocated(1000, [{ invoiceNumber: 'INV-1', amount: 600 }]), 400);
  assert.equal(creditBalanceAction(400, 'offset', 250).remainingCredit, 150);
  assert.equal(creditBalanceAction(400, 'refund', 500).ok, false);
});

// A-15 cheque liquidity dates
check('A-15 cheque dates', () => {
  assert.equal(chequeLiquidityDate({ paymentMethod: 'check', chequeStatus: 'received', date: '2027-01-05' }), null);
  assert.equal(chequeLiquidityDate({ paymentMethod: 'check', chequeStatus: 'collected', date: '2027-01-05', chequeClearedDate: '2027-01-20' }), '2027-01-20');
  assert.equal(chequeLiquidityDate({ paymentMethod: 'check', chequeStatus: 'returned', date: '2027-01-05' }), null);
  assert.equal(isPendingCheque({ paymentMethod: 'check', chequeStatus: 'issued' }), true);
});

// A-16 WAC + serials
check('A-16 WAC + serials', () => {
  assert.equal(weightedAverageCost({ currentQuantity: 10, averageCost: 100 }, 10, 120), 110);
  assert.equal(inventoryUnitCost({ averageCost: 110, purchasePrice: 999 }), 110);
  assert.notEqual(validateSerialNumbers(['A', 'a']), '');
  assert.notEqual(validateSerialNumbers(['B'], ['b']), '');
  assert.equal(validateSerialNumbers(['C'], ['b']), '');
});

// A-17 commission basis + eligibility
check('A-17 commission', () => {
  assert.equal(commissionBasis({ totalValue: 115000 }), 100000);
  assert.equal(commissionEligible({ accrualTrigger: 'collection', contractValue: 1000 }, { collectedAmount: 500 }), false);
  assert.equal(commissionEligible({ accrualTrigger: 'collection', contractValue: 1000 }, { collectedAmount: 1000 }), true);
  assert.equal(commissionEligible({ accrualTrigger: 'contract' }, { contractStatus: 'cancelled' }), false);
});

// A-19 permission-gated loading
check('A-19 canLoadCollection', () => {
  const roles = { sales: ['view_quotes'], manager: ['view_hr', 'view_purchases'] };
  assert.equal(canLoadCollection({ role: 'sales', status: 'active' }, 'view_hr', roles), false);
  assert.equal(canLoadCollection({ role: 'manager', status: 'active' }, ['view_hr', 'view_reports'], roles), true);
  assert.equal(canLoadCollection({ role: 'admin', status: 'active' }, 'view_hr', roles), true);
  assert.equal(canLoadCollection({ role: 'manager', status: 'active', custom_permissions: ['view_quotes'] }, 'view_hr', roles), false);
  for (const file of ['contexts/HRContext.tsx', 'contexts/PurchaseContext.tsx',
    'contexts/InventoryContext.tsx', 'contexts/SalesContext.tsx',
    'contexts/ProjectContext.tsx', 'contexts/MaintenanceContext.tsx',
    'contexts/SubcontractContext.tsx']) {
    assert.match(read(file), /gateModules|canLoad/, file);
  }
});

// A-20 governing fields documented
check('A-20 governing fields', () => {
  for (const key of ['invoicePaidAmount', 'inventoryQuantity', 'bankBalance', 'claimStatus']) {
    assert.ok(GOVERNING_FIELDS[key], key);
  }
  assert.match(read('docs/GOVERNANCE_RULES.md'), /مصدر الحقيقة/);
});

// A-21 unified rounding
check('A-21 rounding', () => {
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(-1.005), -1.01);
  assert.equal(quoteMoney(-1.005), -1.01);
});

// A-22/A-23 docs + CI + test:all
check('A-22/A-23 docs and CI', () => {
  assert.match(read('docs/DATA_MODEL.md'), /تاريخي|GOVERNANCE_RULES/);
  assert.match(read('docs/FEATURE_INVENTORY.md'), /تاريخي|GOVERNANCE_RULES/);
  assert.match(read('.github/workflows/ci.yml'), /test:all/);
  assert.match(read('package.json'), /"test:all"/);
});

// A-24 friendly errors never leak SQL
check('A-24 friendlyError', () => {
  const message = friendlyError(new Error('duplicate key value violates unique constraint "x"'));
  assert.doesNotMatch(message, /constraint|duplicate key/);
  assert.match(read('components/AppFeedback.tsx'), /useAppFeedback/);
});

// A-06/A-08/A-10/A-11/A-12/A-13/A-14/A-03 migration contract (static;
// the migration itself is not applied by this change set)
check('migration contract', () => {
  const sql = read('supabase/migrations/20270102144000_governance_track_a.sql');
  for (const needle of [
    'invoice_receipts_total', 'allocations', 'cheque_status',
    'guard_claim_record', "'approved', 'rejected', 'paid', 'cancelled'",
    'guard_governance_collections', 'closed accounting period',
    'save_pending_hr_payroll', 'decide_hr_payroll',
    'reserve_document_number', 'document_number_reservations',
    'post_tax_note_journal', "'tax_note'",
    'Credit note exceeds the adjusted invoice total',
    'Approval amount does not match the document amount',
    'Self-approval above 1000',
    'pay_subcontract_certificate', 'p_bank_account_id',
    'Supplier payment exceeds the purchase invoice balance',
    'Supplier has linked invoices or payments',
  ]) assert.ok(sql.includes(needle), needle);
});

console.log(`governance-track-a: ${passed} checks passed`);
