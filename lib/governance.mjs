// JEELCO Finance governance rules (audit track A). Pure, framework-free
// business rules shared by screens and node tests. The SQL migration
// 20270102144000_governance_track_a.sql mirrors the enforceable subset
// server-side; this module is the client-side single source.
import { roundMoney } from './money.mjs';
import { purchaseStockPlan } from './projectFinance.mjs';

export { roundMoney };
const num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const unwrap = record => (record && typeof record === 'object' && record.data
  && typeof record.data === 'object' ? { ...record.data, id: record.data.id || record.id } : record || {});

// --- A-01: one claim state machine everywhere ---------------------------
// pending -> approved/rejected/cancelled; approved -> paid/cancelled;
// rejected -> pending (rework) / cancelled; paid and cancelled terminal.
export const CLAIM_STATUSES = ['pending', 'approved', 'rejected', 'paid', 'cancelled'];
export const CLAIM_TRANSITIONS = {
  pending: ['pending', 'approved', 'rejected', 'paid', 'cancelled'],
  approved: ['approved', 'paid', 'cancelled'],
  rejected: ['rejected', 'pending', 'cancelled'],
  paid: ['paid'],
  cancelled: ['cancelled'],
};
export function validateClaimTransition(from, to) {
  const current = CLAIM_STATUSES.includes(from) ? from : 'pending';
  if (!CLAIM_STATUSES.includes(to)) return `حالة مطالبة غير صالحة: ${to}`;
  if (!CLAIM_TRANSITIONS[current].includes(to)) {
    return `لا يمكن نقل المطالبة من «${current}» إلى «${to}».`;
  }
  return '';
}
// A claim counts toward the contract ceiling unless rejected/cancelled;
// only approved (or legacy pending) unpaid claims are receivable-due.
export const claimCountsTowardContract = claim =>
  !['rejected', 'cancelled'].includes(unwrap(claim).status || 'pending');

// --- A-02: shared purchase approval + stock-in --------------------------
// Same identity/part-number matching, snapshot and per-product sync keys
// as the purchase screen. Stock is written BEFORE the invoice is flagged
// approved/stockApplied, and sync keys make a retry after a partial
// failure complete the remainder without double-counting.
export function purchaseApprovalPlan(invoice, products = []) {
  const record = unwrap(invoice);
  const plan = purchaseStockPlan(record.items || [], products, record.supplierId);
  const stockAppliedItems = plan.matched.map(entry => ({
    productId: entry.product.id, quantity: entry.quantity,
  }));
  return { matched: plan.matched, unmatched: plan.unmatched, stockAppliedItems };
}
export async function approvePurchaseWithStock({
  invoice, products = [], inventoryTransactions = [], savePurchaseRecord,
  saveInventoryRecord, actor = {}, now = new Date().toISOString(),
  today = now.slice(0, 10), supplierName = '',
}) {
  const record = unwrap(invoice);
  if (record.stockApplied && Array.isArray(record.stockAppliedItems)) {
    const approved = { ...record, status: record.status === 'draft' ? 'approved' : record.status };
    if (record.status === 'draft'
      && !await savePurchaseRecord('jilco_purchase_invoices', record.id, approved)) {
      throw new Error('تعذر اعتماد فاتورة الشراء. لم يُسجل القرار.');
    }
    return { invoice: approved, stocked: 0, alreadyStocked: true, unmatched: [] };
  }
  const { matched, unmatched, stockAppliedItems } = purchaseApprovalPlan(record, products);
  if (unmatched.length) {
    throw new Error(`لا يمكن اعتماد الفاتورة: بنود غير مطابقة لمنتجات المورد (بالهوية/رقم القطعة): ${unmatched.map(i => i.description || i.name || '').join('، ')}. أضف المنتج أو صحّح رقم القطعة.`);
  }
  const syncKey = `${record.id}:${JSON.stringify(stockAppliedItems)}:approved`;
  let stocked = 0;
  for (const { product, quantity, items } of matched) {
    const key = `${syncKey}:${product.id}:${quantity}`;
    const appliedKeys = Array.isArray(product.stockSyncKeys) ? product.stockSyncKeys : [];
    if (!appliedKeys.includes(key)) {
      const unitCosts = (items || []).map(i => num(i.unitPrice)).filter(v => v > 0);
      const unitCost = unitCosts.length
        ? roundMoney((items || []).reduce((s, i) => s + num(i.quantity) * num(i.unitPrice), 0)
          / Math.max(1e-9, (items || []).reduce((s, i) => s + num(i.quantity), 0)))
        : num(product.purchasePrice);
      const wac = weightedAverageCost(product, quantity, unitCost);
      const ok = await saveInventoryRecord('jilco_supplier_products', product.id, {
        ...product,
        currentQuantity: num(product.currentQuantity) + quantity,
        averageCost: wac,
        stockSyncKeys: [...appliedKeys, key].slice(-50),
      });
      if (!ok) throw new Error(`تعذر إدخال «${product.name}» للمخزون. لم تُعتمد الفاتورة؛ أعد المحاولة ولن تتكرر الكميات المحفوظة.`);
      stocked += 1;
    }
    const trxId = `INV-TRX-${key}`.replace(/[^A-Za-z0-9:_-]/g, '-');
    if (!inventoryTransactions.some(trx => unwrap(trx).id === trxId)) {
      const unitCost = quantity > 0
        ? roundMoney((items || []).reduce((s, i) => s + num(i.quantity) * num(i.unitPrice), 0) / quantity)
        : 0;
      const okTrx = await saveInventoryRecord('jilco_inventory_transactions', trxId, {
        id: trxId, productId: product.id, productName: product.name,
        date: today, type: 'in', quantity, unitCost,
        referenceSource: 'purchase', referenceId: record.id,
        referenceName: supplierName || record.supplierName || '',
        notes: `شراء آلي فاتورة ${record.number || ''}`,
      });
      if (!okTrx) throw new Error(`تعذر تسجيل حركة مخزون «${product.name}». لم تُعتمد الفاتورة؛ أعد المحاولة ولن تتكرر الكمية.`);
    }
  }
  const approved = {
    ...record, status: 'approved', approvedAt: now,
    approvedBy: actor.id || record.approvedBy || '',
    approvedByName: actor.name || record.approvedByName || '',
    stockApplied: true, stockAppliedItems,
  };
  if (!await savePurchaseRecord('jilco_purchase_invoices', record.id, approved)) {
    throw new Error('أُدخل المخزون لكن تعذر اعتماد الفاتورة. أعد المحاولة؛ لن تتكرر الكميات (مفاتيح مزامنة).');
  }
  return { invoice: approved, stocked, alreadyStocked: false, unmatched: [] };
}

