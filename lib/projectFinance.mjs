// JEELCO Finance project finance: contract revenue, linked document costs,
// committed amounts, budget variance, margin and cash flow. Pure helpers
// shared by the projects UI and node tests. All cost categories are stated
// before VAT where the source separates it (purchases, subcontracts);
// expenses and labor are cash costs as recorded.

export const PROJECT_TAX_RATE = 15;
export const PROJECT_COST_CATEGORIES = ['purchases', 'materials', 'subcontracts', 'labor', 'expenses'];
export const PROJECT_COST_LABELS = {
  purchases: 'مشتريات',
  materials: 'مواد مخزون',
  subcontracts: 'مقاولو باطن',
  labor: 'عمالة',
  expenses: 'مصروفات مباشرة',
};
export const PROJECT_TYPE_LABELS = {
  residential: 'تركيب جديد',
  commercial: 'تجاري',
  maintenance: 'صيانة',
  modernization: 'تحديث',
};

// Halala rounding: single rule in lib/money.mjs (A-21).
import { roundMoney as money } from './money.mjs';
export const projectMoney = money;
const num = value => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
};
const unwrap = record => (record && typeof record === 'object' && record.data && typeof record.data === 'object'
  ? { ...record.data, id: record.data.id || record.id }
  : record || {});

export function contractAmounts(beforeTax) {
  const base = money(Math.max(0, num(beforeTax)));
  const tax = money(base * PROJECT_TAX_RATE / 100);
  return { beforeTax: base, tax, total: money(base + tax) };
}

