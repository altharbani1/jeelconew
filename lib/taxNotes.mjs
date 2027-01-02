import { calculateInvoiceAmounts, calculateInvoiceLine } from './invoiceCalculations.mjs';

export const TAX_NOTES_COLLECTION = 'jilco_tax_notes';

const roundMoney = value => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || !numeric) return 0;
  const sign = numeric < 0 ? -1 : 1;
  const abs = Math.abs(numeric);
  const shifted = abs < 1e15 && !String(abs).includes('e')
    ? Number(`${Math.round(`${abs}e2`)}e-2`)
    : Math.round(abs * 100) / 100;
  return sign * shifted;
};

export const isIssuedTaxNote = note => note?.status === 'issued';
export const taxNoteSign = note => note?.kind === 'debit' ? 1 : -1;

export const calculateTaxNoteAmounts = (items, discountAmount = 0, isTaxInclusive = false) => {
  const normalized = (items || []).map(item => ({
    ...item,
    total: calculateInvoiceLine(item, isTaxInclusive).net,
  }));
  const amounts = calculateInvoiceAmounts(normalized, discountAmount, isTaxInclusive);
  return {
    subtotal: amounts.baseAmount,
    discount: amounts.discount,
    taxableAmount: amounts.taxableAmount,
    taxAmount: amounts.taxAmount,
    grandTotal: amounts.grandTotal,
  };
};

export const invoiceOriginalAmounts = invoice => {
  const calculated = calculateInvoiceAmounts(
    (invoice?.items || []).map(item => ({
      ...item,
      total: calculateInvoiceLine(item, invoice?.isTaxInclusive).net,
    })),
    invoice?.discountAmount,
    invoice?.isTaxInclusive,
  );
  const storedTotal = Number(invoice?.grandTotal);
  if (!(invoice?.items || []).length && Number.isFinite(storedTotal) && storedTotal > 0) {
    const taxAmount = roundMoney(invoice?.taxAmount ?? (storedTotal - storedTotal / 1.15));
    return {
      subtotal: roundMoney(storedTotal - taxAmount),
      taxAmount,
      grandTotal: roundMoney(storedTotal),
    };
  }
  return {
    subtotal: calculated.baseAmount,
    taxAmount: calculated.taxAmount,
    grandTotal: calculated.grandTotal,
  };
};

export const issuedNotesForInvoice = (notes, invoiceNumber) => (notes || [])
  .filter(note => isIssuedTaxNote(note) && note.originalInvoiceNumber === invoiceNumber)
  .sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))
    || String(a.number || '').localeCompare(String(b.number || '')));

export const adjustedInvoiceAmounts = (invoice, notes = []) => {
  const original = invoiceOriginalAmounts(invoice);
  const linked = issuedNotesForInvoice(notes, invoice?.number);
  const signed = field => roundMoney(linked.reduce(
    (sum, note) => sum + taxNoteSign(note) * (Number(note[field]) || 0), 0,
  ));
  const creditTotal = roundMoney(linked
    .filter(note => note.kind === 'credit')
    .reduce((sum, note) => sum + (Number(note.grandTotal) || 0), 0));
  const debitTotal = roundMoney(linked
    .filter(note => note.kind === 'debit')
    .reduce((sum, note) => sum + (Number(note.grandTotal) || 0), 0));
  const subtotal = roundMoney(original.subtotal + signed('subtotal'));
  const taxAmount = roundMoney(original.taxAmount + signed('taxAmount'));
  const grandTotal = roundMoney(original.grandTotal + signed('grandTotal'));
  // paidAmount already includes openingPaidAmount (database
  // convention); adding it again double-counted opening payments (A-01).
  const paidAmount = roundMoney(Math.max(0, Number(invoice?.paidAmount) || 0));
  const remaining = roundMoney(grandTotal - paidAmount);
  return {
    original,
    notes: linked,
    creditTotal,
    debitTotal,
    subtotal,
    taxAmount,
    grandTotal,
    paidAmount,
    remaining,
    amountDue: Math.max(0, remaining),
    customerCredit: Math.max(0, -remaining),
  };
};

