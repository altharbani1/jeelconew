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
export const managerMoney = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const unwrap = record => (record && typeof record === 'object' && record.data && typeof record.data === 'object'
  ? { ...record.data, id: record.data.id || record.id } : record || {});
export const unwrapRecord = unwrap;
const day = value => {
  const text = String(value || '').slice(0, 10);
  const time = Date.parse(`${text}T00:00:00Z`);
  return Number.isNaN(time) ? null : time;
};
export const daysBetween = (from, to) => {
  const a = day(from); const b = day(to);
  return a == null || b == null ? null : Math.round((b - a) / 86400000);
};

export function periodRange(period = 'month', today = riyadhToday()) {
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
  return Boolean(value) && value >= range.from && value <= range.to;
};

// --- Bank / cash ledger -------------------------------------------------
// Balance = opening balance + linked receipts - linked expenses, supplier
// payments and employee payments. Unlinked cash movements are reported
// separately so the manager sees exactly what is not yet in the ledger.
export function computeBankLedger(input = {}) {
  const accounts = (input.accounts || []).map(unwrap).filter(a => a.status !== 'archived');
  const receipts = (input.receipts || []).map(unwrap);
  const expenses = (input.expenses || []).map(unwrap);
  const supplierPayments = (input.supplierPayments || []).map(unwrap);
  const employeePayments = (input.employeePayments || []).map(unwrap);
  const movements = [];
  const add = (kind, record, amount, date, ref, description) => movements.push({
    id: `${kind}-${record.id || ref}`, kind, accountId: record.bankAccountId || record.accountId || '',
    amount: managerMoney(amount), date: String(date || '').slice(0, 10), ref: ref || '', description: description || '',
  });
  receipts.forEach(r => add('receipt', r, num(r.amount), r.date, r.number, r.receivedFrom));
  expenses.forEach(e => add('expense', e, -num(e.amount), e.date, e.number, e.paidTo || e.description));
  supplierPayments.forEach(p => add('supplier_payment', p, -num(p.amount), p.date, p.number || p.reference, p.supplierName));
  employeePayments.forEach(p => add('employee_payment', p, -num(p.amount ?? p.netAmount), p.date || p.paymentDate, p.number, p.employeeName));

  const known = new Set(accounts.map(a => a.id));
  const rows = accounts.map(account => {
    const own = movements.filter(m => m.accountId === account.id)
      .sort((a, b) => a.date.localeCompare(b.date));
    const opening = managerMoney(account.openingBalance);
    const inflow = managerMoney(own.filter(m => m.amount > 0).reduce((s, m) => s + m.amount, 0));
    const outflow = managerMoney(-own.filter(m => m.amount < 0).reduce((s, m) => s + m.amount, 0));
    return {
      ...account, openingBalance: opening, inflow, outflow,
      balance: managerMoney(opening + inflow - outflow),
      movements: own.slice(-30).reverse(),
      movementCount: own.length,
    };
  });
  const unlinked = movements.filter(m => !m.accountId || !known.has(m.accountId));
  return {
    accounts: rows,
    totalBalance: managerMoney(rows.reduce((s, a) => s + a.balance, 0)),
    openingTotal: managerMoney(rows.reduce((s, a) => s + a.openingBalance, 0)),
    hasAccounts: rows.length > 0,
    unlinkedCount: unlinked.length,
    unlinkedNet: managerMoney(unlinked.reduce((s, m) => s + m.amount, 0)),
    unlinked: unlinked.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30),
  };
}

