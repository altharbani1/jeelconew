// JEELCO Finance manager dashboard: pure aggregation helpers shared by the
// manager screen and node tests. No stored totals: every figure is derived
// from source records, except bank opening balances and approval records.

export const BANK_ACCOUNTS_COLLECTION = 'jilco_bank_accounts';
export const APPROVALS_COLLECTION = 'jilco_approvals';
export const APPROVAL_SETTINGS_COLLECTION = 'jilco_approval_settings';

export const APPROVAL_LIMITS_DEFAULT = { manager: 50000, accountant: 10000, sales: 0, technician: 0, admin: Infinity };
export const APPROVAL_ESCALATION_HOURS = 48;
// Single reorder default shared with the inventory screen (LOW_STOCK_LIMIT).
export const DEFAULT_REORDER_LEVEL = null; // explicit reorderLevel only, same as inventory screen

// Business "today" is the Asia/Riyadh calendar day, not UTC: between
// midnight and 03:00 Riyadh the UTC date is still yesterday.
export function riyadhToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = type => parts.find(part => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
// Arabic-Indic (٠-٩) and Eastern Arabic (۰-۹) digits typed on Arabic
// keyboards must not be silently rejected in phone/OTP fields.
export const normalizeDigits = value => String(value ?? '')
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0));

const num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
// Halala rounding: single rule in lib/money.mjs (A-21).
import { roundMoney } from './money.mjs';
import { chequeLiquidityDate, isPendingCheque } from './governance.mjs';
export const managerMoney = roundMoney;
const unwrap = record => (record && typeof record === 'object' && record.data && typeof record.data === 'object'
  ? { ...record.data, id: record.data.id || record.id } : record || {});
export const unwrapRecord = unwrap;
// Strict calendar day: '2027-01-99', '2027-13-01' and '2027-02-30' are
// invalid, not dates that string-compare inside a period (E32).
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const isValidDay = value => {
  const text = String(value || '').slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [, y, m, d] = match.map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const leap = m === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  return d <= DAYS_IN_MONTH[m - 1] + (leap ? 1 : 0);
};
const day = value => {
  if (!isValidDay(value)) return null;
  return Date.parse(`${String(value).slice(0, 10)}T00:00:00Z`);
};
export const daysBetween = (from, to) => {
  const a = day(from); const b = day(to);
  return a == null || b == null ? null : Math.round((b - a) / 86400000);
};

export function periodRange(period = 'month', today = riyadhToday()) {
  if (!isValidDay(today)) today = riyadhToday();
  const date = new Date(`${today}T00:00:00Z`);
  const year = date.getUTCFullYear(); const month = date.getUTCMonth();
  const fmt = d => d.toISOString().slice(0, 10);
  if (period === 'today') return { from: today, to: today };
  if (period === 'quarter') return { from: fmt(new Date(Date.UTC(year, Math.floor(month / 3) * 3, 1))), to: today };
  if (period === 'year') return { from: `${year}-01-01`, to: today };
  return { from: fmt(new Date(Date.UTC(year, month, 1))), to: today };
}
export const inPeriod = (date, range) => {
  const value = String(date || '').slice(0, 10);
  return isValidDay(value) && isValidDay(range?.from) && isValidDay(range?.to)
    && value >= range.from && value <= range.to;
};

