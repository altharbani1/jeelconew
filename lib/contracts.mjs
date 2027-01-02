// JEELCO Finance contracts: lifecycle, VAT amounts, payment milestones,
// unique numbering, linked financial claims and approved amendments.
// Pure helpers shared by ContractModule and node tests.

export const CONTRACT_TAX_RATE = 0.15;
export const CONTRACT_NUMBER_FLOOR = 451;

export const CONTRACT_STATUSES = ['draft', 'approved', 'active', 'ended', 'cancelled'];
export const CONTRACT_STATUS_LABELS = {
  draft: 'مسودة',
  approved: 'معتمد',
  active: 'ساري / قيد التنفيذ',
  ended: 'منتهي',
  cancelled: 'ملغي',
};

import { roundMoney } from './money.mjs';
export const contractMoney = roundMoney;

// Value policy approved by Mohammed: price before VAT, then 15%, then total.
export const contractAmountsFromBeforeTax = valueBeforeTax => {
  const beforeTax = roundMoney(Math.max(0, Number(valueBeforeTax) || 0));
  const taxAmount = roundMoney(beforeTax * CONTRACT_TAX_RATE);
  return { valueBeforeTax: beforeTax, taxAmount, totalValue: roundMoney(beforeTax + taxAmount) };
};

export const contractAmountsFromTotal = totalValue => {
  const total = roundMoney(Math.max(0, Number(totalValue) || 0));
  const beforeTax = roundMoney(total / (1 + CONTRACT_TAX_RATE));
  return { valueBeforeTax: beforeTax, taxAmount: roundMoney(total - beforeTax), totalValue: total };
};

// Legacy contracts predate statuses and the VAT split. They were saved as
// printable signed contracts, so they read as approved, and their stored
// total (already VAT-inclusive) is split backwards without changing it.
export const normalizeContractData = (data = {}) => {
  const status = CONTRACT_STATUSES.includes(data.status) ? data.status : 'approved';
  const amounts = Number(data.valueBeforeTax) > 0
    ? contractAmountsFromBeforeTax(data.valueBeforeTax)
    : contractAmountsFromTotal(data.totalValue);
  const paymentTerms = (Array.isArray(data.paymentTerms) ? data.paymentTerms : []).map(term => ({
    name: String(term?.name || ''),
    percentage: Number(term?.percentage) || 0,
    status: ['upcoming', 'due', 'claimed', 'paid'].includes(term?.status) ? term.status : 'upcoming',
  }));
  return {
    ...data,
    status,
    ...amounts,
    paymentTerms,
    amendments: Array.isArray(data.amendments) ? data.amendments : [],
    expectedDeliveryDate: data.expectedDeliveryDate || expectedDeliveryDate(data.date, data.durationMonths),
  };
};

export const expectedDeliveryDate = (date, durationMonths) => {
  if (!date) return '';
  const start = new Date(`${date}T00:00:00`);
  if (Number.isNaN(start.getTime())) return '';
  start.setMonth(start.getMonth() + (Number(durationMonths) || 0));
  return start.toISOString().split('T')[0];
};

export const paymentTermsPercentageTotal = terms =>
  roundMoney((terms || []).reduce((sum, term) => sum + (Number(term?.percentage) || 0), 0));

export const validatePaymentTerms = terms => {
  const list = Array.isArray(terms) ? terms : [];
  if (!list.length) return 'أضف دفعة واحدة على الأقل في جدول الدفعات';
  if (list.some(term => !String(term?.name || '').trim())) return 'كل دفعة تحتاج اسمًا';
  if (list.some(term => !(Number(term?.percentage) > 0))) return 'نسبة كل دفعة يجب أن تكون أكبر من صفر';
  const total = paymentTermsPercentageTotal(list);
  // 33.33 x 3 = 99.99 is within one halala-percent and must pass (E42);
  // compare with an epsilon so binary float dust cannot reject it. The
  // last term absorbs the remainder in paymentTermAmounts.
  if (Math.abs(total - 100) > 0.01 + 1e-9) return `مجموع نسب الدفعات ${total}% ويجب أن يساوي 100%`;
  return '';
};