export const derivedInvoiceStatus = (invoice, notes = [], today = new Date().toISOString().slice(0, 10)) => {
  if (invoice?.status === 'cancelled') return 'cancelled';
  const adjusted = adjustedInvoiceAmounts(invoice, notes);
  if (adjusted.remaining <= 0.005) return 'paid';
  if (invoice?.dueDate && invoice.dueDate < today) return 'overdue';
  if (adjusted.paidAmount > 0.005 || adjusted.creditTotal > 0.005) return 'partial';
  return 'pending';
};

export const nextTaxNoteNumber = (notes, kind, year) => {
  const prefix = kind === 'debit' ? 'DN' : 'CN';
  const pattern = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  const sequence = (notes || []).reduce((max, note) => {
    if (!isIssuedTaxNote(note) || note.kind !== kind) return max;
    const match = String(note.number || '').match(pattern);
    return match ? Math.max(max, Number(match[1]) || 0) : max;
  }, 0) + 1;
  return `${prefix}-${year}-${String(sequence).padStart(3, '0')}`;
};

export const validateTaxNoteAgainstInvoice = ({ note, invoice, notes = [] }) => {
  if (!invoice) return 'اختر الفاتورة الأصلية.';
  if (invoice.status === 'cancelled') return 'لا يمكن إصدار إشعار على فاتورة ملغاة.';
  if (!String(note?.reason || '').trim()) return 'سبب الإشعار إلزامي.';
  if (!note?.date) return 'تاريخ الإشعار إلزامي.';
  if (invoice.date && note.date < invoice.date) return 'لا يمكن أن يسبق تاريخ الإشعار تاريخ الفاتورة الأصلية.';
  const entered = (note.items || []).filter(item => String(item.description || '').trim()
    || Number(item.unitPrice) > 0 || Number(item.discount) > 0);
  if (!entered.length) return 'أضف بندًا واحدًا على الأقل.';
  if (entered.some(item => !String(item.description || '').trim())) return 'اكتب وصف كل بند.';
  if (entered.some(item => !(Number(item.quantity) > 0) || !(Number(item.unitPrice) >= 0))) {
    return 'تحقق من الكميات والأسعار.';
  }
  const amounts = calculateTaxNoteAmounts(entered, note.discountAmount, note.isTaxInclusive);
  if (amounts.grandTotal <= 0.005) return 'يجب أن يكون إجمالي الإشعار أكبر من صفر.';
  if (note.kind === 'credit') {
    const otherNotes = (notes || []).filter(existing => existing.id !== note.id);
    const adjusted = adjustedInvoiceAmounts(invoice, otherNotes);
    if (amounts.grandTotal > adjusted.grandTotal + 0.01) {
      return `يتجاوز الإشعار الدائن إجمالي الفاتورة المعدّل (${adjusted.grandTotal.toFixed(2)} ر.س).`;
    }
    if (amounts.subtotal > adjusted.subtotal + 0.01 || amounts.taxAmount > adjusted.taxAmount + 0.01) {
      return 'يتجاوز الإشعار الدائن الخاضع للضريبة أو ضريبة الفاتورة المعدّلة.';
    }
  }
  return '';
};

export const taxNotesPeriodEffect = (notes, inRange) => {
  const issued = (notes || []).filter(note => isIssuedTaxNote(note) && inRange(note.date));
  const signed = field => roundMoney(issued.reduce(
    (sum, note) => sum + taxNoteSign(note) * (Number(note[field]) || 0), 0,
  ));
  return {
    notes: issued,
    subtotal: signed('subtotal'),
    taxAmount: signed('taxAmount'),
    grandTotal: signed('grandTotal'),
  };
};