// --- Bank / cash ledger -------------------------------------------------
// Balance as of a cutoff day (default: today, Asia/Riyadh) = opening
// balance + linked receipts - linked expenses, supplier payments and
// employee payments dated on/before the cutoff. Supplier/employee
// payments carry bankAccountId from their screens (A-02); the ledger
// already honoured it, the screens just never set it. Future-dated
// movements are reported separately and never enter today's balance
// (A-07). Negative/zero amounts and invalid dates are not silently
// reversed into the opposite direction: they are excluded and listed
// as invalid movements (E26/E32). Archived accounts keep a visible,
// labelled balance but stay out of available liquidity (E27);
// movements linked to them are linked, not "unlinked".
export function computeBankLedger(input = {}, asOfArg) {
  const asOfRaw = typeof asOfArg === 'string' ? asOfArg
    : (asOfArg?.asOf || input.asOf || input.today || riyadhToday());
  const asOf = isValidDay(asOfRaw) ? String(asOfRaw).slice(0, 10) : riyadhToday();
  const accounts = (input.accounts || []).map(unwrap).filter(a => a.id);
  const movements = [];
  const invalidMovements = [];
  const add = (kind, record, rawAmount, date, ref, description) => {
    const amount = managerMoney(rawAmount);
    const dayText = String(date || '').slice(0, 10);
    const movement = {
      id: `${kind}-${record.id || ref}`, kind,
      accountId: record.bankAccountId || record.accountId || '',
      amount, date: dayText, ref: ref || '', description: description || '',
    };
    // A receipt must be money in, a payment money out. A negative stored
    // amount would flip direction silently, so it is flagged instead.
    if (!isValidDay(dayText)) invalidMovements.push({ ...movement, reason: 'invalid_date' });
    else if (amount === 0) invalidMovements.push({ ...movement, reason: 'zero_amount' });
    else if ((kind === 'receipt') !== (amount > 0)) invalidMovements.push({ ...movement, reason: 'negative_amount' });
    else movements.push(movement);
  };
  // Cheques enter liquidity only when collected/cleared (A-15); pending
  // cheques are listed separately and returned cheques never enter.
  const pendingCheques = [];
  const addCash = (kind, record, amount, ref, description) => {
    if (isPendingCheque(record)) {
      pendingCheques.push({ id: `${kind}-${record.id || ref}`, kind, amount: managerMoney(amount),
        date: String(record.date || '').slice(0, 10),
        dueDate: String(record.chequeDueDate || record.checkDueDate || '').slice(0, 10),
        ref: ref || '', description: description || '' });
      return;
    }
    const date = chequeLiquidityDate(record);
    if (date) add(kind, record, amount, date, ref, description);
  };
  (input.receipts || []).map(unwrap).forEach(r => addCash('receipt', r, num(r.amount), r.number, r.receivedFrom));
  (input.expenses || []).map(unwrap).filter(e => e.status !== 'accrued' && e.status !== 'cancelled')
    .forEach(e => addCash('expense', e, -num(e.amount), e.number, e.paidTo || e.description));
  (input.supplierPayments || []).map(unwrap).forEach(p => addCash('supplier_payment', p, -num(p.amount), p.number || p.reference, p.supplierName));
  (input.employeePayments || []).map(unwrap).forEach(p => addCash('employee_payment', p, -num(p.amount ?? p.netAmount), p.number, p.employeeName));
  // Subcontractor money out (A-03): paid vouchers (payment/advance/
  // retention release, not deductions) and direct certificate payments.
  // Unlinked rows surface in `unlinked` like every other movement.
  const subcontractRows = [];
  (input.subcontractPayments || []).map(unwrap).forEach(p => subcontractRows.push(p));
  (input.subcontractVouchers || []).map(unwrap)
    .filter(v => v.status === 'paid' && v.type !== 'deduction' && !v.archived)
    .forEach(v => subcontractRows.push({ ...v, date: v.paymentDate || v.voucherDate || v.date }));
  (input.subcontracts || []).map(unwrap).forEach(sc => {
    (Array.isArray(sc.vouchers) ? sc.vouchers : []).map(unwrap)
      .filter(v => v.status === 'paid' && v.type !== 'deduction' && !v.archived)
      .forEach(v => subcontractRows.push({ ...v, date: v.paymentDate || v.voucherDate || v.date,
        subcontractorName: sc.subcontractorName }));
    const voucherCertificateIds = new Set((Array.isArray(sc.vouchers) ? sc.vouchers : [])
      .map(unwrap).filter(v => v.status === 'paid').map(v => v.certificateId).filter(Boolean));
    (Array.isArray(sc.payments) ? sc.payments : []).map(unwrap)
      .filter(pay => pay.status === 'paid' && pay.paymentDate && !voucherCertificateIds.has(pay.id))
      .forEach(pay => subcontractRows.push({ ...pay, date: pay.paymentDate,
        number: pay.referenceNumber || pay.number, subcontractorName: sc.subcontractorName }));
  });
  const seenSubcontract = new Set();
  subcontractRows.forEach(p => {
    const key = p.id || `${p.number}-${p.date}-${p.amount}`;
    if (seenSubcontract.has(key)) return;
    seenSubcontract.add(key);
    addCash('subcontract_payment', p, -num(p.amount), p.number || p.referenceNumber,
      p.subcontractorName || p.description || 'مقاول باطن');
  });

  const known = new Set(accounts.map(a => a.id));
  const current = movements.filter(m => m.date <= asOf);
  const future = movements.filter(m => m.date > asOf);
  const rows = accounts.map(account => {
    const own = current.filter(m => m.accountId === account.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    const ownFuture = future.filter(m => m.accountId === account.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    const opening = managerMoney(account.openingBalance);
    const inflow = managerMoney(own.filter(m => m.amount > 0).reduce((s, m) => s + m.amount, 0));
    const outflow = managerMoney(-own.filter(m => m.amount < 0).reduce((s, m) => s + m.amount, 0));
    return {
      ...account, openingBalance: opening, inflow, outflow,
      archived: account.status === 'archived',
      balance: managerMoney(opening + inflow - outflow),
      movements: own.slice(-30).reverse(),
      movementCount: own.length,
      futureMovements: ownFuture.slice(0, 30),
      futureCount: ownFuture.length,
      futureNet: managerMoney(ownFuture.reduce((s, m) => s + m.amount, 0)),
      futureBalance: managerMoney(opening + inflow - outflow
        + ownFuture.reduce((s, m) => s + m.amount, 0)),
    };
  });
  const activeRows = rows.filter(a => !a.archived);
  const unlinked = current.filter(m => !m.accountId || !known.has(m.accountId));
  const futureUnlinked = future.filter(m => !m.accountId || !known.has(m.accountId));
  const futureLinked = future.filter(m => known.has(m.accountId));
  return {
    asOf,
    accounts: rows,
    // Available liquidity: active accounts only. Archived balances are
    // still shown per account above and totalled separately.
    totalBalance: managerMoney(activeRows.reduce((s, a) => s + a.balance, 0)),
    archivedBalance: managerMoney(rows.filter(a => a.archived).reduce((s, a) => s + a.balance, 0)),
    openingTotal: managerMoney(activeRows.reduce((s, a) => s + a.openingBalance, 0)),
    hasAccounts: activeRows.length > 0,
    unlinkedCount: unlinked.length,
    unlinkedNet: managerMoney(unlinked.reduce((s, m) => s + m.amount, 0)),
    unlinked: unlinked.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30),
    futureCount: futureLinked.length,
    futureNet: managerMoney(futureLinked.reduce((s, m) => s + m.amount, 0)),
    futureMovements: futureLinked.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 30),
    futureUnlinkedCount: futureUnlinked.length,
    futureUnlinkedNet: managerMoney(futureUnlinked.reduce((s, m) => s + m.amount, 0)),
    pendingCheques: pendingCheques.slice(0, 30),
    pendingChequeCount: pendingCheques.length,
    pendingChequeNet: managerMoney(pendingCheques.reduce((s, c) => s + c.amount, 0)),
    invalidCount: invalidMovements.length,
    invalidMovements: invalidMovements.slice(0, 30),
  };
}

