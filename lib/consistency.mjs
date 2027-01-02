// JEELCO Finance consistency derivations (package C, 2027-01-02):
// one shared definition for receivables breakdown, project-contract
// linking, purchase overpayment, warranty duplicates and customer
// data-quality flags. Pure helpers: nothing here writes or deletes.

import { roundMoney } from './money.mjs';

const num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const unwrap = record => (record && typeof record === 'object'
  && record.data && typeof record.data === 'object' && !Array.isArray(record.data)
  ? { ...record.data, id: record.data.id || record.id } : record || {});
export const normalizeArabicDigits = value => String(value ?? '')
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0));
export const normalizeNameKey = value => normalizeArabicDigits(value)
  .normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

// --- Receivables breakdown ---------------------------------------------
// computeReceivables rows already carry `kind`; this splits the gross
// total into its sources so every screen shows the same equation:
// invoice receivables + claims (+ orphan debit notes) = gross,
// gross - customer credit = net. Claims are NOT part of the customer
// statement balance (invoices/receipts/tax notes only), which is why
// the two headline figures differed with no explanation.
export function receivablesBreakdown(rows = []) {
  const sumKind = kind => roundMoney((rows || [])
    .filter(r => r.kind === kind && r.amount > 0)
    .reduce((s, r) => s + num(r.amount), 0));
  const countKind = kind => (rows || []).filter(r => r.kind === kind && r.amount > 0).length;
  const invoiceTotal = sumKind('invoice');
  const claimTotal = sumKind('claim');
  const debitNoteTotal = sumKind('debit_note');
  const grossTotal = roundMoney(invoiceTotal + claimTotal + debitNoteTotal);
  const creditBalance = roundMoney(-(rows || [])
    .filter(r => r.amount < 0).reduce((s, r) => s + num(r.amount), 0));
  return {
    invoiceTotal, claimTotal, debitNoteTotal, grossTotal, creditBalance,
    netTotal: roundMoney(grossTotal - creditBalance),
    invoiceCount: countKind('invoice'), claimCount: countKind('claim'),
    debitNoteCount: countKind('debit_note'),
  };
}

// --- Project <-> contract linking --------------------------------------
// Legacy/imported projects may carry only contractNumber (no
// contractId); resolving by id alone made their contract value read 0
// even though the contract exists. A unique number match links; an
// ambiguous number never guesses.
export function resolveProjectContract(project, contracts = []) {
  const proj = unwrap(project);
  const rows = (contracts || []).map(unwrap).filter(c => c && (c.id || c.number));
  if (proj.contractId) {
    const byId = rows.find(c => c.id === proj.contractId);
    if (byId) return { contract: byId, linkedBy: 'id', ambiguous: false, missing: false };
    // Stale id: fall through to the number before declaring it missing.
  }
  const number = String(proj.contractNumber || '').trim();
  if (number) {
    const matches = rows.filter(c => String(c.number || '').trim() === number);
    if (matches.length === 1) {
      return { contract: matches[0], linkedBy: 'number', ambiguous: false, missing: false };
    }
    if (matches.length > 1) {
      return { contract: null, linkedBy: null, ambiguous: true, missing: false };
    }
    return { contract: null, linkedBy: null, ambiguous: false, missing: true };
  }
  return {
    contract: null, linkedBy: null, ambiguous: false,
    missing: Boolean(proj.contractId),
    unlinked: !proj.contractId,
  };
}

export const projectContractWarning = (project, contracts = []) => {
  const proj = unwrap(project);
  if (['completed', 'cancelled'].includes(proj.status)) return '';
  const link = resolveProjectContract(proj, contracts);
  if (link.ambiguous) return 'رقم العقد مكرر؛ اربط المشروع بالعقد الصحيح';
  if (link.missing) return 'العقد المرتبط غير موجود في السجل';
  if (link.unlinked) return 'لا عقد مرتبط بالمشروع';
  return '';
};

// --- Purchase overpayment ----------------------------------------------
// Paid comes from actual supplier payments when supplied (same rule as
// purchasePaidAmount); the excess over the invoice total is a credit
// balance owed back by the supplier, never clamped to a silent zero.
export function purchaseBalance(invoice, payments) {
  const record = unwrap(invoice);
  const grandTotal = roundMoney(Math.max(0, num(record.grandTotal)));
  const paid = Array.isArray(payments)
    ? roundMoney(payments.map(unwrap)
      .filter(p => p.invoiceId === record.id)
      .reduce((s, p) => s + Math.max(0, num(p.amount)), 0))
    : roundMoney(Math.max(0, num(record.paidAmount)));
  const due = roundMoney(Math.max(0, grandTotal - paid));
  const overpaid = roundMoney(Math.max(0, paid - grandTotal));
  return { grandTotal, paid, due, overpaid, isOverpaid: overpaid > 0.005 };
}

