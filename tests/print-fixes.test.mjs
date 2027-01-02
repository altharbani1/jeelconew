import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { amountInArabicWords } from '../lib/invoiceCalculations.mjs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const voucher = readFileSync(new URL('../components/VoucherPrint.tsx', import.meta.url), 'utf8');
const purchase = readFileSync(new URL('../components/PurchaseModule.tsx', import.meta.url), 'utf8');

test('vouchers/purchases print with safe A4 margins and page numbers', () => {
  assert.match(index, /@page jf-finance \{[^}]*margin: 14mm 10mm 16mm;/s);
  assert.match(index, /counter\(page\)/);
  assert.match(index, /counter\(pages\)/);
  assert.match(voucher, /jf-print-doc jf-voucher/);
  assert.match(purchase, /print-document jf-print-doc/);
});

test('totals footer prints once, table header repeats', () => {
  assert.match(index, /body #root :is\(\.jf-print-doc,\.jf-print-doc-landscape\) tfoot \{ display: table-row-group/);
  assert.match(index, /body #root :is\(\.jf-print-doc,\.jf-print-doc-landscape\) thead \{ display: table-header-group/);
  assert.match(index, /body #root \.jf-keep \{ break-inside: avoid/);
});

test('purchase invoice has a single print target (no duplication)', () => {
  assert.match(purchase, /isPrintTarget \? 'printable-area' : undefined/);
  assert.match(purchase, /renderPurchaseSheet\(preview, invoiceDirty, !printingInvoice && !printingPayment\)/);
  assert.match(purchase, /renderPurchaseSheet\(inv, false, !printingInvoice && !printingPayment\)/);
});

test('supplier payment amount in words includes halalas', () => {
  assert.doesNotMatch(purchase, /const tafqit/);
  assert.match(purchase, /amountInWords=\{amountInArabicWords\(/);
  assert.match(amountInArabicWords(12500.50), /هللة|هللات/);
  assert.doesNotMatch(amountInArabicWords(12500.50), /\d/);
});

test('no drawn stamp without an uploaded stamp; draft mark prints', () => {
  assert.match(voucher, /showStamp && config\.stamp &&/);
  assert.doesNotMatch(voucher, /ختم الشركة<\/div>/);
  assert.match(voucher, /jf-draft-banner/);
  assert.match(purchase, /jf-draft-banner/);
  assert.match(index, /body #root \.jf-draft-banner \{[^}]*display: block !important;/s);
});

test('action column hidden in print, voucher fills the sheet', () => {
  assert.match(purchase, /print:hidden`}>إجراء<\/th>/);
  assert.match(index, /body #root \.jf-voucher \{[^}]*min-height: 246mm/s);
  assert.match(index, /body #root \.jf-voucher \.jf-voucher-end \{ margin-top: auto/);
});