// --- Receivables / payables --------------------------------------------
// Shared actual-payment rule for purchases (A-09): when the caller
// supplies supplierPayments (even an empty list) the payments decide
// what is due and the stored paidAmount field is ignored; only a caller
// that supplies no payments at all falls back to the field. A manual
// 'paid' status never hides a remainder (A-06/E47).
export function purchaseActualPaid(purchase, supplierPayments) {
  if (Array.isArray(supplierPayments)) {
    return managerMoney(supplierPayments.map(unwrap)
      .filter(p => p.invoiceId === purchase.id)
      .reduce((s, p) => s + Math.max(0, num(p.amount)), 0));
  }
  return managerMoney(Math.max(0, num(purchase.paidAmount)));
}
const purchaseDue = (purchase, supplierPayments) =>
  managerMoney(Math.max(0, num(purchase.grandTotal) - purchaseActualPaid(purchase, supplierPayments)));
// One pass over supplier payments instead of scanning them per invoice.
const supplierPaidMap = supplierPayments => {
  if (!Array.isArray(supplierPayments)) return null;
  const map = new Map();
  supplierPayments.map(unwrap).forEach(p => {
    if (!p.invoiceId) return;
    map.set(p.invoiceId, managerMoney((map.get(p.invoiceId) || 0) + Math.max(0, num(p.amount))));
  });
  return map;
};
const purchaseDueWithMap = (purchase, paidMap, supplierPayments) => paidMap
  ? managerMoney(Math.max(0, num(purchase.grandTotal) - (paidMap.get(purchase.id) || 0)))
  : purchaseDue(purchase, supplierPayments);
const payrollDueOf = payroll => managerMoney(Math.max(0,
  num(payroll.netSalary ?? payroll.netAmount ?? payroll.totalNet)
  - Math.max(0, num(payroll.paidAmount))));
// Approved subcontract certificates are obligations only on a live
// (non-draft, non-cancelled, non-archived) subcontract (E23); null
// entries inside payments never crash the aggregation (E31).
const approvedCertificates = subcontracts => (subcontracts || []).map(unwrap)
  .filter(s => !['cancelled', 'draft'].includes(s.status) && !s.archived)
  .flatMap(s => (Array.isArray(s.payments) ? s.payments : [])
    .filter(p => p && typeof p === 'object' && p.status === 'approved' && !p.archived)
    .map(p => ({ subcontract: s, certificate: p })));

