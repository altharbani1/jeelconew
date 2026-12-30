import assert from 'node:assert/strict';
import test from 'node:test';
import { amountInArabicWords, calculateInvoiceAmounts, calculateInvoiceLine, formatInvoiceMoney, zatcaQrText } from '../lib/invoiceCalculations.mjs';

test('invoice amounts round to halalas and show the discount in the taxable base', () => {
  assert.deepEqual(calculateInvoiceAmounts([{ total: 100.005 }, { total: 50 }], 10, true), {
    subtotal: 150.01,
    discount: 10,
    taxableAmount: 140.01,
    baseAmount: 121.75,
    taxAmount: 18.26,
    grandTotal: 140.01,
  });
  assert.equal(formatInvoiceMoney(150), '150.00');
});

test('exclusive VAT is rounded consistently and discount is capped at subtotal', () => {
  assert.deepEqual(calculateInvoiceAmounts([{ total: 10 }], 25, false), {
    subtotal: 10,
    discount: 10,
    taxableAmount: 0,
    baseAmount: 0,
    taxAmount: 0,
    grandTotal: 0,
  });
  assert.equal(calculateInvoiceAmounts([{ total: 10 }], 0, false).grandTotal, 11.5);
});

test('amount in words includes riyals and halalas for small, large and fractional totals', () => {
  assert.equal(amountInArabicWords(0), 'صفر ريال فقط لا غير');
  assert.equal(amountInArabicWords(1), 'ريال واحد فقط لا غير');
  assert.equal(amountInArabicWords(2), 'ريالان فقط لا غير');
  assert.equal(amountInArabicWords(1234.5), 'ألف و مئتان و أربعة و ثلاثون ريالاً و خمسون هللة فقط لا غير');
  assert.equal(amountInArabicWords(1000000), 'مليون ريال فقط لا غير');
});

test('line discount and ZATCA phase-1 QR payload follow the Al Amana invoice layout', () => {
  assert.deepEqual(calculateInvoiceLine({ quantity: 2, unitPrice: 250, discount: 50 }, true), {
    gross: 500, discount: 50, net: 450, taxable: 391.3, taxAmount: 58.7, total: 450,
  });
  const qr = zatcaQrText({ sellerName: 'JEELCO', vatNumber: '311834758800003', timestamp: '2026-12-30T20:50:00+03:00', total: 1725, taxAmount: 225 });
  const bytes = Buffer.from(qr, 'base64');
  assert.equal(bytes[0], 1);
  assert.equal(bytes.subarray(2, 2 + bytes[1]).toString(), 'JEELCO');
});