export function nextProjectNumber(projects = [], year = new Date().getFullYear()) {
  const prefix = `PRJ-${year}-`;
  const max = (projects || []).reduce((highest, raw) => {
    const project = unwrap(raw);
    const match = String(project.number || '').match(new RegExp(`^PRJ-${year}-(\\d+)$`));
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

export function projectDisplayNumber(project = {}) {
  const record = unwrap(project);
  if (record.number) return record.number;
  if (record.contractNumber) return record.contractNumber;
  return String(record.id || '').replace(/^PRJ-/, 'PRJ-').slice(0, 18);
}

// Spread phase windows evenly between project start and delivery so middle
// phases carry planned dates (and lateness) from creation.
export function distributePhaseDates(phases = [], startDate = '', endDate = '') {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!phases.length || Number.isNaN(start) || Number.isNaN(end) || end < start) return phases;
  const totalDays = Math.round((end - start) / 86400000);
  const fmt = time => new Date(time).toISOString().slice(0, 10);
  return phases.map((phase, index) => {
    const phaseStart = start + Math.round(totalDays * index / phases.length) * 86400000;
    const phaseEnd = index === phases.length - 1
      ? end
      : start + Math.round(totalDays * (index + 1) / phases.length) * 86400000;
    return { ...phase, startDate: fmt(phaseStart), endDate: fmt(Math.max(phaseStart, phaseEnd)) };
  });
}

export function payrollGross(payroll = {}) {
  return money(num(payroll.basicSalary) + num(payroll.housingAllowance) + num(payroll.transportAllowance)
    + num(payroll.otherAllowances) + num(payroll.overtimeAmount) + num(payroll.bonuses) + num(payroll.commissions));
}

// Labor allocated to a project from a payroll month, by days or hours worked.
export function laborAllocationAmount(payroll = {}, { days = 0, hours = 0, daysPerMonth = 30, hoursPerDay = 8 } = {}) {
  const gross = payrollGross(payroll);
  const divisorDays = Math.max(1, num(daysPerMonth) || 30);
  if (num(hours) > 0) return money(gross / (divisorDays * Math.max(1, num(hoursPerDay) || 8)) * num(hours));
  return money(gross / divisorDays * Math.max(0, num(days)));
}

export function visibleProjectsForUser(projects = [], phases = [], user = null) {
  const list = (projects || []).map(unwrap);
  if (!user || user.role !== 'technician') return list;
  const assignedProjectIds = new Set((phases || []).map(unwrap)
    .filter(phase => phase.assignedTo === user.id)
    .map(phase => phase.projectId));
  return list.filter(project => project.managerId === user.id
    || (Array.isArray(project.teamMemberIds) && project.teamMemberIds.includes(user.id))
    || assignedProjectIds.has(project.id));
}

const belongsToProject = (record, project) => {
  if (!record) return false;
  if (record.projectId && record.projectId === project.id) return true;
  // Legacy fallback: claims carry the contract link even before projectId.
  if (!record.projectId && project.contractId && record.contractId
    && String(record.contractId) === String(project.contractId)) return true;
  return false;
};


// --- E2E operations fixes (pure helpers shared by UI + tests) ---
export const riyadhDateString = (date = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date instanceof Date ? date : new Date(date));

export const contractStatusOf = contract => {
  const record = unwrap(contract);
  return ['draft', 'approved', 'active', 'ended', 'cancelled'].includes(record.status)
    ? record.status : 'approved'; // legacy contracts predate statuses
};
export const isContractEligibleForProject = contract =>
  ['approved', 'active'].includes(contractStatusOf(contract));

export function validateProjectContract(input = {}) {
  const { contract, projects = [], exceptProjectId = '' } = input;
  if (!contract) return '';
  const record = unwrap(contract);
  if (!isContractEligibleForProject(record)) {
    return contractStatusOf(record) === 'draft'
      ? 'لا يمكن إنشاء مشروع من عقد مسودة؛ اعتمد العقد أولًا.'
      : 'لا يمكن إنشاء مشروع من عقد ملغي أو منتهٍ.';
  }
  const duplicate = (projects || []).map(unwrap).find(project =>
    project.id !== exceptProjectId && record.id && project.contractId === record.id);
  return duplicate
    ? `يوجد مشروع مرتبط بهذا العقد مسبقًا (${duplicate.number || duplicate.name || duplicate.id})؛ لا يُكرر المشروع للعقد نفسه.`
    : '';
}

export function contractDeliveryDate(contract) {
  const record = unwrap(contract);
  if (record.expectedDeliveryDate) return record.expectedDeliveryDate;
  if (record.deliveryDate) return record.deliveryDate;
  if (record.handoverDate) return record.handoverDate;
  if (!record.date) return '';
  const start = new Date(`${record.date}T00:00:00Z`);
  if (Number.isNaN(start.getTime())) return '';
  start.setUTCMonth(start.getUTCMonth() + (Number(record.durationMonths) || 0));
  return start.toISOString().slice(0, 10);
}

// Approved amendment value wins over the value captured when the project
// was created, so project revenue follows contract amendments.
export function effectiveContractBeforeTax(contract, project) {
  const record = unwrap(contract);
  const proj = unwrap(project);
  const approved = (Array.isArray(record.amendments) ? record.amendments : [])
    .filter(a => a?.status === 'approved' && Number(a.newTotalValue) > 0)
    .sort((a, b) => String(a.approvedAt || a.date || '').localeCompare(String(b.approvedAt || b.date || '')));
  if (approved.length) return money(Number(approved[approved.length - 1].newTotalValue) / 1.15);
  if (record.id || record.number) {
    if (num(record.valueBeforeTax)) return money(record.valueBeforeTax);
    if (num(record.totalValue)) return money(num(record.totalValue) / 1.15);
  }
  if (num(proj.contractValueBeforeTax)) return money(proj.contractValueBeforeTax);
  if (num(proj.contractTotalValue)) return money(num(proj.contractTotalValue) / 1.15);
  return 0;
}

const certifiedGross = payments => (payments || [])
  .filter(p => p && typeof p === 'object' && !p.archived && ['approved', 'paid'].includes(p.status))
  .reduce((sum, p) => sum + num(p.grossWorkValue ?? p.amount), 0);

// Remaining contract value is measured against certified work value, not
// net cash paid (retention/recovery/deductions would inflate it).
export function subcontractRemaining(contract, exceptPaymentId = '') {
  const record = unwrap(contract);
  const payments = (Array.isArray(record.payments) ? record.payments : [])
    .filter(p => p && typeof p === 'object' && p.id !== exceptPaymentId);
  return money(Math.max(0, num(record.totalAmount) - certifiedGross(payments)));
}

export function subcontractAdvanceRecoveryCap(contract, vouchers = [], exceptPaymentId = '') {
  const record = unwrap(contract);
  const advancePaid = (vouchers || []).map(unwrap)
    .filter(v => v.subcontractId === record.id && v.type === 'advance' && v.status === 'paid' && !v.archived)
    .reduce((sum, v) => sum + num(v.amount), 0);
  const alreadyRecovered = (Array.isArray(record.payments) ? record.payments : [])
    .filter(p => p && typeof p === 'object' && !p.archived && p.id !== exceptPaymentId
      && ['pending', 'approved', 'paid'].includes(p.status))
    .reduce((sum, p) => sum + num(p.advanceRecoveryAmount), 0);
  return money(Math.max(0, advancePaid - alreadyRecovered));
}

export function subcontractStats(contracts = [], today = riyadhDateString()) {
  const live = (contracts || []).map(unwrap)
    .filter(c => !c.archived && ['active', 'completed'].includes(c.status));
  // Pending (awaiting approval) and approved (awaiting payment) are
  // separate buckets (E48): totalPending is pending only, approved is
  // totalApproved, and totalUnpaid is their sum. Overdue counts follow
  // the same split.
  let totalPaid = 0; let totalPending = 0; let totalApproved = 0;
  let overduePending = 0; let overdueApproved = 0;
  let pendingEngineering = 0; let pendingFinance = 0;
  live.forEach(contract => {
    (Array.isArray(contract.payments) ? contract.payments : [])
      .filter(p => p && typeof p === 'object' && !p.archived).forEach(p => {
        if (p.status === 'paid') totalPaid += Math.max(0, num(p.amount));
        else if (p.status === 'approved') {
          totalApproved += Math.max(0, num(p.amount));
          if (p.dueDate && p.dueDate < today) overdueApproved += 1;
        } else if (p.status === 'pending') {
          totalPending += Math.max(0, num(p.amount));
          if (p.dueDate && p.dueDate < today) overduePending += 1;
        }
        if (p.status === 'pending' && !p.engineerApprovedAt) pendingEngineering += 1;
        if (p.status === 'pending' && p.engineerApprovedAt && !p.financeApprovedAt) pendingFinance += 1;
      });
  });
  return {
    activeContracts: live.filter(c => c.status === 'active').length,
    totalCommitted: money(live.reduce((sum, c) => sum + num(c.totalAmount), 0)),
    totalPaid: money(totalPaid),
    totalPending: money(totalPending),
    totalApproved: money(totalApproved),
    totalUnpaid: money(totalPending + totalApproved),
    pendingEngineering, pendingFinance, overduePending, overdueApproved,
  };
}

// Match a purchase line to a stock product by identity, not name alone:
// explicit productId, else part number + supplier, else a unique
// name + supplier whose part number does not conflict.
export function matchPurchaseProduct(item = {}, products = [], supplierId = '') {
  const list = (products || []).map(unwrap);
  const supplierOk = product => !supplierId || !product.supplierId || product.supplierId === supplierId;
  if (item.productId) {
    const byId = list.find(product => product.id === item.productId && supplierOk(product));
    if (byId) return byId;
  }
  const part = String(item.partNumber || item.details || '').trim().toLowerCase();
  const name = String(item.description || item.name || '').trim().toLowerCase();
  if (part) {
    const byPart = list.filter(product => supplierOk(product)
      && String(product.partNumber || '').trim().toLowerCase() === part);
    if (byPart.length === 1) return byPart[0];
    if (byPart.length > 1) return null;
  }
  const byName = list.filter(product => supplierOk(product)
    && String(product.name || '').trim().toLowerCase() === name
    && (!part || !product.partNumber
      || String(product.partNumber).trim().toLowerCase() === part));
  return byName.length === 1 ? byName[0] : null;
}

export function purchaseStockPlan(items = [], products = [], supplierId = '') {
  const matchedById = new Map(); const unmatched = [];
  (items || []).forEach(item => {
    const product = matchPurchaseProduct(item, products, supplierId);
    if (!product) { unmatched.push(item); return; }
    const entry = matchedById.get(product.id) || { product, quantity: 0, items: [] };
    entry.quantity += num(item.quantity); entry.items.push(item);
    matchedById.set(product.id, entry);
  });
  return { matched: [...matchedById.values()], unmatched };
}

// Actual supplier payments decide what is due; a manually-set "paid"
// status without a payment record does not remove the amount due.
export function purchasePaidAmount(invoice, payments) {
  const record = unwrap(invoice);
  // When payments are supplied (even an empty list) they are the truth:
  // a 'paid' status with no payment record is still fully due (E47),
  // and a stale paidAmount field never overrides actual payments
  // (A-09). Negative payment amounts never increase what is due (E26).
  if (Array.isArray(payments)) {
    return money(payments.map(unwrap)
      .filter(p => p.invoiceId === record.id)
      .reduce((sum, p) => sum + Math.max(0, num(p.amount)), 0));
  }
  return record.status === 'paid' ? 0 : money(Math.max(0, num(record.paidAmount)));
}
export function purchaseDueAmount(invoice, payments = []) {
  const record = unwrap(invoice);
  if (record.status === 'draft') return 0;
  return money(Math.max(0, num(record.grandTotal) - purchasePaidAmount(record, payments)));
}
export function derivedPurchaseStatus(invoice, payments = []) {
  const record = unwrap(invoice);
  if (record.status === 'draft') return 'draft';
  const paid = purchasePaidAmount(record, payments);
  if (num(record.grandTotal) > 0 && paid >= num(record.grandTotal) - 0.005) return 'paid';
  if (paid > 0) return 'partial';
  return 'approved';
}

// One reorder rule everywhere (inventory screen + manager dashboard):
// only an explicit reorderLevel alerts; negative stock is its own state.
export function inventoryStockState(product = {}) {
  const record = unwrap(product);
  const quantity = num(record.currentQuantity);
  // Same reorder rule as inventoryStock (E38): explicit level >= 0
  // only; undefined/negative means no reorder level.
  const reorderLevel = record.reorderLevel != null && record.reorderLevel !== ''
    && Number.isFinite(Number(record.reorderLevel)) && Number(record.reorderLevel) >= 0
    ? Number(record.reorderLevel) : null;
  if (quantity < 0) return 'negative';
  if (quantity === 0) return 'out';
  if (reorderLevel != null && quantity <= reorderLevel) return 'low';
  return 'ok';
}

export const normalizeEmployeeStatus = status =>
  status === 'on_leave' ? 'vacation' : status;

// Saudi end-of-service: full award (half month x first 5 years, full month
// after) except resignation (third / two-thirds / full by tenure) and
// Article-80 dismissal (none). Stops at terminationDate when supplied.
export function endOfServiceAmount(input = {}) {
  const { joinDate, endDate, salary, reason = 'employer' } = input;
  if (!joinDate || !(num(salary) > 0)) return 0;
  const start = Date.parse(`${joinDate}T00:00:00Z`);
  const end = Date.parse(`${endDate || riyadhDateString()}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return 0;
  const years = (end - start) / (365.25 * 86400000);
  const full = years <= 5 ? (num(salary) / 2) * years
    : (num(salary) / 2) * 5 + num(salary) * (years - 5);
  if (reason === 'article80') return 0;
  if (reason === 'resignation') {
    if (years < 2) return 0;
    if (years < 5) return money(full / 3);
    if (years < 10) return money(full * 2 / 3);
  }
  return money(full);
}

// Payroll eligibility/proration for a month: paid leave (vacation/on_leave)
// stays in the run; join/termination inside the month and approved unpaid
// leave prorate the fixed salary.
export function payrollProration(employee = {}, month = '', leaves = []) {
  const record = unwrap(employee);
  const status = normalizeEmployeeStatus(record.status);
  const [year, monthNumber] = String(month).split('-').map(Number);
  if (!year || !monthNumber) return { eligible: false, factor: 0, payableDays: 0, daysInMonth: 0, unpaidLeaveDays: 0 };
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;
  const from = record.joinDate && record.joinDate > monthStart ? record.joinDate : monthStart;
  const termination = record.terminationDate || record.endDate || '';
  const to = termination && termination < monthEnd ? termination : monthEnd;
  const employedInMonth = (!record.joinDate || record.joinDate <= monthEnd)
    && (!termination || termination >= monthStart) && from <= to;
  const eligibleStatus = ['active', 'vacation'].includes(status)
    || (status === 'terminated' && employedInMonth && Boolean(termination));
  if (!employedInMonth || !eligibleStatus) {
    return { eligible: false, factor: 0, payableDays: 0, daysInMonth, unpaidLeaveDays: 0 };
  }
  const dayMs = 86400000;
  const overlapDays = (a, b) => Math.max(0,
    Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / dayMs) + 1);
  let unpaidLeaveDays = 0;
  (leaves || []).map(unwrap)
    .filter(leave => leave.employeeId === record.id && leave.status === 'approved' && leave.type === 'unpaid')
    .forEach(leave => {
      const start = leave.startDate > from ? leave.startDate : from;
      const end = leave.endDate < to ? leave.endDate : to;
      if (start <= end) unpaidLeaveDays += overlapDays(start, end);
    });
  const payableDays = Math.max(0, overlapDays(from, to) - unpaidLeaveDays);
  return {
    eligible: payableDays > 0, factor: payableDays / daysInMonth,
    payableDays, daysInMonth, unpaidLeaveDays,
  };
}

export function computeProjectFinance(input = {}) {
  const project = unwrap(input.project);
  const contract = unwrap(input.contract);
  const contractShared = (input.allProjects || []).map(unwrap)
    .some(other => other.id !== project.id && project.contractId && other.contractId === project.contractId);
  const claims = (input.claims || []).map(unwrap).filter(record =>
    record.projectId === project.id
    || (!contractShared && belongsToProject(record, project)));
  const invoices = (input.invoices || []).map(unwrap)
    .filter(record => record.projectId === project.id && record.status !== 'cancelled' && !record.voidedAt);
  const receipts = (input.receipts || []).map(unwrap);
  const purchases = (input.purchases || []).map(unwrap).filter(record => record.projectId === project.id);
  const subcontracts = (input.subcontracts || []).map(unwrap)
    .filter(record => (record.projectId || record.projectLegacyId) === project.id && record.status !== 'cancelled' && !record.archived);
  const expenses = (input.expenses || []).map(unwrap).filter(record => record.projectId === project.id);
  const materials = (input.inventoryTransactions || []).map(unwrap)
    .filter(record => record.type === 'out' && record.referenceSource === 'project' && record.referenceId === project.id);
  const laborAllocations = Array.isArray(project.laborAllocations) ? project.laborAllocations : [];

  const beforeTax = effectiveContractBeforeTax(contract, project);
  const revenue = contractAmounts(beforeTax);

  const rows = [];
  const categories = Object.fromEntries(PROJECT_COST_CATEGORIES.map(key => [key, {
    key, label: PROJECT_COST_LABELS[key],
    budget: money(project.costBudget?.[key]),
    actual: 0, committed: 0, paid: 0, variance: 0,
  }]));
  const addRow = row => {
    rows.push(row);
    const category = categories[row.category];
    category.actual = money(category.actual + num(row.actual));
    category.committed = money(category.committed + num(row.committed));
    category.paid = money(category.paid + num(row.paid));
  };

  let unknownMaterialCosts = 0;
  purchases.forEach(purchase => {
    const beforeVat = money(num(purchase.totalAmount)
      || Math.max(0, num(purchase.grandTotal) - num(purchase.taxAmount)));
    const grand = money(num(purchase.grandTotal) || beforeVat * 1.15);
    const paidCash = money(Math.min(grand, Math.max(0,
      Array.isArray(input.supplierPayments)
        ? purchasePaidAmount(purchase, input.supplierPayments)
        : num(purchase.paidAmount))));
    const isDraft = purchase.status === 'draft';
    addRow({
      id: `purchase-${purchase.id}`, category: 'purchases', date: purchase.date || '',
      ref: purchase.number || '', source: 'فاتورة شراء',
      description: purchase.projectName ? `مشتريات مشروع · ${purchase.number || ''}` : `فاتورة شراء ${purchase.number || ''}`,
      actual: isDraft ? 0 : beforeVat,
      // Approved purchase cost is already actual in full; counting the
      // unpaid remainder again as committed would double it.
      committed: isDraft ? beforeVat : 0,
      paid: paidCash, status: purchase.status || '',
    });
  });

  const purchaseIds = new Set(purchases.map(purchase => purchase.id));
  let doubleCountedMaterials = 0;
  materials.forEach(item => {
    // Exclusion rule (A-09): material bought on a project purchase
    // invoice and then issued from stock to the same project is one
    // cost. When the issue links back to that purchase invoice, the
    // purchase row already carries it, so the issue row is shown at
    // zero with an explicit label instead of double-counting.
    const linkedPurchaseId = item.purchaseInvoiceId || item.sourcePurchaseId || '';
    if (linkedPurchaseId && purchaseIds.has(linkedPurchaseId)) {
      doubleCountedMaterials += 1;
      addRow({
        id: `material-${item.id}`, category: 'materials', date: item.date || '',
        ref: String(item.id || '').slice(-6), source: 'صرف مخزون',
        description: `صرف مواد: ${item.productName || ''} (${num(item.quantity)}) — محسوب في فاتورة الشراء`,
        actual: 0, committed: 0, paid: 0, status: 'مستبعد لمنع الازدواج',
      });
      return;
    }
    const known = item.unitCost != null && Number.isFinite(Number(item.unitCost));
    if (!known) unknownMaterialCosts += 1;
    const cost = known ? money(num(item.quantity) * num(item.unitCost)) : 0;
    addRow({
      id: `material-${item.id}`, category: 'materials', date: item.date || '',
      ref: String(item.id || '').slice(-6), source: 'صرف مخزون',
      description: `صرف مواد: ${item.productName || ''} (${num(item.quantity)})`,
      actual: cost, committed: 0, paid: 0, status: known ? '' : 'تكلفة تاريخية غير مسجلة',
    });
  });

  subcontracts.forEach(subcontract => {
    const payments = Array.isArray(subcontract.payments) ? subcontract.payments.filter(payment => payment && typeof payment === 'object' && !payment.archived) : [];
    const certified = payments
      .filter(payment => ['approved', 'paid'].includes(payment.status))
      .reduce((sum, payment) => sum + num(payment.grossWorkValue || payment.amount), 0);
    const paidCash = payments
      .filter(payment => payment.status === 'paid')
      .reduce((sum, payment) => sum + num(payment.amount), 0);
    const total = money(num(subcontract.totalAmount));
    const isDraft = subcontract.status === 'draft';
    addRow({
      id: `subcontract-${subcontract.id}`, category: 'subcontracts', date: subcontract.date || '',
      ref: subcontract.number || '', source: 'عقد باطن',
      description: `${subcontract.subcontractorName || 'مقاول باطن'} · ${subcontract.scopeOfWork || ''}`.trim(),
      actual: isDraft ? 0 : money(certified),
      committed: money(Math.max(0, total - (isDraft ? 0 : certified))),
      paid: money(paidCash), status: subcontract.status || '',
    });
  });

  laborAllocations.forEach(allocation => {
    addRow({
      id: `labor-${allocation.id}`, category: 'labor', date: allocation.month ? `${allocation.month}-01` : '',
      ref: allocation.month || '', source: 'توزيع رواتب',
      description: `${allocation.employeeName || 'موظف'} · ${allocation.days ? `${allocation.days} يوم` : `${allocation.hours || 0} ساعة`}`,
      actual: money(num(allocation.amount) + num(allocation.employerGosiAmount)), committed: 0,
      paid: money(allocation.paidAmount ?? (allocation.paid ? allocation.amount : 0)),
      status: allocation.paid ? 'مدفوع' : 'غير مدفوع',
    });
  });

  expenses.forEach(expense => {
    addRow({
      id: `expense-${expense.id}`, category: 'expenses', date: expense.date || '',
      ref: expense.number || '', source: 'مصروف مباشر',
      description: expense.description || expense.paidTo || '',
      actual: money(expense.amount), committed: 0, paid: money(expense.amount),
      status: expense.categoryName || '',
    });
  });

  Object.values(categories).forEach(category => {
    category.variance = money(category.budget - category.actual - category.committed);
  });

  const actualCost = money(Object.values(categories).reduce((sum, c) => sum + c.actual, 0));
  const committedCost = money(Object.values(categories).reduce((sum, c) => sum + c.committed, 0));
  const cashPaid = money(Object.values(categories).reduce((sum, c) => sum + c.paid, 0));
  const budgetTotal = money(Object.values(categories).reduce((sum, c) => sum + c.budget, 0)
    || num(project.totalExpectedCost));

  const claimed = money(claims.filter(claim => claim.status !== 'cancelled')
    .reduce((sum, claim) => sum + num(claim.claimAmount), 0));
  const invoiceNumbersAll = new Set(invoices.map(invoice => invoice.number).filter(Boolean));
  const taxNotes = (input.taxNotes || []).map(unwrap).filter(note =>
    note.status === 'issued'
    && (note.projectId === project.id || invoiceNumbersAll.has(note.originalInvoiceNumber)));
  const taxNoteAdjustment = money(taxNotes.reduce((sum, note) =>
    sum + (note.kind === 'debit' ? 1 : -1) * num(note.grandTotal), 0));
  const invoiced = money(Math.max(0,
    invoices.reduce((sum, invoice) => sum + num(invoice.grandTotal ?? invoice.total), 0)
    + taxNoteAdjustment));
  const invoiceNumbers = new Set(invoices.map(invoice => invoice.number).filter(Boolean));
  const projectReceipts = receipts.filter(receipt => receipt.projectId === project.id
    || (receipt.invoiceId && invoiceNumbers.has(receipt.invoiceId))
    || (Array.isArray(receipt.allocations) && receipt.allocations.some(
      allocation => invoiceNumbers.has(allocation.invoiceNumber))));
  // Collected cash includes project-linked receipts not yet allocated
  // to an invoice (advances); receipt rows govern when present, the
  // stored invoice paidAmount is the legacy fallback (A-09/A-20).
  const receiptsCollected = money(projectReceipts.reduce((sum, receipt) => {
    if (Array.isArray(receipt.allocations) && receipt.allocations.length
      && receipt.projectId !== project.id) {
      return sum + receipt.allocations
        .filter(allocation => invoiceNumbers.has(allocation.invoiceNumber))
        .reduce((s, allocation) => s + num(allocation.amount), 0);
    }
    return sum + num(receipt.amount);
  }, 0));
  const collected = projectReceipts.length ? receiptsCollected
    : money(invoices.reduce((sum, invoice) => sum + num(invoice.paidAmount), 0));

  const hasRevenue = revenue.beforeTax > 0;
  const categoryBudgetTotal = money(Object.values(categories).reduce((sum, c) => sum + c.budget, 0));
  // Forecast at completion uses the larger of each category budget and its
  // actual + committed cost, so a new project with a budget does not show a
  // false 100% margin before spending starts. A legacy totalExpectedCost is
  // the fallback when category budgets were never split.
  const forecastCost = money(categoryBudgetTotal > 0
    ? Object.values(categories).reduce(
      (sum, c) => sum + Math.max(c.budget, c.actual + c.committed), 0)
    : Math.max(budgetTotal, actualCost + committedCost));
  const costEvidence = actualCost + committedCost > 0 || budgetTotal > 0
    || unknownMaterialCosts > 0;
  // Unknown historical material cost makes the margin PARTIAL, not
  // invisible (E45): it is computed from known costs, labelled via
  // marginPartial/complete=false and the warning below.
  const marginPartial = unknownMaterialCosts > 0;
  const marginReady = hasRevenue && costEvidence;
  const profit = marginReady && (actualCost > 0 || marginPartial)
    ? money(revenue.beforeTax - actualCost) : null;
  const forecastProfit = marginReady
    ? money(revenue.beforeTax - forecastCost) : null;

  // Profit to date (A-09): invoiced revenue before VAT minus actual
  // cost so far, beside the forecast-at-completion figures. The full
  // contract value is never compared with partial cost alone.
  const invoicedBeforeVat = money(Math.max(0,
    invoices.reduce((sum, invoice) => sum + num(
      invoice.subtotal ?? invoice.baseAmount
      ?? (num(invoice.grandTotal ?? invoice.total) - num(invoice.taxAmount))), 0)
    + taxNotes.reduce((sum, note) => sum
      + (note.kind === 'debit' ? 1 : -1) * num(note.subtotal), 0)));
  const profitToDate = invoicedBeforeVat > 0 || actualCost > 0
    ? money(invoicedBeforeVat - actualCost) : null;

  const warnings = [];
  if (doubleCountedMaterials) warnings.push(`${doubleCountedMaterials} صرف مواد مرتبط بفاتورة شراء للمشروع استُبعد من التكلفة لمنع الازدواج.`);
  if (categories.purchases.actual > 0 && categories.materials.actual > 0 && !doubleCountedMaterials) {
    warnings.push('توجد مشتريات مشروع وصرف مواد معًا؛ تأكد أن المادة المشتراة للمشروع لا تُصرف مخزونيًا له أيضًا حتى لا تُحسب مرتين.');
  }
  if (!hasRevenue) warnings.push('لا قيمة عقد مرتبطة، فلا يظهر الربح أو الهامش.');
  if (unknownMaterialCosts) warnings.push(`${unknownMaterialCosts} صرف مواد قديم بلا تكلفة تاريخية، فالتكلفة الفعلية والهامش جزئيان (هامش جزئي).`);
  if (!laborAllocations.length) warnings.push('لا توزيع عمالة من الرواتب بعد، فالهامش لا يشمل تكلفة الفريق.');
  if (!budgetTotal) warnings.push('لا ميزانية تكلفة محددة للمقارنة والانحراف.');

  rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  return {
    revenue,
    claimed,
    invoiced,
    collected,
    receivable: money(Math.max(0, invoiced - collected)),
    // Over-collection is customer credit, shown not hidden (A-05).
    creditBalance: money(Math.max(0, collected - invoiced)),
    unbilled: hasRevenue ? money(Math.max(0, revenue.total - invoiced)) : 0,
    categories,
    rows,
    actualCost,
    committedCost,
    forecastCost,
    budgetTotal,
    budgetVariance: money(budgetTotal - actualCost - committedCost),
    cashPaid,
    cashFlow: money(collected - cashPaid),
    profit,
    margin: profit == null ? null : Math.round(profit / revenue.beforeTax * 1000) / 10,
    forecastProfit,
    invoicedBeforeVat,
    profitToDate,
    marginToDate: profitToDate == null || invoicedBeforeVat <= 0 ? null
      : Math.round(profitToDate / invoicedBeforeVat * 1000) / 10,
    doubleCountedMaterials,
    forecastMargin: forecastProfit == null ? null : Math.round(forecastProfit / revenue.beforeTax * 1000) / 10,
    targetMargin: num(project.targetMargin) || null,
    claims, invoices, taxNotes, taxNoteAdjustment, receipts: projectReceipts, purchases, subcontracts, expenses, materials, laborAllocations,
    unknownMaterialCosts,
    marginPartial,
    warnings,
    complete: marginReady && !marginPartial,
  };
}