export function computeReceivables(input = {}, today = riyadhToday()) {
  if (!isValidDay(today)) today = riyadhToday();
  const invoices = (input.invoices || []).map(unwrap)
    .filter(i => i.status !== 'cancelled' && !i.voidedAt && i.status !== 'draft');
  // A manual 'paid' claim with a remainder is still owed (A-06); only
  // cancelled/draft/rejected claims leave receivables.
  const claims = (input.claims || []).map(unwrap)
    .filter(c => !['cancelled', 'draft', 'rejected'].includes(c.status));
  // Issued tax notes adjust the invoice they belong to: a credit note
  // reduces what is owed, a debit note increases it.
  const notes = (input.taxNotes || []).map(unwrap).filter(n => n.status === 'issued');
  const noteDeltaByNumber = new Map();
  notes.forEach(n => {
    if (!n.originalInvoiceNumber) return;
    noteDeltaByNumber.set(n.originalInvoiceNumber, managerMoney(
      (noteDeltaByNumber.get(n.originalInvoiceNumber) || 0)
      + (n.kind === 'debit' ? 1 : -1) * Math.max(0, num(n.grandTotal))));
  });
  const noteDelta = invoiceNumber => noteDeltaByNumber.get(invoiceNumber) || 0;
  // paidAmount already INCLUDES openingPaidAmount (database convention,
  // see ReceiptModule); subtracting openingPaidAmount again understated
  // receivables (A-01). It is never subtracted here.
  const invoiceDue = i => managerMoney(
    num(i.grandTotal ?? i.total) + noteDelta(i.number) - Math.max(0, num(i.paidAmount)));

  const rows = [];
  const invoiceRows = invoices.map(i => ({ invoice: i, due: invoiceDue(i), covered: 0 }));
  invoiceRows.forEach(({ invoice: i, due }) => {
    if (due > 0.005) rows.push({
      id: `invoice-${i.id}`, kind: 'invoice', ref: i.number || '',
      customer: i.customerName || '', customerId: i.customerId || '',
      amount: due, dueDate: i.dueDate || i.date || '',
      ageDays: daysBetween(i.dueDate || i.date, today),
    });
    // Overpayment / excess credit note: a visible negative row, never
    // hidden, so it offsets the same customer's other debts (A-05).
    else if (due < -0.005) rows.push({
      id: `credit-${i.id}`, kind: 'customer_credit', ref: i.number || '',
      customer: i.customerName || '', customerId: i.customerId || '',
      amount: due, creditBalance: managerMoney(-due),
      dueDate: i.dueDate || i.date || '', ageDays: daysBetween(i.dueDate || i.date, today),
    });
  });
  // Notes whose original invoice is cancelled/draft/gone keep their
  // signed effect consistently (E15): an orphan debit note is owed, an
  // orphan credit note is customer credit. Neither silently vanishes.
  const knownNumbers = new Set(invoices.map(i => i.number).filter(Boolean));
  notes.filter(n => !knownNumbers.has(n.originalInvoiceNumber)).forEach(n => {
    const remaining = managerMoney(Math.max(0, num(n.grandTotal) - Math.max(0, num(n.paidAmount))));
    if (remaining <= 0.005) return;
    if (n.kind === 'debit') rows.push({
      id: `debit-note-${n.id}`, kind: 'debit_note', ref: n.number || '',
      customer: n.customerName || '', customerId: n.customerId || '', amount: remaining,
      dueDate: n.dueDate || n.date || '', ageDays: daysBetween(n.dueDate || n.date, today),
    });
    else rows.push({
      id: `credit-note-${n.id}`, kind: 'customer_credit', ref: n.number || '',
      customer: n.customerName || '', customerId: n.customerId || '',
      amount: managerMoney(-remaining), creditBalance: remaining,
      dueDate: n.dueDate || n.date || '', ageDays: daysBetween(n.dueDate || n.date, today),
    });
  });

  // A claim and the invoice issued for it are one debt ONLY when linked
  // explicitly (A-04): an equal amount for the same customer is a
  // coincidence, not a link, and must not hide a separate claim. The
  // linked invoice covers the claim only up to its own outstanding
  // amount, so a claim linked to a fully-paid invoice still shows its
  // remainder instead of vanishing (E17).
  const explicitlyLinked = (claim, invoice) =>
    (claim.invoiceId && (claim.invoiceId === invoice.id || claim.invoiceId === invoice.number))
    || (claim.invoiceNumber && claim.invoiceNumber === invoice.number)
    || (invoice.claimId && invoice.claimId === claim.id)
    || (invoice.claimNumber && (invoice.claimNumber === claim.number || invoice.claimNumber === claim.claimNumber));
  claims.forEach(c => {
    const due = managerMoney(num(c.claimAmount) - Math.max(0, num(c.paidAmount)));
    if (due <= 0.005) return;
    const match = invoiceRows.find(({ invoice }) => explicitlyLinked(c, invoice));
    let remaining = due;
    if (match) {
      const cover = Math.min(due, Math.max(0, match.due - match.covered));
      match.covered = managerMoney(match.covered + cover);
      remaining = managerMoney(due - cover);
    }
    if (remaining <= 0.005) return;
    rows.push({
      id: `claim-${c.id}`, kind: 'claim', ref: c.number || c.claimNumber || '',
      customer: c.customerName || c.clientName || '', customerId: c.customerId || '',
      amount: remaining, linkedInvoiceRef: match?.invoice.number || '',
      dueDate: c.dueDate || c.date || '', ageDays: daysBetween(c.dueDate || c.date, today),
    });
  });

  // Group by customer identity, not display name: two customers sharing
  // a name are two debtors (A-10/E30). Name is only the fallback key
  // for legacy rows without a customerId.
  const normName = value => String(value || '').trim().replace(/\s+/g, ' ');
  const byCustomer = new Map();
  rows.forEach(r => {
    const key = r.customerId ? `id:${r.customerId}` : `name:${normName(r.customer) || 'غير محدد'}`;
    const entry = byCustomer.get(key) || {
      customerId: r.customerId || '', customer: r.customer || 'غير محدد',
      amount: 0, grossAmount: 0, creditBalance: 0,
      invoiceAmount: 0, claimAmount: 0,
    };
    entry.amount = managerMoney(entry.amount + r.amount);
    if (r.amount > 0) {
      entry.grossAmount = managerMoney(entry.grossAmount + r.amount);
      // Per-customer source split (package C): invoice receivables are
      // what the customer statement shows; claims sit on top of them.
      if (r.kind === 'claim') entry.claimAmount = managerMoney(entry.claimAmount + r.amount);
      else entry.invoiceAmount = managerMoney(entry.invoiceAmount + r.amount);
    }
    else entry.creditBalance = managerMoney(entry.creditBalance - r.amount);
    if (!entry.customer && r.customer) entry.customer = r.customer;
    byCustomer.set(key, entry);
  });
  const customerBalances = [...byCustomer.values()]
    .sort((a, b) => b.amount - a.amount);
  const grossTotal = managerMoney(rows.filter(r => r.amount > 0).reduce((s, r) => s + r.amount, 0));
  const creditBalance = managerMoney(-rows.filter(r => r.amount < 0).reduce((s, r) => s + r.amount, 0));
  // Source breakdown (package C): the headline used to mix invoice
  // receivables with claims while the customers screen showed invoice
  // balances only, so the two totals differed unexplained. Every screen
  // now reads this same split: invoices + claims (+ orphan debit
  // notes) = gross, gross - credit = net. No stored value changes.
  const kindTotal = kind => managerMoney(rows
    .filter(r => r.kind === kind && r.amount > 0).reduce((s, r) => s + r.amount, 0));
  const kindCount = kind => rows.filter(r => r.kind === kind && r.amount > 0).length;
  const breakdown = {
    invoiceTotal: kindTotal('invoice'), claimTotal: kindTotal('claim'),
    debitNoteTotal: kindTotal('debit_note'),
    invoiceCount: kindCount('invoice'), claimCount: kindCount('claim'),
    debitNoteCount: kindCount('debit_note'),
    grossTotal, creditBalance,
    netTotal: managerMoney(grossTotal - creditBalance),
  };
  return {
    breakdown,
    invoiceReceivables: breakdown.invoiceTotal,
    claimReceivables: breakdown.claimTotal,
    // Headline total is net of customer credit; gross and credit are
    // exposed alongside so nothing is hidden by the offset (A-05).
    total: managerMoney(grossTotal - creditBalance),
    grossTotal,
    creditBalance,
    netTotal: managerMoney(grossTotal - creditBalance),
    overdue: managerMoney(rows.filter(r => r.amount > 0 && (r.ageDays ?? 0) > 0)
      .reduce((s, r) => s + r.amount, 0)),
    rows: rows.sort((a, b) => (b.ageDays ?? -9999) - (a.ageDays ?? -9999)),
    customerBalances,
    topDebtors: customerBalances.filter(c => c.amount > 0.005).slice(0, 5),
  };
}