// --- Receivables / payables --------------------------------------------
export function computeReceivables(input = {}, today = riyadhToday()) {
  const invoices = (input.invoices || []).map(unwrap)
    .filter(i => i.status !== 'cancelled' && !i.voidedAt && i.status !== 'draft');
  const claims = (input.claims || []).map(unwrap)
    .filter(c => !['cancelled', 'draft', 'paid', 'rejected'].includes(c.status));
  // Issued tax notes adjust the invoice they belong to: a credit note
  // reduces what is owed, a debit note increases it. Ignoring them
  // overstates receivables after a credit note and hides debit notes.
  const notes = (input.taxNotes || []).map(unwrap).filter(n => n.status === 'issued');
  const noteDelta = invoiceNumber => managerMoney(notes
    .filter(n => n.originalInvoiceNumber === invoiceNumber)
    .reduce((sum, n) => sum + (n.kind === 'debit' ? 1 : -1) * num(n.grandTotal), 0));
  const invoiceDue = i => managerMoney(
    num(i.grandTotal ?? i.total) + noteDelta(i.number)
    - num(i.paidAmount) - num(i.openingPaidAmount));

  const rows = [];
  const invoiceRows = invoices.map(i => ({ invoice: i, due: invoiceDue(i) }));
  invoiceRows.forEach(({ invoice: i, due }) => {
    if (due > 0.005) rows.push({
      id: `invoice-${i.id}`, kind: 'invoice', ref: i.number || '', customer: i.customerName || '',
      amount: due, dueDate: i.dueDate || i.date || '', ageDays: daysBetween(i.dueDate || i.date, today),
    });
  });
  // A debit note whose original invoice is gone/cancelled is still owed.
  const knownNumbers = new Set(invoices.map(i => i.number).filter(Boolean));
  notes.filter(n => n.kind === 'debit' && !knownNumbers.has(n.originalInvoiceNumber))
    .forEach(n => {
      const due = managerMoney(num(n.grandTotal) - num(n.paidAmount));
      if (due > 0.005) rows.push({
        id: `debit-note-${n.id}`, kind: 'debit_note', ref: n.number || '',
        customer: n.customerName || '', amount: due,
        dueDate: n.dueDate || n.date || '', ageDays: daysBetween(n.dueDate || n.date, today),
      });
    });

  // A claim and the invoice issued for the same installment are one debt,
  // not two. Explicit links win; otherwise a claim whose customer and
  // outstanding amount match an invoice (with no conflicting project or
  // contract link) is the same installment. Each invoice covers one claim.
  const normName = value => String(value || '').trim().replace(/\s+/g, ' ');
  const sameCustomer = (claim, invoice) => {
    if (claim.customerId && invoice.customerId) return claim.customerId === invoice.customerId;
    const a = normName(claim.customerName || claim.clientName);
    const b = normName(invoice.customerName);
    return Boolean(a) && a === b;
  };
  const conflictingLink = (claim, invoice) =>
    (claim.projectId && invoice.projectId && claim.projectId !== invoice.projectId)
    || (claim.contractId && invoice.contractId && claim.contractId !== invoice.contractId);
  const explicitlyLinked = (claim, invoice) =>
    (claim.invoiceId && (claim.invoiceId === invoice.id || claim.invoiceId === invoice.number))
    || (claim.invoiceNumber && claim.invoiceNumber === invoice.number)
    || (invoice.claimId && invoice.claimId === claim.id)
    || (invoice.claimNumber && (invoice.claimNumber === claim.number || invoice.claimNumber === claim.claimNumber));
  const coveredInvoices = new Set();
  claims.forEach(c => {
    const due = managerMoney(num(c.claimAmount) - num(c.paidAmount));
    if (due <= 0.005) return;
    const match = invoiceRows.find(({ invoice, due: invDue }) =>
      !coveredInvoices.has(invoice.id) && sameCustomer(c, invoice) && !conflictingLink(c, invoice)
      && (explicitlyLinked(c, invoice) || Math.abs(invDue - due) <= 0.01));
    if (match) { coveredInvoices.add(match.invoice.id); return; }
    rows.push({
      id: `claim-${c.id}`, kind: 'claim', ref: c.number || c.claimNumber || '',
      customer: c.customerName || c.clientName || '', amount: due,
      dueDate: c.dueDate || c.date || '', ageDays: daysBetween(c.dueDate || c.date, today),
    });
  });
  const byCustomer = new Map();
  rows.forEach(r => byCustomer.set(r.customer || 'غير محدد',
    managerMoney((byCustomer.get(r.customer || 'غير محدد') || 0) + r.amount)));
  return {
    total: managerMoney(rows.reduce((s, r) => s + r.amount, 0)),
    overdue: managerMoney(rows.filter(r => (r.ageDays ?? 0) > 0).reduce((s, r) => s + r.amount, 0)),
    rows: rows.sort((a, b) => (b.ageDays ?? -9999) - (a.ageDays ?? -9999)),
    topDebtors: [...byCustomer.entries()].map(([customer, amount]) => ({ customer, amount }))
      .sort((a, b) => b.amount - a.amount).slice(0, 5),
  };
}

