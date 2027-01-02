// JEELCO Finance quotations: lifecycle, validity, VAT amounts with line
// discounts, versioning and one-time conversion links. Pure helpers shared
// by QuoteModule/Sidebar/QuotePreview and node tests.

export const QUOTE_TAX_RATE = 15;
export const QUOTE_STATUSES = ['draft', 'sent', 'accepted', 'rejected'];
export const QUOTE_STATUS_LABELS = {
  draft: 'مسودة', sent: 'مرسل', accepted: 'مقبول', rejected: 'مرفوض',
  expired: 'منتهي الصلاحية', converted: 'محوَّل',
};

import { roundMoney } from './money.mjs';
export const quoteMoney = roundMoney;

export const parseValidityDays = validity => {
  if (Number.isFinite(Number(validity)) && Number(validity) > 0) return Math.round(Number(validity));
  const match = String(validity || '').match(/(\d+)/);
  return match ? Math.max(1, Number(match[1])) : 15;
};

export const quoteExpiryDate = (date, validityDays) => {
  if (!date) return '';
  const start = new Date(`${date}T00:00:00`);
  if (Number.isNaN(start.getTime())) return '';
  start.setDate(start.getDate() + Math.max(1, Number(validityDays) || 15));
  const y = start.getFullYear();
  const m = String(start.getMonth() + 1).padStart(2, '0');
  const d = String(start.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const normalizeQuoteDetails = (details = {}) => {
  const validityDays = Math.max(1, Math.round(Number(details.validityDays) || parseValidityDays(details.validity)));
  return {
    ...details,
    status: QUOTE_STATUSES.includes(details.status) ? details.status : 'draft',
    validityDays,
    validity: `${validityDays} يوماً`,
    expiryDate: details.expiryDate || quoteExpiryDate(details.date, validityDays),
    taxRate: QUOTE_TAX_RATE,
    version: Math.max(1, Math.round(Number(details.version) || 1)),
    history: Array.isArray(details.history) ? details.history : [],
  };
};

// Expired and converted are derived, never stored (package C):
// - a draft/sent/accepted quote past its expiry date reads expired
//   (an old draft no longer hides as a live «مسودة»); rejected stays
//   rejected, and an expired draft can still be edited to renew its
//   date or copied into a new version.
// - a quote converted to a contract (or invoice) reads «محوَّل» even
//   after its expiry date passes; conversion links win over expiry.
export const isQuoteConverted = (details = {}, conversion = null) => Boolean(
  conversion?.contractNumber || conversion?.invoiceNumber
  || details?.convertedContractNumber || details?.convertedInvoiceNumber);
export const effectiveQuoteStatus = (details = {}, today = new Date().toISOString().slice(0, 10), conversion = null) => {
  const normalized = normalizeQuoteDetails(details);
  if (isQuoteConverted(normalized, conversion)) return 'converted';
  if (['draft', 'sent', 'accepted'].includes(normalized.status)
    && normalized.expiryDate && normalized.expiryDate < today) return 'expired';
  return normalized.status;
};
// Display status when the caller can see linked invoices/contracts:
// catches conversions whose link never got saved back onto the quote.
export const displayQuoteStatus = (details, invoices, contracts, quoteId, today) =>
  effectiveQuoteStatus(details, today, quoteConversionState(details, invoices, contracts, quoteId));

export const isQuoteLocked = details => normalizeQuoteDetails(details).status !== 'draft';

export const quoteLineAmounts = item => {
  const quantity = Math.max(0, Number(item?.quantity) || 0);
  const unitPrice = roundMoney(Math.max(0, Number(item?.unitPrice) || 0));
  const gross = roundMoney(quantity * unitPrice);
  const discount = roundMoney(Math.min(gross, Math.max(0, Number(item?.discount) || 0)));
  return { quantity, unitPrice, gross, discount, net: roundMoney(gross - discount) };
};

// Price policy: before discount, then discount, then before VAT, then
// 15% VAT, then the VAT-inclusive total.
export const quoteAmounts = (items = []) => {
  const lines = (Array.isArray(items) ? items : []).map(quoteLineAmounts);
  const grossSubtotal = roundMoney(lines.reduce((sum, line) => sum + line.gross, 0));
  const discountTotal = roundMoney(lines.reduce((sum, line) => sum + line.discount, 0));
  const subtotal = roundMoney(grossSubtotal - discountTotal);
  const taxAmount = roundMoney(subtotal * QUOTE_TAX_RATE / 100);
  return { grossSubtotal, discountTotal, subtotal, taxAmount, grandTotal: roundMoney(subtotal + taxAmount) };
};

export const normalizeQuoteItems = (items = []) => (Array.isArray(items) ? items : []).map(item => {
  const amounts = quoteLineAmounts(item);
  return { ...item, quantity: amounts.quantity, unitPrice: amounts.unitPrice, discount: amounts.discount, total: amounts.net };
});

export const nextQuoteNumber = (quotes = [], year = new Date().getFullYear()) => {
  const pattern = new RegExp(`^Q-${year}-(\\d+)(?:-V\\d+)?$`);
  const highest = (quotes || []).reduce((max, quote) => {
    const match = String(quote?.details?.number || quote?.number || '').match(pattern);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `Q-${year}-${String(highest + 1).padStart(3, '0')}`;
};

export const quoteVersionNumber = (number, version) => {
  const base = String(number || '').replace(/-V\d+$/, '');
  return version > 1 ? `${base}-V${version}` : base;
};

export const canConvertQuote = (details = {}, today) => {
  const normalized = normalizeQuoteDetails(details);
  if (normalized.status !== 'accepted') return { ok: false, reason: 'التحويل للعرض المقبول فقط' };
  if (effectiveQuoteStatus(normalized, today) === 'expired') return { ok: false, reason: 'انتهت صلاحية العرض؛ أنشئ إصدارًا جديدًا' };
  return { ok: true, reason: '' };
};

export const quoteConversionState = (details = {}, invoices = [], contracts = [], quoteId = '') => {
  const invoice = (invoices || []).find(row => row?.quoteId === quoteId
    || (details.convertedInvoiceNumber && row?.number === details.convertedInvoiceNumber));
  const contractRow = (contracts || []).find(row => {
    const data = row?.data || row;
    return data?.quoteId === quoteId
      || (details.convertedContractNumber && data?.number === details.convertedContractNumber);
  });
  return {
    invoiceNumber: invoice?.number || details.convertedInvoiceNumber || '',
    contractNumber: (contractRow?.data || contractRow)?.number || details.convertedContractNumber || '',
  };
};

export const appendQuoteHistory = (details, action, at = new Date().toISOString()) => [
  ...(Array.isArray(details?.history) ? details.history : []),
  { action, at },
];