export function computePayables(input = {}) {
  const purchases = (input.purchaseInvoices || []).map(unwrap)
    .filter(p => !['draft', 'cancelled', 'rejected'].includes(p.status));
  const paidMap = supplierPaidMap(input.supplierPayments);
  const supplierDue = managerMoney(purchases
    .reduce((s, p) => s + purchaseDueWithMap(p, paidMap, input.supplierPayments), 0));
  // 'paid' payrolls with a remainder stay payable (A-06); draft runs
  // count too, they are generated obligations awaiting approval.
  const payrolls = (input.payrolls || []).map(unwrap)
    .filter(p => !['cancelled', 'rejected'].includes(p.status));
  const payrollDue = managerMoney(payrolls.reduce((s, p) => s + payrollDueOf(p), 0));
  const subcontractDue = managerMoney(approvedCertificates(input.subcontracts)
    .reduce((s, { certificate }) => s + Math.max(0, num(certificate.amount)), 0));
  return {
    supplierDue, payrollDue, subcontractDue,
    total: managerMoney(supplierDue + payrollDue + subcontractDue),
  };
}

// --- Expected cash flow (estimate, from due dates) ----------------------
export function computeExpectedCashFlow(input = {}, today = riyadhToday(), horizonDays = 30) {
  if (!isValidDay(today)) today = riyadhToday();
  const end = new Date(Date.parse(`${today}T00:00:00Z`) + horizonDays * 86400000)
    .toISOString().slice(0, 10);
  const within = date => isValidDay(date) && String(date).slice(0, 10) <= end;
  const receivables = computeReceivables(input, today);
  const inflowRows = receivables.rows.filter(r => r.amount > 0 && within(r.dueDate));
  // Customer credit offsets that same customer's expected inflow inside
  // the horizon (capped per customer), never another customer's (A-05).
  const creditByCustomer = new Map();
  receivables.rows.filter(r => r.amount < 0).forEach(r => {
    const key = r.customerId ? `id:${r.customerId}` : `name:${String(r.customer || '').trim()}`;
    creditByCustomer.set(key, managerMoney((creditByCustomer.get(key) || 0) - r.amount));
  });
  const inflowByCustomer = new Map();
  inflowRows.forEach(r => {
    const key = r.customerId ? `id:${r.customerId}` : `name:${String(r.customer || '').trim()}`;
    inflowByCustomer.set(key, managerMoney((inflowByCustomer.get(key) || 0) + r.amount));
  });
  let creditApplied = 0;
  creditByCustomer.forEach((credit, key) => {
    creditApplied = managerMoney(creditApplied + Math.min(credit, inflowByCustomer.get(key) || 0));
  });
  const grossInflow = managerMoney(inflowRows.reduce((s, r) => s + r.amount, 0));
  const inflow = managerMoney(grossInflow - creditApplied);

  const outflowRows = [];
  const paidMap = supplierPaidMap(input.supplierPayments);
  (input.purchaseInvoices || []).map(unwrap)
    .filter(p => !['draft', 'cancelled', 'rejected'].includes(p.status))
    .forEach(p => {
      const due = purchaseDueWithMap(p, paidMap, input.supplierPayments);
      // Purchase due date is enterable (A-08); legacy invoices without
      // one fall back to the invoice date.
      const date = p.dueDate || p.date || '';
      if (due > 0.005 && within(date)) outflowRows.push({
        id: `purchase-${p.id}`, kind: 'supplier', ref: p.number || '',
        name: p.supplierName || '', amount: due, dueDate: String(date).slice(0, 10),
      });
    });
  (input.payrolls || []).map(unwrap)
    .filter(p => !['cancelled', 'rejected'].includes(p.status))
    .forEach(p => {
      const due = payrollDueOf(p);
      const date = p.dueDate || (/^\d{4}-\d{2}$/.test(String(p.month || '')) ? `${p.month}-28` : '');
      if (due > 0.005 && within(date)) outflowRows.push({
        id: `payroll-${p.id}`, kind: 'payroll', ref: p.month || '',
        name: p.employeeName || '', amount: due, dueDate: String(date).slice(0, 10),
      });
    });
  approvedCertificates(input.subcontracts).forEach(({ subcontract: s, certificate: p }) => {
    const date = p.dueDate || p.date || s.date || '';
    if (num(p.amount) > 0 && within(date)) outflowRows.push({
      id: `subcontract-${s.id}-${p.id}`, kind: 'subcontract', ref: s.number || '',
      name: s.subcontractorName || '', amount: managerMoney(p.amount),
      dueDate: String(date).slice(0, 10),
    });
  });
  (input.recurringExpenses || []).map(unwrap)
    .filter(e => e.status !== 'cancelled' && e.status !== 'inactive')
    .forEach(e => {
      const date = e.nextDueDate || e.dueDate || e.date || '';
      if (num(e.amount) > 0 && within(date)) outflowRows.push({
        id: `recurring-${e.id}`, kind: 'recurring_expense', ref: e.number || '',
        name: e.description || e.paidTo || e.categoryName || '', amount: managerMoney(e.amount),
        dueDate: String(date).slice(0, 10),
      });
    });
  (input.retentionReleases || []).map(unwrap).forEach(r => {
    const date = r.dueDate || r.releaseDate || r.date || '';
    if (num(r.amount) > 0 && within(date)) outflowRows.push({
      id: `retention-${r.id}`, kind: 'retention_release', ref: r.number || '',
      name: r.subcontractorName || '', amount: managerMoney(r.amount),
      dueDate: String(date).slice(0, 10),
    });
  });
  const outflow = managerMoney(outflowRows.reduce((s, r) => s + r.amount, 0));
  return {
    estimate: true, horizonDays, from: today, to: end,
    inflow, grossInflow, creditApplied, outflow, net: managerMoney(inflow - outflow),
    inflowRows, outflowRows: outflowRows.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
  };
}