export const paymentTermAmounts = (terms, totalValue) => {
  const total = roundMoney(totalValue);
  let allocated = 0;
  return (terms || []).map((term, index, list) => {
    const amount = index === list.length - 1
      ? roundMoney(total - allocated)
      : roundMoney(total * (Number(term?.percentage) || 0) / 100);
    allocated = roundMoney(allocated + amount);
    return { ...term, amount };
  });
};

// Numbers are reserved at first save from the highest existing FA number,
// never from a count, so deleting a contract cannot reuse its number.
export const nextContractNumber = contracts => {
  const highest = (contracts || []).reduce((max, record) => {
    const number = String(record?.data?.number || record?.number || '');
    const match = number.match(/^FA-(\d+)$/);
    return match ? Math.max(max, Number(match[1])) : max;
  }, CONTRACT_NUMBER_FLOOR - 1);
  return `FA-${highest + 1}`;
};

export const contractNumberTaken = (contracts, number, exceptId) => (contracts || []).some(record => {
  const recordNumber = String(record?.data?.number || record?.number || '');
  const recordId = record?.id || record?.data?.id;
  return recordNumber === number && recordId !== exceptId;
});

// Financial claims link explicitly by contract id (preferred) or number.
// Legacy rows may wrap the payload in `data`, carry the contract nested
// under `data.data`, or store numbers with stray spaces/case (FA-453 vs
// " fa-453 "). Normalize both sides before comparing; never infer a link
// from customer name or amount — unlinked legacy claims stay unlinked
// until a human links them. The one safe fallback is an explicit chain:
// claim.projectId -> project.contractId/contractNumber -> this contract.
export const normalizeLinkKey = value =>
  String(value ?? '').trim().replace(/\s+/g, '').toUpperCase();

const unwrapRecord = record => {
  if (!record || typeof record !== 'object') return {};
  const inner = record.data && typeof record.data === 'object' ? record.data : null;
  if (!inner) return record;
  const nested = inner.data && typeof inner.data === 'object' ? inner.data : null;
  return { ...record, ...inner, ...(nested || {}) };
};

export const contractLinkKeys = contract => {
  const c = unwrapRecord(contract);
  return {
    ids: new Set([contract?.id, c.id, contract?.record_id, c.record_id]
      .map(normalizeLinkKey).filter(Boolean)),
    numbers: new Set([contract?.number, c.number, contract?.data?.number]
      .map(normalizeLinkKey).filter(Boolean)),
  };
};

const claimLinksToContract = (claim, keys, projects) => {
  const c = unwrapRecord(claim);
  if (keys.ids.has(normalizeLinkKey(c.contractId))) return true;
  if (keys.numbers.has(normalizeLinkKey(c.contractNumber))) return true;
  // A claim saved with the contract number in the id slot (or vice versa)
  // is still an explicit reference, not a guess.
  if (keys.numbers.has(normalizeLinkKey(c.contractId))) return true;
  if (keys.ids.has(normalizeLinkKey(c.contractNumber))) return true;
  const projectId = normalizeLinkKey(c.projectId);
  if (projectId && Array.isArray(projects)) {
    const project = projects.map(unwrapRecord).find(row =>
      normalizeLinkKey(row.id) === projectId
      || normalizeLinkKey(row.record_id) === projectId);
    if (project) {
      if (keys.ids.has(normalizeLinkKey(project.contractId))) return true;
      if (keys.numbers.has(normalizeLinkKey(project.contractNumber))) return true;
      if (keys.numbers.has(normalizeLinkKey(project.contractId))) return true;
    }
  }
  return false;
};

export const linkedContractClaims = (claims, contract, projects = []) => {
  const keys = contractLinkKeys(contract);
  if (!keys.ids.size && !keys.numbers.size) return [];
  return (claims || [])
    .map(claim => unwrapRecord(claim))
    .filter(claim => claim && claim.status !== 'cancelled'
      && claimLinksToContract(claim, keys, projects));
};

