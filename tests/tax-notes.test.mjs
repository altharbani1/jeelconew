import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  adjustedInvoiceAmounts, calculateTaxNoteAmounts, derivedInvoiceStatus,
  nextTaxNoteNumber, taxNotesPeriodEffect, validateTaxNoteAgainstInvoice,
} from '../lib/taxNotes.mjs';
import { zatcaQrText } from '../lib/invoiceCalculations.mjs';

const invoice = {
  number: 'INV-2026-0142', date: '2026-12-28', dueDate: '2027-01-27',
  customerName: 'شركة أنظمة المدينة للمقاولات', customerVatNumber: '310122393500003',
  status: 'partial', paidAmount: 10000, discountAmount: 0, isTaxInclusive: false,
  items: [
    { id: '1', description: 'صيانة', quantity: 2, unit: 'مصعد', unitPrice: 6500, discount: 0, total: 13000 },
    { id: '2', description: 'لوحة تحكم', quantity: 1, unit: 'قطعة', unitPrice: 12000, discount: 0, total: 12000 },
  ],
  subtotal: 25000, taxAmount: 3750, grandTotal: 28750,
};
const credit = {
  id: 'cn1', number: 'CN-2026-001', kind: 'credit', status: 'issued', date: '2026-12-31',
  originalInvoiceNumber: invoice.number, customerName: invoice.customerName,
  reason: 'تصحيح سعر بند', isTaxInclusive: false,
  items: [{ id: 'n1', description: 'تخفيض سعر', quantity: 1, unitPrice: 2000, discount: 0, total: 2000 }],
  subtotal: 2000, taxAmount: 300, grandTotal: 2300,
};
const debit = {
  ...credit, id: 'dn1', number: 'DN-2026-001', kind: 'debit', reason: 'خدمة إضافية',
  items: [{ id: 'n2', description: 'خدمة إضافية', quantity: 1, unitPrice: 1000, discount: 0, total: 1000 }],
  subtotal: 1000, taxAmount: 150, grandTotal: 1150,
};

test('tax note amounts calculate 15% VAT before-tax and inclusive', () => {
  assert.deepEqual(calculateTaxNoteAmounts(credit.items, 0, false), {
    subtotal: 2000, discount: 0, taxableAmount: 2000, taxAmount: 300, grandTotal: 2300,
  });
  assert.deepEqual(calculateTaxNoteAmounts(
    [{ description: 'شامل', quantity: 1, unitPrice: 1150, discount: 0 }], 0, true), {
    subtotal: 1000, discount: 0, taxableAmount: 1150, taxAmount: 150, grandTotal: 1150,
  });
});

test('issued credit and debit notes adjust invoice tax, total, remaining and status', () => {
  const adjusted = adjustedInvoiceAmounts(invoice, [credit, debit, { ...credit, id: 'draft', status: 'draft' }]);
  assert.equal(adjusted.original.grandTotal, 28750);
  assert.equal(adjusted.subtotal, 24000);
  assert.equal(adjusted.taxAmount, 3600);
  assert.equal(adjusted.grandTotal, 27600);
  assert.equal(adjusted.remaining, 17600);
  assert.equal(derivedInvoiceStatus(invoice, [credit], '2026-12-31'), 'partial');
  assert.equal(derivedInvoiceStatus({ ...invoice, paidAmount: 26450 }, [credit], '2026-12-31'), 'paid');
  assert.equal(derivedInvoiceStatus(invoice, [], '2027-02-01'), 'overdue');
});

test('credit note validation requires reason and cannot exceed adjusted invoice', () => {
  assert.match(validateTaxNoteAgainstInvoice({
    note: { ...credit, id: 'new', reason: '' }, invoice, notes: [],
  }), /سبب الإشعار إلزامي/);
  assert.match(validateTaxNoteAgainstInvoice({
    note: {
      ...credit, id: 'new',
      items: [{ description: 'كامل', quantity: 1, unitPrice: 26000, discount: 0 }],
    }, invoice, notes: [credit],
  }), /يتجاوز الإشعار الدائن/);
  assert.equal(validateTaxNoteAgainstInvoice({ note: { ...debit, id: 'new' }, invoice, notes: [credit] }), '');
});

test('credit and debit numbering sequences are independent', () => {
  assert.equal(nextTaxNoteNumber([credit, debit], 'credit', 2026), 'CN-2026-002');
  assert.equal(nextTaxNoteNumber([credit, debit], 'debit', 2026), 'DN-2026-002');
  assert.equal(nextTaxNoteNumber([credit, debit], 'credit', 2027), 'CN-2027-001');
});

test('period tax effect nets issued notes only', () => {
  const effect = taxNotesPeriodEffect([credit, debit, { ...credit, id: 'x', status: 'draft' }],
    date => date.startsWith('2026-12'));
  assert.deepEqual(
    { subtotal: effect.subtotal, taxAmount: effect.taxAmount, grandTotal: effect.grandTotal },
    { subtotal: -1000, taxAmount: -150, grandTotal: -1150 },
  );
});

test('tax note QR payload carries seller, VAT, timestamp, total and tax', () => {
  const qr = zatcaQrText({
    sellerName: 'شركة الجيل الحديث للأمن والسلامة', vatNumber: '311834758800003',
    timestamp: '2026-12-31T00:11:00+03:00', total: credit.grandTotal, taxAmount: credit.taxAmount,
  });
  const bytes = Buffer.from(qr, 'base64');
  const fields = [];
  for (let i = 0; i < bytes.length;) {
    const tag = bytes[i]; const length = bytes[i + 1];
    fields.push([tag, bytes.subarray(i + 2, i + 2 + length).toString()]);
    i += length + 2;
  }
  assert.deepEqual(fields, [
    [1, 'شركة الجيل الحديث للأمن والسلامة'],
    [2, '311834758800003'],
    [3, '2026-12-31T00:11:00+03:00'],
    [4, '2300.00'],
    [5, '300.00'],
  ]);
});

test('approved tax invoice design, notes, statement and reports are wired', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const invoices = read('../components/InvoiceModule.tsx');
  const customers = read('../components/CustomerModule.tsx');
  const reports = read('../components/FinancialReportModule.tsx');
  const receipts = read('../components/ReceiptModule.tsx');
  const sales = read('../contexts/SalesContext.tsx');
  const index = read('../index.html');
  for (const label of ['كل الفواتير', 'بانتظار الدفع', 'مدفوعة جزئيًا', 'متأخرة', 'الإشعارات الدائنة والمدينة',
    'ضريبة المخرجات هذا الشهر', 'إصدار نهائي مع QR', 'حفظ كمسودة', 'سبب الإشعار *',
    'يُخصم من متبقي الفاتورة الأصلية', 'أصدر الفاتورة أولًا', 'أصدر الإشعار أولًا']) {
    assert.match(invoices, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.doesNotMatch(invoices, /bg-orange-500|rounded-xl|rounded-2xl/);
  assert.match(sales, /jilco_tax_notes/);
  assert.match(customers, /tax-note/);
  assert.match(customers, /الإشعارات الدائنة والمدينة/);
  assert.match(reports, /ضريبة المخرجات بعد الإشعارات/);
  assert.match(receipts, /adjustedInvoiceAmounts\(linkedInvoice, taxNotes/);
  assert.match(index, /jf-tax-document/);
  assert.match(invoices, /jf-print-doc jf-tax-document/);
});
