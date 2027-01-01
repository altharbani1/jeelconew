// JEELCO Finance manager dashboard: pure aggregation helpers shared by the
// manager screen and node tests. No stored totals: every figure is derived
// from source records, except bank opening balances and approval records.

export const BANK_ACCOUNTS_COLLECTION = 'jilco_bank_accounts';
export const APPROVALS_COLLECTION = 'jilco_approvals';
export const APPROVAL_SETTINGS_COLLECTION = 'jilco_approval_settings';

export const APPROVAL_LIMITS_DEFAULT = { manager: 50000, accountant: 10000, sales: 0, technician: 0, admin: Infinity };
export const APPROVAL_ESCALATION_HOURS = 48;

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

export function periodRange(period = 'month', today = new Date().toISOString().slice(0, 10)) {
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
export function computeReceivables(input = {}, today = new Date().toISOString().slice(0, 10)) {
  const invoices = (input.invoices || []).map(unwrap)
    .filter(i => i.status !== 'cancelled' && !i.voidedAt && i.status !== 'draft');
  const claims = (input.claims || []).map(unwrap)
    .filter(c => !['cancelled', 'draft', 'paid'].includes(c.status));
  const rows = [];
  invoices.forEach(i => {
    const due = managerMoney(num(i.grandTotal ?? i.total) - num(i.paidAmount));
    if (due > 0.005) rows.push({
      id: `invoice-${i.id}`, kind: 'invoice', ref: i.number || '', customer: i.customerName || '',
      amount: due, dueDate: i.dueDate || i.date || '', ageDays: daysBetween(i.dueDate || i.date, today),
    });
  });
  claims.forEach(c => {
    const due = managerMoney(num(c.claimAmount) - num(c.paidAmount));
    if (due > 0.005) rows.push({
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
    .filter(p => !['draft', 'cancelled'].includes(p.status));
  const supplierDue = managerMoney(purchases.reduce((s, p) =>
    s + Math.max(0, num(p.grandTotal) - num(p.paidAmount)), 0));
  const payrolls = (input.payrolls || []).map(unwrap)
    .filter(p => !['paid', 'cancelled'].includes(p.status));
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
export function computeExpectedCashFlow(input = {}, today = new Date().toISOString().slice(0, 10), horizonDays = 30) {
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
    .filter(p => !['draft', 'cancelled', 'paid'].includes(p.status))
    .forEach(p => {
      const due = managerMoney(num(p.grandTotal) - num(p.paidAmount));
      const date = p.dueDate || p.date || '';
      if (due > 0.005 && within(date)) outflowRows.push({
        id: `purchase-${p.id}`, kind: 'supplier', ref: p.number || '',
        name: p.supplierName || '', amount: due, dueDate: date,
      });
    });
  (input.payrolls || []).map(unwrap)
    .filter(p => !['paid', 'cancelled'].includes(p.status))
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
  const value = limits[role];
  return value == null ? 0 : value;
}
export function canApproveAmount(role, amount, settings = {}) {
  if (role === 'admin') return true;
  return num(amount) <= approvalLimitFor(role, settings);
}

export function collectPendingApprovals(input = {}, now = new Date().toISOString()) {
  const decided = new Set((input.approvals || []).map(unwrap)
    .filter(a => ['approved', 'rejected'].includes(a.status))
    .map(a => `${a.documentType}:${a.documentId}`));
  const items = [];
  const add = (documentType, record, title, amount, requestedAt, view) => {
    const key = `${documentType}:${record.id}`;
    if (decided.has(key)) return;
    const ageHours = requestedAt
      ? Math.max(0, Math.round((Date.parse(now) - Date.parse(requestedAt)) / 3600000)) : null;
    items.push({
      key, documentType, documentId: record.id, title, amount: managerMoney(amount),
      requestedAt: requestedAt || '', requestedBy: record.createdByName || record.requestedBy || '',
      ageHours, escalated: ageHours != null && ageHours >= APPROVAL_ESCALATION_HOURS, view,
    });
  };
  (input.purchaseInvoices || []).map(unwrap).filter(p => p.status === 'draft')
    .forEach(p => add('purchase_invoice', p, `فاتورة شراء ${p.number || ''}`.trim(),
      p.grandTotal, p.createdAt || p.date, 'purchases'));
  (input.contracts || []).map(unwrap).filter(c => (unwrap(c).status || 'draft') === 'draft')
    .forEach(raw => { const c = unwrap(raw); add('contract', c, `عقد ${c.number || ''}`.trim(),
      c.totalValue, c.createdAt || c.date, 'contracts'); });
  (input.quotes || []).map(unwrap).filter(q => q.status === 'draft' && num(q.discountAmount ?? q.discount) > 0)
    .forEach(q => add('quote_discount', q, `خصم عرض سعر ${q.number || q.quoteNumber || ''}`.trim(),
      q.discountAmount ?? q.discount, q.createdAt || q.date, 'quotes'));
  (input.claims || []).map(unwrap).filter(c => ['draft', 'pending', 'submitted'].includes(c.status))
    .forEach(c => add('claim', c, `مطالبة ${c.number || c.claimNumber || ''}`.trim(),
      c.claimAmount, c.createdAt || c.date, 'claims'));
  const payrollMonths = new Map();
  (input.payrolls || []).map(unwrap).filter(p => ['draft', 'pending', 'pending_approval'].includes(p.status))
    .forEach(p => {
      const month = p.month || '';
      const group = payrollMonths.get(month) || { id: `payroll-${month}`, month, amount: 0, createdAt: p.createdAt || '' };
      group.amount += num(p.netSalary ?? p.netAmount ?? p.totalNet);
      payrollMonths.set(month, group);
    });
  payrollMonths.forEach(group => add('payroll', group, `مسير رواتب ${group.month}`, group.amount, group.createdAt, 'hr'));
  (input.leaves || []).map(unwrap).filter(l => l.status === 'pending')
    .forEach(l => add('leave', l, `إجازة ${l.employeeName || ''}`.trim(), 0, l.createdAt || l.startDate, 'hr'));
  (input.commissions || []).map(unwrap).filter(c => c.status === 'pending')
    .forEach(c => add('commission', c, `عمولة ${c.employeeName || ''}`.trim(),
      c.commissionAmount, c.createdAt || c.date, 'hr'));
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
    const reorderLevel = product.reorderLevel != null ? num(product.reorderLevel) : null;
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
export function endOfServiceAccrual(employee = {}, today = new Date().toISOString().slice(0, 10)) {
  const emp = unwrap(employee);
  if (emp.status && !['active', 'on_leave', 'probation'].includes(emp.status)) return null;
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
export function latePhases(phases = [], projects = [], today = new Date().toISOString().slice(0, 10)) {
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
export function monthlyCashSeries(input = {}, today = new Date().toISOString().slice(0, 10), months = 6) {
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