export function validateSupplierPayment({ amount, invoice, payments = [], exceptPaymentId = '' } = {}) {
  const value = roundMoney(amount);
  if (!(value > 0)) return { ok: false, reason: 'مبلغ الدفعة يجب أن يكون أكبر من صفر', due: 0, overBy: 0 };
  if (!invoice) return { ok: true, reason: '', due: null, overBy: 0 };
  const others = (payments || []).filter(p => unwrap(p).id !== exceptPaymentId);
  const { due } = purchaseBalance(invoice, others);
  if (value > due + 0.005) {
    return {
      ok: false, due, overBy: roundMoney(value - due),
      reason: `الدفعة تتجاوز متبقي الفاتورة (${due.toFixed(2)} ر.س) بمقدار ${roundMoney(value - due).toFixed(2)} ر.س. لا يمكن تجاوز المتبقي؛ سجّل الفائض دفعة مقدمة للمورد دون ربط بفاتورة.`,
    };
  }
  return { ok: true, reason: '', due, overBy: 0 };
}

// --- Warranty duplicates -------------------------------------------------
// A certificate may now carry contractId/contractNumber. The duplicate
// key is the contract when present; legacy certificates without a
// contract link fall back to customer + project + machine identity
// (suspected duplicate, warning only — never auto-merged or deleted).
export function warrantyDuplicateKey(warranty) {
  const w = unwrap(warranty);
  const contractId = String(w.contractId || '').trim();
  if (contractId) return `contract:${contractId}`;
  const contractNumber = normalizeNameKey(w.contractNumber);
  if (contractNumber) return `contract-number:${contractNumber}`;
  const machine = normalizeNameKey(w.machineNumber);
  const customer = normalizeNameKey(w.customerName);
  const project = normalizeNameKey(w.projectName);
  if (customer && (machine || project)) return `legacy:${customer}|${project}|${machine}`;
  return '';
}

export function warrantyDuplicateGroups(warranties = []) {
  const groups = new Map();
  (warranties || []).map(unwrap).forEach(w => {
    const key = warrantyDuplicateKey(w);
    if (!key) return;
    groups.set(key, [...(groups.get(key) || []), w]);
  });
  return [...groups.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([key, rows]) => ({
      key,
      byContract: key.startsWith('contract'),
      certificates: rows,
      certificateNumbers: rows.map(r => r.certificateNumber || r.id || ''),
    }));
}

// Conflict for a candidate being created, or moved onto a contract that
// already has a certificate. Editing an existing duplicate without
// changing its contract stays allowed (no breaking current records).
export function findWarrantyContractConflict(candidate, warranties = []) {
  const w = unwrap(candidate);
  const contractId = String(w.contractId || '').trim();
  const contractNumber = normalizeNameKey(w.contractNumber);
  if (!contractId && !contractNumber) return null;
  const existing = (warranties || []).map(unwrap).find(other =>
    other.id !== w.id && (
      (contractId && String(other.contractId || '').trim() === contractId)
      || (contractNumber && normalizeNameKey(other.contractNumber) === contractNumber)));
  return existing || null;
}

// --- Customer data quality (detection only, no edits) -------------------
const COMPANY_WORDS = /(شركة|مؤسسة|مقاولات|للمصاعد|للتجارة|للصناعة|مجموعة|company|co\.|ltd|est\.|group)/i;
const TEST_WORDS = /^(test|testing|demo|sample|تجربة|تجريبي|اختبار|مثال|xxx+|abc|asdf|qwerty|لا يوجد|بدون|غير معروف)$/i;

export const phoneKeyOf = value => normalizeArabicDigits(value)
  .replace(/[^0-9]/g, '').replace(/^(?:00966|966)(?=5)/, '0');
export const isValidSaudiMobile = value => /^05\d{8}$/.test(phoneKeyOf(value));

export function customerDataQuality(customers = []) {
  const rows = (customers || []).map(unwrap).filter(c => c && c.id);
  const nameCounts = new Map();
  const phoneCounts = new Map();
  rows.forEach(c => {
    const name = normalizeNameKey(c.fullName);
    if (name) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    const phone = phoneKeyOf(c.phone);
    if (phone) phoneCounts.set(phone, (phoneCounts.get(phone) || 0) + 1);
  });
  const flags = {
    shortOrTestName: [], duplicateName: [], companyAsIndividual: [],
    missingPhone: [], invalidPhone: [], duplicatePhone: [],
  };
  rows.forEach(c => {
    const name = String(c.fullName || '').trim();
    const nameKey = normalizeNameKey(name);
    const letters = name.replace(/[^A-Za-z\u0600-\u06FF]/g, '');
    if (!name || letters.length <= 2 || TEST_WORDS.test(name)
      || /^(.)\1+$/.test(letters)) flags.shortOrTestName.push(c.id);
    if (nameKey && nameCounts.get(nameKey) > 1) flags.duplicateName.push(c.id);
    const vat = normalizeArabicDigits(c.vatNumber).replace(/[^0-9]/g, '');
    if ((c.type || 'individual') === 'individual'
      && (String(c.companyName || '').trim() || COMPANY_WORDS.test(name)
        || (vat.length === 15 && vat.startsWith('3')))) {
      flags.companyAsIndividual.push(c.id);
    }
    const phone = phoneKeyOf(c.phone);
    if (!phone) flags.missingPhone.push(c.id);
    else if (!isValidSaudiMobile(c.phone)) flags.invalidPhone.push(c.id);
    if (phone && phoneCounts.get(phone) > 1) flags.duplicatePhone.push(c.id);
  });
  const flaggedIds = new Set(Object.values(flags).flat());
  return {
    total: rows.length,
    flaggedCount: flaggedIds.size,
    counts: Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, v.length])),
    flags,
  };
}