export function computePayables(input = {}) {
  const purchases = (input.purchaseInvoices || []).map(unwrap)
    .filter(p => !['draft', 'cancelled', 'rejected'].includes(p.status));
  const supplierDue = managerMoney(purchases.reduce((s, p) =>
    s + Math.max(0, num(p.grandTotal) - num(p.paidAmount)), 0));
  const payrolls = (input.payrolls || []).map(unwrap)
    .filter(p => !['paid', 'cancelled', 'rejected'].includes(p.status));
  const payrollDue = managerMoney(payrolls.reduce((s, p) =>
    s + Math.max(0, num(p.netSalary ?? p.netAmount ?? p.totalNet) - num(p.paidAmount)), 0));
  const subcontracts = (input.subcontracts || []).map(unwrap)
    .filter(s => s.status !== 'cancelled' && !s.archived);
  let subcontractDue = 0;
  subcontracts.forEach(s => (Array.isArray(s.payments) ? s.payments : [])
    .filter(p => p.status === 'approved' && !p.archived)
    .forEach(p => { subcontractDue += num(p.amount); }));
  subcontractDue = managerMoney(subcontractDue);
  return {
    supplierDue, payrollDue, subcontractDue,
    total: managerMoney(supplierDue + payrollDue + subcontractDue),
  };
}

// --- Expected cash flow (estimate, from due dates) ----------------------
export function computeExpectedCashFlow(input = {}, today = riyadhToday(), horizonDays = 30) {
  const end = new Date(Date.parse(`${today}T00:00:00Z`) + horizonDays * 86400000)
    .toISOString().slice(0, 10);
  const within = date => {
    const value = String(date || '').slice(0, 10);
    return Boolean(value) && value <= end; // overdue counts as due now
  };
  const receivables = computeReceivables(input, today);
  const inflowRows = receivables.rows.filter(r => within(r.dueDate));
  const inflow = managerMoney(inflowRows.reduce((s, r) => s + r.amount, 0));

  const outflowRows = [];
  (input.purchaseInvoices || []).map(unwrap)
    .filter(p => !['draft', 'cancelled', 'paid', 'rejected'].includes(p.status))
    .forEach(p => {
      const due = managerMoney(num(p.grandTotal) - num(p.paidAmount));
      const date = p.dueDate || p.date || '';
      if (due > 0.005 && within(date)) outflowRows.push({
        id: `purchase-${p.id}`, kind: 'supplier', ref: p.number || '',
        name: p.supplierName || '', amount: due, dueDate: date,
      });
    });
  (input.payrolls || []).map(unwrap)
    .filter(p => !['paid', 'cancelled', 'rejected'].includes(p.status))
    .forEach(p => {
      const due = managerMoney(num(p.netSalary ?? p.netAmount ?? p.totalNet) - num(p.paidAmount));
      const date = p.dueDate || (p.month ? `${p.month}-28` : '');
      if (due > 0.005 && within(date)) outflowRows.push({
        id: `payroll-${p.id}`, kind: 'payroll', ref: p.month || '',
        name: p.employeeName || '', amount: due, dueDate: date,
      });
    });
  (input.subcontracts || []).map(unwrap)
    .filter(s => s.status !== 'cancelled' && !s.archived)
    .forEach(s => (Array.isArray(s.payments) ? s.payments : [])
      .filter(p => p.status === 'approved' && !p.archived)
      .forEach(p => {
        const date = p.dueDate || p.date || s.date || '';
        if (num(p.amount) > 0 && within(date)) outflowRows.push({
          id: `subcontract-${s.id}-${p.id}`, kind: 'subcontract', ref: s.number || '',
          name: s.subcontractorName || '', amount: managerMoney(p.amount), dueDate: date,
        });
      }));
  const outflow = managerMoney(outflowRows.reduce((s, r) => s + r.amount, 0));
  return {
    estimate: true, horizonDays, from: today, to: end,
    inflow, outflow, net: managerMoney(inflow - outflow),
    inflowRows, outflowRows: outflowRows.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
  };
}