// --- Unified approvals (light BPM) --------------------------------------
// Pending items are derived from document states; decisions are stored as
// approval records so who approved what, when and why is one register.
export function approvalLimitFor(role, settings = {}) {
  const configured = settings?.limits || {};
  // An explicitly configured limit is respected as-is for every role,
  // including admin (E34): 0 (or negative) disables the role, a finite
  // admin limit caps admin. Only an unconfigured admin is unlimited.
  if (Object.prototype.hasOwnProperty.call(configured, role)
    && configured[role] !== '' && configured[role] != null) {
    const value = Number(configured[role]);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  const value = Number(APPROVAL_LIMITS_DEFAULT[role]);
  return Number.isFinite(value) && value > 0 ? value : (role === 'admin' ? Infinity : 0);
}
// Roles that may decide at all. A zero-amount item (a leave request) is
// still a decision: sales/technician/unknown roles must not pass merely
// because 0 <= their limit, and a negative amount is never approvable.
export const APPROVER_ROLES = ['admin', 'manager', 'accountant'];
export function canApproveAmount(role, amount, settings = {}) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return false;
  if (!APPROVER_ROLES.includes(role)) return false;
  const limit = approvalLimitFor(role, settings);
  // A configured limit of 0 disables the role entirely, including
  // zero-amount decisions such as leave (E34).
  if (!(limit > 0)) return false;
  if (value === 0) return true;
  return value <= limit;
}

// A decision only settles the exact document version it decided on. The
// fingerprint covers the record content (minus decision stamps), so
// editing a document after approval/rejection returns it to the inbox
// instead of the decision hiding it forever.
const DECISION_FIELDS = new Set([
  'approvedAt', 'approvedBy', 'approvedByName', 'rejectedAt', 'rejectedBy',
  'rejectedByName', 'rejectionReason', 'cancelledReason', 'discountApproved',
  'discountApprovedAt', 'discountApprovedBy', 'updatedAt', 'modifiedAt',
]);
export function documentFingerprint(record) {
  const seen = new WeakSet();
  const stable = value => {
    if (value == null || typeof value !== 'object') return value;
    if (seen.has(value)) return null;
    seen.add(value);
    if (Array.isArray(value)) return value.map(stable);
    const out = {};
    Object.keys(value).sort().forEach(key => {
      if (!DECISION_FIELDS.has(key)) out[key] = stable(value[key]);
    });
    return out;
  };
  const text = JSON.stringify(stable(unwrap(record)) || {});
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return `${hash.toString(36)}-${text.length}`;
}

// Age of a request. Date-only values carry no time: parsing them as UTC
// midnight made a request created today look "23 hours" old by evening.
// A date-only request is aged in whole Riyadh calendar days instead.
export function approvalAgeHours(requestedAt, now = new Date().toISOString()) {
  const text = String(requestedAt || '').trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const days = daysBetween(text, riyadhToday(new Date(now)));
    return days == null ? null : Math.max(0, days * 24);
  }
  const start = Date.parse(text);
  const end = Date.parse(now);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.round((end - start) / 3600000));
}

export function collectPendingApprovals(input = {}, now = new Date().toISOString()) {
  // Latest decision per document; it hides the item only while the
  // document still matches the fingerprint that was decided on. Legacy
  // decisions without a fingerprint hide it unless the document was
  // edited after the decision time.
  const latestDecision = new Map();
  (input.approvals || []).map(unwrap)
    .filter(a => ['approved', 'rejected'].includes(a.status))
    .forEach(a => {
      const key = `${a.documentType}:${a.documentId}`;
      const previous = latestDecision.get(key);
      if (!previous || String(a.decidedAt || '') >= String(previous.decidedAt || '')) {
        latestDecision.set(key, a);
      }
    });
  const items = [];
  const add = (documentType, record, title, amount, requestedAt, view, meta = {}) => {
    const key = `${documentType}:${record.id}`;
    const fingerprint = meta.fingerprint || documentFingerprint(record);
    const decision = latestDecision.get(key);
    let legacyDecision = false;
    if (decision) {
      if (decision.documentFingerprint) {
        if (decision.documentFingerprint === fingerprint) return;
      } else {
        // Legacy decision without a fingerprint (A-10/E36): it hides the
        // item only when the document provably was not edited after the
        // decision. A missing/unparseable updatedAt cannot prove that,
        // so the item returns to the inbox flagged, instead of a later
        // edit being hidden forever.
        legacyDecision = true;
        const editedAt = Date.parse(record.updatedAt || record.modifiedAt || '');
        const decidedAt = Date.parse(decision.decidedAt || '');
        if (!Number.isNaN(editedAt) && !Number.isNaN(decidedAt) && editedAt <= decidedAt) return;
      }
    }
    const ageHours = approvalAgeHours(requestedAt, now);
    items.push({
      key, documentType, documentId: record.id, title, amount: managerMoney(amount),
      requestedAt: requestedAt || '', requestedBy: record.createdByName || record.requestedBy || '',
      requestedById: record.createdBy || record.requestedById || '',
      ageHours, escalated: ageHours != null && ageHours >= APPROVAL_ESCALATION_HOURS, view,
      fingerprint, meta, previouslyDecided: Boolean(decision),
      legacyDecisionWithoutFingerprint: legacyDecision,
    });
  };
  (input.purchaseInvoices || []).map(unwrap).filter(p => p.status === 'draft')
    .forEach(p => add('purchase_invoice', p, `فاتورة شراء ${p.number || ''}`.trim(),
      p.grandTotal, p.createdAt || p.date, 'purchases'));
  (input.contracts || []).map(unwrap).filter(c => (unwrap(c).status || 'draft') === 'draft')
    .forEach(raw => { const c = unwrap(raw); add('contract', c, `عقد ${c.number || ''}`.trim(),
      c.totalValue, c.createdAt || c.date, 'contracts'); });
  (input.quotes || []).map(unwrap).forEach(q => {
    const details = q.details || q;
    const status = details.status || q.status || 'draft';
    const discount = num(details.discountAmount ?? q.discountAmount ?? details.discount ?? q.discount)
      || (Array.isArray(q.items) ? q.items.reduce((sum, item) => sum + num(item?.discount), 0) : 0);
    if (status !== 'draft' || discount <= 0 || details.discountApproved) return;
    add('quote_discount', q, `خصم عرض سعر ${details.number || q.number || q.quoteNumber || ''}`.trim(),
      discount, q.createdAt || details.date || q.date, 'quotes');
  });
  (input.claims || []).map(unwrap).filter(c => ['draft', 'pending', 'submitted'].includes(c.status))
    .forEach(c => add('claim', c, `مطالبة ${c.number || c.claimNumber || ''}`.trim(),
      c.claimAmount, c.createdAt || c.date, 'claims'));
  const payrollMonths = new Map();
  (input.payrolls || []).map(unwrap).filter(p => ['draft', 'pending', 'pending_approval'].includes(p.status))
    .forEach(p => {
      const month = p.month || '';
      const group = payrollMonths.get(month)
        || { id: `payroll-${month}`, month, amount: 0, createdAt: p.createdAt || '', records: [] };
      group.amount += num(p.netSalary ?? p.netAmount ?? p.totalNet);
      group.records.push(p);
      if (!group.createdAt && p.createdAt) group.createdAt = p.createdAt;
      payrollMonths.set(month, group);
    });
  payrollMonths.forEach(group => add('payroll', group, `مسير رواتب ${group.month}`,
    group.amount, group.createdAt, 'hr', {
      recordIds: group.records.map(r => r.id),
      fingerprint: documentFingerprint(group.records),
    }));
  (input.leaves || []).map(unwrap).filter(l => l.status === 'pending')
    .forEach(l => add('leave', l, `إجازة ${l.employeeName || ''}`.trim(), 0, l.createdAt || l.startDate, 'hr'));
  (input.commissions || []).map(unwrap).filter(c => c.status === 'pending')
    .forEach(c => add('commission', c, `عمولة ${c.employeeName || ''}`.trim(),
      c.commissionAmount, c.createdAt || c.date, 'hr'));
  // Subcontract certificates awaiting engineer or finance approval.
  (input.subcontracts || []).map(unwrap)
    .filter(sc => sc.status !== 'cancelled' && !sc.archived)
    .forEach(sc => (Array.isArray(sc.payments) ? sc.payments : [])
      .filter(pay => pay && typeof pay === 'object' && pay.status === 'pending' && !pay.archived)
      .forEach(pay => add('subcontract_certificate', pay,
        `مستخلص باطن ${pay.number || pay.certificateNumber || ''} · ${sc.number || ''}`.trim(),
        pay.amount, pay.createdAt || pay.date || pay.dueDate, 'subcontracts', {
          subcontractId: sc.id,
          stage: pay.engineerApprovedAt ? 'finance' : 'engineer',
        })));
  return items.sort((a, b) =>
    Number(b.escalated) - Number(a.escalated) || b.amount - a.amount
    || String(a.requestedAt).localeCompare(String(b.requestedAt)));
}