// --- A-05/A-13: approval limits, separation of duties, amount match ----
export const SELF_APPROVAL_LIMIT = 1000;
export function approvalDecisionCheck({
  role, amount, settings = {}, actorId = '', createdBy = '',
  documentAmount = null, canApproveAmount,
}) {
  const value = roundMoney(amount);
  if (documentAmount != null && Math.abs(roundMoney(documentAmount) - value) > 0.005) {
    return 'مبلغ قرار الاعتماد لا يطابق مبلغ المستند.';
  }
  if (typeof canApproveAmount === 'function' && !canApproveAmount(role, value, settings)) {
    return 'المبلغ يتجاوز حد اعتمادك. صعّده لمدير أعلى من صندوق الاعتمادات.';
  }
  // Separation of duties: a non-admin creator may not approve their own
  // document above a small threshold. Admin (often the sole owner) is
  // allowed but the record is flagged selfApproved for the register.
  const self = Boolean(actorId && createdBy && actorId === createdBy);
  if (self && role !== 'admin' && value > SELF_APPROVAL_LIMIT) {
    return 'لا يمكن اعتماد مستند أنشأته بنفسك فوق حد الاعتماد الذاتي؛ يلزم مقرر آخر.';
  }
  return '';
}
export const isSelfApproval = (actorId, createdBy) =>
  Boolean(actorId && createdBy && actorId === createdBy);

