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

const money = value => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.round((numeric + Number.EPSILON) * 100) / 100 : 0;
};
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

export function computeProjectFinance(input = {}) {
  const project = unwrap(input.project);
  const contract = unwrap(input.contract);
  const claims = (input.claims || []).map(unwrap).filter(record => belongsToProject(record, project));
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

  const beforeTax = num(project.contractValueBeforeTax)
    || num(contract.valueBeforeTax)
    || (num(contract.totalValue) ? num(contract.totalValue) / 1.15 : 0)
    || (num(project.contractTotalValue) ? num(project.contractTotalValue) / 1.15 : 0);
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
    const paidCash = money(Math.min(grand, Math.max(0, num(purchase.paidAmount))));
    const paidRatio = grand > 0 ? paidCash / grand : 0;
    const isDraft = purchase.status === 'draft';
    addRow({
      id: `purchase-${purchase.id}`, category: 'purchases', date: purchase.date || '',
      ref: purchase.number || '', source: 'فاتورة شراء',
      description: purchase.projectName ? `مشتريات مشروع · ${purchase.number || ''}` : `فاتورة شراء ${purchase.number || ''}`,
      actual: isDraft ? 0 : beforeVat,
      committed: isDraft ? beforeVat : money(beforeVat * (1 - paidRatio)),
      paid: paidCash, status: purchase.status || '',
    });
  });

  materials.forEach(item => {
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
    const payments = Array.isArray(subcontract.payments) ? subcontract.payments.filter(payment => !payment.archived) : [];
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
      actual: money(allocation.amount), committed: 0,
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
  const invoiced = money(invoices.reduce((sum, invoice) => sum + num(invoice.grandTotal ?? invoice.total), 0));
  const collected = money(invoices.reduce((sum, invoice) => sum + num(invoice.paidAmount), 0));
  const invoiceNumbers = new Set(invoices.map(invoice => invoice.number).filter(Boolean));
  const projectReceipts = receipts.filter(receipt => receipt.projectId === project.id
    || (receipt.invoiceId && invoiceNumbers.has(receipt.invoiceId)));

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
  const costEvidence = actualCost + committedCost > 0 || budgetTotal > 0;
  const marginReady = hasRevenue && costEvidence && unknownMaterialCosts === 0;
  const profit = marginReady && actualCost > 0
    ? money(revenue.beforeTax - actualCost) : null;
  const forecastProfit = marginReady
    ? money(revenue.beforeTax - forecastCost) : null;

  const warnings = [];
  if (!hasRevenue) warnings.push('لا قيمة عقد مرتبطة، فلا يظهر الربح أو الهامش.');
  if (unknownMaterialCosts) warnings.push(`${unknownMaterialCosts} صرف مواد قديم بلا تكلفة تاريخية، فالتكلفة الفعلية جزئية.`);
  if (!laborAllocations.length) warnings.push('لا توزيع عمالة من الرواتب بعد، فالهامش لا يشمل تكلفة الفريق.');
  if (!budgetTotal) warnings.push('لا ميزانية تكلفة محددة للمقارنة والانحراف.');

  rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  return {
    revenue,
    claimed,
    invoiced,
    collected,
    receivable: money(Math.max(0, invoiced - collected)),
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
    forecastMargin: forecastProfit == null ? null : Math.round(forecastProfit / revenue.beforeTax * 1000) / 10,
    targetMargin: num(project.targetMargin) || null,
    claims, invoices, receipts: projectReceipts, purchases, subcontracts, expenses, materials, laborAllocations,
    unknownMaterialCosts,
    warnings,
    complete: marginReady,
  };
}