export function buildApprovalRecord(item, decision, actor = {}, reason = '', now = new Date().toISOString()) {
  if (!['approved', 'rejected'].includes(decision)) throw new Error('قرار اعتماد غير صالح');
  if (decision === 'rejected' && !String(reason).trim()) throw new Error('سبب الرفض إلزامي');
  return {
    id: `APR-${Date.parse(now)}-${Math.random().toString(36).slice(2, 8)}`,
    documentType: item.documentType, documentId: item.documentId, title: item.title,
    amount: managerMoney(item.amount), status: decision,
    documentFingerprint: item.fingerprint || '',
    requestedBy: item.requestedBy || '', requestedAt: item.requestedAt || '',
    decidedBy: actor.id || '', decidedByName: actor.name || '', decidedByRole: actor.role || '',
    decidedAt: now, reason: String(reason || '').trim(),
    escalated: Boolean(item.escalated),
    selfApproved: Boolean(actor.id && item.requestedById && actor.id === item.requestedById),
  };
}

// --- Inventory reorder ---------------------------------------------------
// Single documented quantity source (E39): the stored currentQuantity
// is authoritative when present (it is what purchase/stock screens
// maintain, including opening stock that predates transactions); the
// transaction sum is only the fallback for products without it, and
// any disagreement is exposed as quantityVariance instead of being
// silently ignored. Reorder rule (E38), same as the inventory screen:
// only an explicit reorderLevel >= 0 alerts (0 means "alert at zero");
// undefined/negative means no reorder level, while out-of-stock and
// negative stock remain their own visible states.
export function inventoryStock(input = {}) {
  const products = (input.products || []).map(unwrap);
  const transactions = (input.transactions || []).map(unwrap);
  const moved = new Map();
  const hasMovements = new Set();
  transactions.forEach(t => {
    if (!t.productId) return;
    const delta = (t.type === 'in' ? 1 : -1) * num(t.quantity);
    moved.set(t.productId, (moved.get(t.productId) || 0) + delta);
    hasMovements.add(t.productId);
  });
  return products.map(product => {
    const movementQuantity = hasMovements.has(product.id) ? (moved.get(product.id) || 0) : null;
    const hasStored = product.currentQuantity != null && product.currentQuantity !== '';
    const quantity = hasStored ? num(product.currentQuantity) : (movementQuantity || 0);
    const quantitySource = hasStored ? 'currentQuantity' : 'transactions';
    const quantityVariance = hasStored && movementQuantity != null
      ? managerMoney(quantity - movementQuantity) : null;
    const rawLevel = product.reorderLevel;
    const reorderLevel = rawLevel != null && rawLevel !== ''
      && Number.isFinite(Number(rawLevel)) && Number(rawLevel) >= 0
      ? Number(rawLevel) : null;
    return {
      ...product, quantity, quantitySource, movementQuantity, quantityVariance,
      hasQuantityVariance: quantityVariance != null && Math.abs(quantityVariance) > 0.005,
      value: managerMoney(quantity * num(product.purchasePrice)),
      reorderLevel,
      reorderLevelInvalid: rawLevel != null && rawLevel !== '' && reorderLevel == null,
      reorderQuantity: product.reorderQuantity != null ? num(product.reorderQuantity) : null,
      belowReorder: reorderLevel != null && quantity <= reorderLevel,
      lowStock: quantity <= 0,
      outOfStock: quantity === 0,
      negativeStock: quantity < 0,
    };
  });
}