// --- A-07/A-18: VAT treatments ------------------------------------------
export const PURCHASE_TAX_TREATMENTS = ['exclusive', 'inclusive', 'zero', 'exempt', 'reverse_charge'];
export function purchaseTaxAmounts(amount, treatment = 'exclusive', rate = 0.15, recoverablePercent = 100) {
  const entered = roundMoney(Math.max(0, num(amount)));
  const r = Math.max(0, num(rate));
  const recoverable = Math.min(100, Math.max(0, num(recoverablePercent)));
  let base; let tax;
  if (treatment === 'inclusive') {
    base = r > 0 ? roundMoney(entered / (1 + r)) : entered;
    tax = roundMoney(entered - base);
  } else if (treatment === 'zero' || treatment === 'exempt') {
    base = entered; tax = 0;
  } else { // exclusive and reverse_charge: entered amount is before VAT
    base = entered; tax = roundMoney(base * r);
  }
  const recoverableTax = treatment === 'exempt' ? 0 : roundMoney(tax * recoverable / 100);
  const nonRecoverableTax = roundMoney(tax - recoverableTax);
  // Reverse charge: VAT is self-accounted, not payable to the supplier,
  // so the supplier total excludes it while input VAT is still claimed.
  const grandTotal = treatment === 'reverse_charge' ? base
    : treatment === 'inclusive' ? entered : roundMoney(base + tax);
  return {
    treatment, baseAmount: base, taxAmount: tax, recoverableTax,
    nonRecoverableTax, grandTotal,
    // Cost recognised in profit: base + non-recoverable VAT.
    costAmount: roundMoney(base + nonRecoverableTax),
  };
}
export function expenseVatSplit(amount, { vatInclusive = true, vatRate = 0.15, hasTaxInvoice = false } = {}) {
  const total = roundMoney(Math.max(0, num(amount)));
  if (!hasTaxInvoice || !(vatRate > 0)) {
    return { baseAmount: total, taxAmount: 0, recoverableTax: 0, grandTotal: total };
  }
  const split = purchaseTaxAmounts(total, vatInclusive ? 'inclusive' : 'exclusive', vatRate);
  return {
    baseAmount: split.baseAmount, taxAmount: split.taxAmount,
    recoverableTax: split.recoverableTax, grandTotal: split.grandTotal,
  };
}
// One VAT period report: output - input (purchases + subcontract
// certificates + expenses) +/- tax notes = net payable/(refundable).
export function vatPeriodReport({
  outputVat = 0, taxNoteVat = 0, purchases = [], subcontractCertificates = [],
  expenses = [],
}) {
  const purchaseInput = roundMoney((purchases || []).map(unwrap)
    .filter(p => p.status !== 'draft' && p.status !== 'rejected')
    .reduce((s, p) => s + num(p.recoverableTaxAmount ?? p.taxAmount), 0));
  const subcontractInput = roundMoney((subcontractCertificates || []).map(unwrap)
    .filter(c => ['approved', 'paid'].includes(c.status) && !c.archived)
    .reduce((s, c) => s + num(c.vatAmount), 0));
  const expenseInput = roundMoney((expenses || []).map(unwrap)
    .filter(e => e.status !== 'cancelled')
    .reduce((s, e) => s + num(e.recoverableTaxAmount ?? e.taxAmount), 0));
  const output = roundMoney(num(outputVat) + num(taxNoteVat));
  const input = roundMoney(purchaseInput + subcontractInput + expenseInput);
  return {
    outputVat: output, purchaseInputVat: purchaseInput,
    subcontractInputVat: subcontractInput, expenseInputVat: expenseInput,
    totalInputVat: input, netVatPayable: roundMoney(output - input),
  };
}

// --- A-04: corrected operating result (before VAT, accrual) -------------
export function computeOperatingResult({
  revenueBeforeVat = 0, purchasesBeforeVat = 0, subcontractCertified = 0,
  expensesBeforeVat = 0, accruedSalaries = 0, employerGosi = 0,
  endOfServiceAccrual = 0, depreciation = 0, materialIssues = 0,
} = {}) {
  const revenue = roundMoney(revenueBeforeVat);
  const costs = {
    purchases: roundMoney(purchasesBeforeVat),
    subcontracts: roundMoney(subcontractCertified),
    expenses: roundMoney(expensesBeforeVat),
    salaries: roundMoney(accruedSalaries),
    employerGosi: roundMoney(employerGosi),
    endOfService: roundMoney(endOfServiceAccrual),
    depreciation: roundMoney(depreciation),
    materialIssues: roundMoney(materialIssues),
  };
  const totalCosts = roundMoney(Object.values(costs).reduce((s, v) => s + v, 0));
  const net = roundMoney(revenue - totalCosts);
  return {
    revenueBeforeVat: revenue, costs, totalCosts, netProfit: net,
    marginPercent: revenue > 0 ? Math.round(net / revenue * 1000) / 10 : null,
    basis: 'before_vat_accrual',
  };
}

