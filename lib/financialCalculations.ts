import { InvoiceData } from '../types';

export const getSalesInvoiceTotal = (invoice: Partial<InvoiceData>): number => {
  if (Number.isFinite(Number(invoice.grandTotal)) && Number(invoice.grandTotal) > 0) return Number(invoice.grandTotal);
  const subtotal = (invoice.items || []).reduce((sum, item) => sum + (Number(item.total) || 0), 0);
  const afterDiscount = Math.max(0, subtotal - (Number(invoice.discountAmount) || 0));
  // Only explicit true means VAT-inclusive; missing flag = exclusive (E06).
  return invoice.isTaxInclusive === true ? afterDiscount : afterDiscount * 1.15;
};

export const getInvoicePaymentStatus = (paid: number, total: number): InvoiceData['status'] => {
  const paidHalalas = Math.round(paid * 100);
  const totalHalalas = Math.round(total * 100);
  if (paidHalalas >= totalHalalas) return 'paid';
  return paidHalalas > 0 ? 'partial' : 'pending';
};