// --- Unified approvals (light BPM) --------------------------------------
// Pending items are derived from document states; decisions are stored as
// approval records so who approved what, when and why is one register.
export function approvalLimitFor(role, settings = {}) {
  const limits = { ...APPROVAL_LIMITS_DEFAULT, ...(settings?.limits || {}) };
  const value = Number(limits[role]);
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
  if (role === 'admin') return true;
  if (value === 0) return true;
  const limit = approvalLimitFor(role, settings);
  return limit > 0 && value <= limit;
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
    if (decision) {
      if (decision.documentFingerprint) {
        if (decision.documentFingerprint === fingerprint) return;
      } else {
        const editedAt = record.updatedAt || record.modifiedAt || '';
        if (!editedAt || !decision.decidedAt
          || Date.parse(editedAt) <= Date.parse(decision.decidedAt)) return;
      }
    }
    const ageHours = approvalAgeHours(requestedAt, now);
    items.push({
      key, documentType, documentId: record.id, title, amount: managerMoney(amount),
      requestedAt: requestedAt || '', requestedBy: record.createdByName || record.requestedBy || '',
      ageHours, escalated: ageHours != null && ageHours >= APPROVAL_ESCALATION_HOURS, view,
      fingerprint, meta, previouslyDecided: Boolean(decision),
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
      || (Array.isArray(q.items) ? q.items.reduce((sum, item) => sum + num(item.discount), 0) : 0);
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
      .filter(pay => pay.status === 'pending' && !pay.archived)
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
  };
}

// --- Inventory reorder ---------------------------------------------------
export function inventoryStock(input = {}) {
  const products = (input.products || []).map(unwrap);
  const transactions = (input.transactions || []).map(unwrap);
  const moved = new Map();
  transactions.forEach(t => {
    const delta = (t.type === 'in' ? 1 : -1) * num(t.quantity);
    moved.set(t.productId, (moved.get(t.productId) || 0) + delta);
  });
  return products.map(product => {
    const quantity = product.currentQuantity != null
      ? num(product.currentQuantity) : (moved.get(product.id) || 0);
    const reorderLevel = product.reorderLevel != null && product.reorderLevel !== ''
      ? num(product.reorderLevel) : null;
    return {
      ...product, quantity,
      value: managerMoney(quantity * num(product.purchasePrice)),
      reorderLevel,
      reorderQuantity: product.reorderQuantity != null ? num(product.reorderQuantity) : null,
      belowReorder: reorderLevel != null && quantity <= reorderLevel,
      lowStock: quantity <= 0,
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
      && p.endDate && String(p.endDate).slice(0, 10) < today)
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
    const row = byMonth.get(String(date || '').slice(0, 7));
    if (row) row[key] = managerMoney(row[key] + num(amount));
  };
  (input.receipts || []).map(unwrap).forEach(r => put(r.date, r.amount, 'inflow'));
  (input.expenses || []).map(unwrap).forEach(e => put(e.date, e.amount, 'outflow'));
  (input.supplierPayments || []).map(unwrap).forEach(p => put(p.date, p.amount, 'outflow'));
  (input.employeePayments || []).map(unwrap)
    .forEach(p => put(p.date || p.paymentDate, p.amount ?? p.netAmount, 'outflow'));
  return series;
}