// --- A-10: closed accounting periods ------------------------------------
export const ACCOUNTING_PERIODS_COLLECTION = 'jilco_accounting_periods';
export function closedPeriodForDate(periods = [], date) {
  const day = String(date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return (periods || []).map(unwrap).find(period =>
    period.status === 'closed'
    && String(period.startDate || '').slice(0, 10) <= day
    && String(period.endDate || '').slice(0, 10) >= day) || null;
}
export function validateDocumentDate(periods, date, { isAdjustment = false } = {}) {
  const closed = closedPeriodForDate(periods, date);
  if (closed && !isAdjustment) {
    return `التاريخ داخل فترة محاسبية مقفلة (${closed.name || closed.id}). أعد فتح الفترة بصلاحية وسبب، أو سجّل سند تسوية بتاريخ اليوم.`;
  }
  return '';
}

// --- A-11: document numbering (max sequence, never count) ---------------
export function nextDocumentNumber(records = [], prefix, year, field = 'number') {
  const pattern = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  const sequence = (records || []).map(unwrap).reduce((max, record) => {
    const match = String(record[field] || '').match(pattern);
    return match ? Math.max(max, Number(match[1]) || 0) : max;
  }, 0) + 1;
  return `${prefix}-${year}-${String(sequence).padStart(3, '0')}`;
}

// --- A-14: receipt allocations + customer credit ------------------------
export function validateReceiptAllocations(amount, allocations = [], invoiceDues = {}) {
  const total = roundMoney(amount);
  if (!(total > 0)) return 'مبلغ القبض يجب أن يكون أكبر من صفر.';
  const rows = (allocations || []).filter(row => row && row.invoiceNumber);
  const allocated = roundMoney(rows.reduce((s, row) => s + num(row.amount), 0));
  if (rows.some(row => !(num(row.amount) > 0))) return 'مبالغ التوزيع يجب أن تكون موجبة.';
  if (allocated > total + 0.005) return 'مجموع توزيع القبض يتجاوز مبلغ السند.';
  for (const row of rows) {
    const due = invoiceDues[row.invoiceNumber];
    if (due != null && num(row.amount) > num(due) + 0.005) {
      return `التوزيع على الفاتورة ${row.invoiceNumber} يتجاوز متبقيها.`;
    }
  }
  return '';
}
export const receiptUnallocated = (amount, allocations = []) => roundMoney(
  Math.max(0, num(amount) - (allocations || []).reduce((s, row) => s + num(row?.amount), 0)),
);
export function creditBalanceAction(creditBalance, action, amount) {
  const credit = roundMoney(Math.max(0, num(creditBalance)));
  const value = roundMoney(amount);
  if (!['offset', 'refund'].includes(action)) return { ok: false, error: 'إجراء رصيد دائن غير صالح.' };
  if (!(value > 0) || value > credit + 0.005) {
    return { ok: false, error: 'المبلغ يتجاوز الرصيد الدائن المتاح.' };
  }
  return { ok: true, remainingCredit: roundMoney(credit - value) };
}

// --- A-15: cheques -------------------------------------------------------
// A cheque is liquidity only when collected; returned cheques reverse it.
export const CHEQUE_STATUSES = ['received', 'collected', 'returned', 'issued', 'cleared'];
export function chequeLiquidityDate(record = {}) {
  const row = unwrap(record);
  const method = row.paymentMethod || row.method;
  if (method !== 'check') return String(row.date || '').slice(0, 10) || null;
  const status = row.chequeStatus || row.checkStatus || '';
  if (['returned'].includes(status)) return null;
  if (['collected', 'cleared'].includes(status)) {
    return String(row.chequeClearedDate || row.checkClearedDate || row.date || '').slice(0, 10) || null;
  }
  // Legacy cheques without a status keep the old behaviour (counted on
  // the voucher date) so historical balances do not silently change;
  // new cheques are saved with chequeStatus='received'.
  if (!status) return String(row.date || '').slice(0, 10) || null;
  return null;
}
export const isPendingCheque = record => {
  const row = unwrap(record);
  return (row.paymentMethod || row.method) === 'check'
    && ['received', 'issued'].includes(row.chequeStatus || row.checkStatus || '');
};

// --- A-16: weighted-average cost + serials ------------------------------
export function weightedAverageCost(product = {}, receivedQty = 0, unitCost = 0) {
  const row = unwrap(product);
  const qtyBefore = Math.max(0, num(row.currentQuantity));
  const costBefore = num(row.averageCost ?? row.purchasePrice);
  const qtyIn = Math.max(0, num(receivedQty));
  if (!qtyIn) return roundMoney(costBefore);
  if (!qtyBefore) return roundMoney(unitCost);
  return roundMoney((qtyBefore * costBefore + qtyIn * num(unitCost)) / (qtyBefore + qtyIn));
}
export const inventoryUnitCost = product =>
  roundMoney(num(unwrap(product).averageCost ?? unwrap(product).purchasePrice));
export function validateSerialNumbers(serials = [], existing = []) {
  const list = (serials || []).map(s => String(s || '').trim()).filter(Boolean);
  if (new Set(list.map(s => s.toLowerCase())).size !== list.length) {
    return 'أرقام تسلسلية مكررة داخل الحركة نفسها.';
  }
  const known = new Set((existing || []).map(s => String(s || '').trim().toLowerCase()));
  const duplicate = list.find(s => known.has(s.toLowerCase()));
  return duplicate ? `الرقم التسلسلي ${duplicate} مسجل مسبقًا.` : '';
}

// --- A-17: commissions ----------------------------------------------------
export const COMMISSION_TRIGGERS = ['contract', 'collection', 'delivery'];
export function commissionBasis(contract = {}) {
  const row = unwrap(contract);
  const data = row.data && typeof row.data === 'object' ? row.data : row;
  if (num(data.valueBeforeTax) > 0) return roundMoney(data.valueBeforeTax);
  if (num(data.totalValue) > 0) return roundMoney(num(data.totalValue) / 1.15);
  return 0;
}
export function commissionEligible(commission = {}, context = {}) {
  const row = unwrap(commission);
  const trigger = row.accrualTrigger || 'contract';
  if (context.contractStatus === 'cancelled') return false;
  if (trigger === 'collection') {
    return num(context.collectedAmount) >= num(row.contractValue) - 0.005
      && num(row.contractValue) > 0;
  }
  if (trigger === 'delivery') return Boolean(context.delivered);
  return true;
}

// --- A-18: derived expense categories ------------------------------------
export const DERIVED_EXPENSE_CATEGORIES = ['salary', 'supplier_payment', 'materials', 'material'];
export const isDerivedExpenseCategory = categoryId =>
  DERIVED_EXPENSE_CATEGORIES.includes(String(categoryId || ''));

// --- A-19: permission-gated collection loading ---------------------------
export function canLoadCollection(user, permission, rolePermissions = {}) {
  if (!user || user.status !== 'active') return false;
  if (user.role === 'admin') return true;
  const wanted = Array.isArray(permission) ? permission : [permission];
  const custom = user.customPermissions ?? user.custom_permissions;
  if (Array.isArray(custom)) return wanted.some(p => custom.includes(p));
  const granted = rolePermissions[user.role] || [];
  return wanted.some(p => granted.includes(p));
}
export const canLoadAny = canLoadCollection;
export function gatedModules(user, entries, rolePermissions = {}) {
  return (entries || []).filter(entry =>
    !entry.permission || canLoadCollection(user, entry.permission, rolePermissions));
}

// --- A-20: governing source per duplicated field -------------------------
export const GOVERNING_FIELDS = {
  invoicePaidAmount: 'receipts (jilco_receipts_archive) + allocations; stored paidAmount is a cache reconciled by SQL',
  invoiceStatus: 'derivedInvoiceStatus(invoice, taxNotes); stored status only for cancelled/draft',
  purchasePaidAmount: 'supplier payments when supplied (even empty); stored paidAmount only as legacy fallback',
  purchaseStatus: 'derivedPurchaseStatus(invoice, supplierPayments); draft/rejected stored',
  inventoryQuantity: 'stored currentQuantity (maintained with stockSyncKeys); transaction sum exposed as variance',
  inventoryValue: 'currentQuantity x averageCost (weighted average), purchasePrice legacy fallback',
  claimStatus: 'CLAIM_TRANSITIONS state machine, mirrored by guard_claim_record SQL',
  bankBalance: 'openingBalance + linked movements; unlinked movements listed separately, never in balance',
  payrollDue: 'netSalary - paidAmount for approved/partial; pending is a liability, not yet payable',
};

// --- A-24: friendly errors ------------------------------------------------
export function friendlyError(error, fallback = 'تعذر تنفيذ العملية. تحقق من الاتصال ثم أعد المحاولة.') {
  const raw = String(error?.message || error || '');
  if (/23505|duplicate key|unique/i.test(raw)) return 'هذا الرقم/السجل مستخدم مسبقًا. حدّث البيانات واختر رقمًا آخر.';
  if (/23514|check constraint|Invalid financial claim/i.test(raw)) return 'البيانات تخالف قاعدة مالية (حالة/مبلغ/سقف). راجع المستند ثم أعد المحاولة.';
  if (/42501|permission denied|row-level security/i.test(raw)) return 'لا تملك صلاحية تنفيذ هذا الإجراء.';
  if (/closed.*period|فترة.*مقفلة/i.test(raw)) return 'التاريخ داخل فترة محاسبية مقفلة.';
  if (/fetch|network|timeout/i.test(raw)) return 'تعذر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.';
  // Arabic business messages from our own code pass through; raw SQL /
  // English internals never reach the user.
  if (/[\u0600-\u06FF]/.test(raw) && !/relation|column|function|constraint/i.test(raw)) return raw;
  return fallback;
}