// Resolve the contract a commission/claim refers to by id first, then by
// normalized number. Returns undefined when nothing explicit matches.
export const findLinkedContract = (contracts, reference = {}) => {
  const ref = unwrapRecord(reference);
  const wantedId = normalizeLinkKey(ref.contractId);
  const wantedNumber = normalizeLinkKey(ref.contractNumber);
  if (!wantedId && !wantedNumber) return undefined;
  return (contracts || []).find(record => {
    const keys = contractLinkKeys(record);
    return (wantedId && (keys.ids.has(wantedId) || keys.numbers.has(wantedId)))
      || (wantedNumber && (keys.numbers.has(wantedNumber) || keys.ids.has(wantedNumber)));
  });
};

export const contractClaimTotals = (claims, contract, projects = []) => {
  const linked = linkedContractClaims(claims, contract, projects);
  const claimedAmount = roundMoney(linked.reduce((sum, claim) => sum + (Number(claim.claimAmount) || 0), 0));
  const paidAmount = roundMoney(linked
    .filter(claim => claim.status === 'paid')
    .reduce((sum, claim) => sum + (Number(claim.claimAmount) || 0), 0));
  const totalValue = roundMoney(contract?.totalValue);
  return {
    claims: linked,
    claimedAmount,
    paidAmount,
    remainingAmount: roundMoney(Math.max(0, totalValue - claimedAmount)),
    unclaimedPercentage: totalValue > 0 ? Math.max(0, Math.min(100, (totalValue - claimedAmount) / totalValue * 100)) : 0,
    claimedPercentage: totalValue > 0 ? Math.max(0, Math.min(100, claimedAmount / totalValue * 100)) : 0,
  };
};

export const hasOpenAmendment = contract =>
  (contract?.amendments || []).some(amendment => amendment.status === 'draft');

// Only drafts edit freely. Approved/active contracts change through an
// amendment draft; ended/cancelled contracts are read-only.
export const canEditContract = contract =>
  contract?.status === 'draft' || hasOpenAmendment(contract);

export const contractTransitions = contract => {
  switch (contract?.status) {
    case 'draft': return ['approved', 'cancelled'];
    case 'approved': return ['active', 'cancelled'];
    case 'active': return ['ended', 'cancelled'];
    default: return [];
  }
};

const AMENDMENT_SNAPSHOT_FIELDS = [
  'secondPartyName', 'secondPartyRepresentative', 'secondPartyNationalId', 'location',
  'valueBeforeTax', 'taxAmount', 'totalValue', 'elevatorCount', 'durationMonths',
  'expectedDeliveryDate', 'paymentTerms', 'firstPartyObligations',
  'secondPartyObligations', 'handoverAndWarranty', 'worksDuration', 'accessControl',
  'internalDoorsCount', 'externalDoorsCount',
];

export const createAmendment = (contract, reason, date, id) => {
  const approvedCount = (contract?.amendments || []).filter(a => a.status === 'approved').length;
  const snapshot = {};
  for (const field of AMENDMENT_SNAPSHOT_FIELDS) snapshot[field] = contract?.[field];
  return {
    id,
    number: `${contract?.number || 'FA'}/م${approvedCount + 1}`,
    date,
    reason: String(reason || '').trim(),
    status: 'draft',
    previousTotalValue: roundMoney(contract?.totalValue),
    snapshot,
  };
};

export const amendmentChangeSummary = (before, after) => {
  const labels = {
    secondPartyName: 'الطرف الثاني', location: 'الموقع', totalValue: 'قيمة العقد',
    elevatorCount: 'عدد المصاعد', durationMonths: 'مدة التنفيذ',
    expectedDeliveryDate: 'التسليم المتوقع', paymentTerms: 'جدول الدفعات',
    firstPartyObligations: 'التزامات الطرف الأول',
    secondPartyObligations: 'التزامات الطرف الثاني',
    handoverAndWarranty: 'التسليم والضمان', worksDuration: 'مدة الأعمال',
  };
  return AMENDMENT_SNAPSHOT_FIELDS
    .filter(field => JSON.stringify(before?.[field] ?? null) !== JSON.stringify(after?.[field] ?? null))
    .map(field => labels[field] || field);
};