// --- End of service (Saudi labor law accrual) ----------------------------
// Accrued monthly: half a month wage per year for the first five years,
// one month per year after. Wage = basic + housing + transport + other
// fixed allowances. Resignation fractions are not applied to the accrual;
// they apply at settlement time.
export function endOfServiceAccrual(employee = {}, today = riyadhToday()) {
  const emp = unwrap(employee);
  if (emp.status && !['active', 'on_leave', 'vacation', 'probation'].includes(emp.status)) return null;
  const join = day(emp.joinDate); const end = day(today);
  if (join == null || end == null || end < join) return null;
  const wage = num(emp.basicSalary) + num(emp.housingAllowance)
    + num(emp.transportAllowance) + num(emp.otherAllowances);
  const years = (end - join) / (365.25 * 86400000);
  const firstYears = Math.min(years, 5);
  const laterYears = Math.max(0, years - 5);
  const accrued = wage * (firstYears * 0.5 + laterYears * 1);
  return {
    employeeId: emp.id, employeeName: emp.name || '', joinDate: emp.joinDate,
    years: Math.round(years * 100) / 100, wage: managerMoney(wage),
    accrued: managerMoney(accrued),
    monthlyAccrual: managerMoney(wage * (years < 5 ? 0.5 : 1) / 12),
  };
}
export function endOfServiceSummary(employees = [], today) {
  const rows = (employees || []).map(e => endOfServiceAccrual(e, today)).filter(Boolean)
    .sort((a, b) => b.accrued - a.accrued);
  return {
    rows,
    totalAccrued: managerMoney(rows.reduce((s, r) => s + r.accrued, 0)),
    monthlyAccrual: managerMoney(rows.reduce((s, r) => s + r.monthlyAccrual, 0)),
  };
}

// --- Late project phases --------------------------------------------------
export function latePhases(phases = [], projects = [], today = riyadhToday()) {
  const projectById = new Map((projects || []).map(unwrap).map(p => [p.id, p]));
  return (phases || []).map(unwrap)
    .filter(p => !['completed', 'cancelled'].includes(p.status)
      && isValidDay(p.endDate) && String(p.endDate).slice(0, 10) < today)
    .map(p => ({
      ...p,
      projectName: projectById.get(p.projectId)?.name || p.projectName || '',
      lateDays: daysBetween(p.endDate, today),
    }))
    .sort((a, b) => (b.lateDays || 0) - (a.lateDays || 0));
}

// --- Six-month cash chart --------------------------------------------------
export function monthlyCashSeries(input = {}, today = riyadhToday(), months = 6) {
  const base = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  const series = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - i, 1));
    series.push({ month: d.toISOString().slice(0, 7), inflow: 0, outflow: 0 });
  }
  const byMonth = new Map(series.map(s => [s.month, s]));
  const put = (date, amount, key) => {
    if (!isValidDay(date)) return;
    const row = byMonth.get(String(date).slice(0, 7));
    // Negative stored amounts never flip direction (E26).
    if (row) row[key] = managerMoney(row[key] + Math.max(0, num(amount)));
  };
  (input.receipts || []).map(unwrap).forEach(r => put(chequeLiquidityDate(r), r.amount, 'inflow'));
  (input.expenses || []).map(unwrap).filter(e => e.status !== 'accrued' && e.status !== 'cancelled')
    .forEach(e => put(chequeLiquidityDate(e), e.amount, 'outflow'));
  (input.supplierPayments || []).map(unwrap).forEach(p => put(chequeLiquidityDate(p), p.amount, 'outflow'));
  (input.employeePayments || []).map(unwrap)
    .forEach(p => put(chequeLiquidityDate({ ...p, date: p.date || p.paymentDate }), p.amount ?? p.netAmount, 'outflow'));
  (input.subcontractPayments || []).map(unwrap)
    .forEach(p => put(chequeLiquidityDate(p), p.amount, 'outflow'));
  (input.subcontractVouchers || []).map(unwrap)
    .filter(v => v.status === 'paid' && v.type !== 'deduction' && !v.archived)
    .forEach(v => put(chequeLiquidityDate({ ...v, date: v.paymentDate || v.voucherDate || v.date }), v.amount, 'outflow'));
  (input.subcontracts || []).map(unwrap).forEach(sc => {
    const voucherCertificateIds = new Set([
      ...(Array.isArray(sc.vouchers) ? sc.vouchers : []),
      ...(input.subcontractVouchers || []),
    ].map(unwrap).filter(v => v.status === 'paid').map(v => v.certificateId).filter(Boolean));
    (Array.isArray(sc.vouchers) ? sc.vouchers : []).map(unwrap)
      .filter(v => v.status === 'paid' && v.type !== 'deduction' && !v.archived)
      .forEach(v => put(chequeLiquidityDate({ ...v, date: v.paymentDate || v.voucherDate || v.date }), v.amount, 'outflow'));
    (Array.isArray(sc.payments) ? sc.payments : []).map(unwrap)
      .filter(pay => pay.status === 'paid' && pay.paymentDate && !voucherCertificateIds.has(pay.id))
      .forEach(pay => put(chequeLiquidityDate({ ...pay, date: pay.paymentDate }), pay.amount, 'outflow'));
  });
  return series;
}
