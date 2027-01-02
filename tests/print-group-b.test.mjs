import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(`../components/${name}`, import.meta.url), 'utf8');
const voucher = read('VoucherPrint.tsx');
const receipt = read('ReceiptModule.tsx');
const expense = read('ExpenseModule.tsx');
const purchase = read('PurchaseModule.tsx');
const customer = read('CustomerModule.tsx');
const financial = read('FinancialReportModule.tsx');
const dashboard = read('Dashboard.tsx');

test('group B tables wrap in print instead of clipping columns', () => {
  assert.match(voucher, /voucherTdClass = '[^']*print:whitespace-normal print:break-words'/);
  assert.match(voucher, /voucherThClass = '[^']*print:whitespace-normal print:break-words'/);
  for (const src of [receipt, expense, purchase]) assert.match(src, /print:table-fixed/);
  assert.match(financial, /print:table-fixed/);
  assert.match(financial, /print:whitespace-normal/);
  assert.doesNotMatch(dashboard, /print:|printable-area|jf-print-doc|طباعة الملخص/);
});

test('receipt statement and expense report use the jf A4 document', () => {
  for (const src of [receipt, expense]) {
    assert.match(src, /print-document jf-print-doc/);
    assert.doesNotMatch(src, /w-\[210mm\] min-h-\[297mm\]/);
    assert.match(src, /إجمالي (المقبوضات|المصاريف) في الفترة/);
    assert.match(src, /print:border-0/);
  }
  assert.doesNotMatch(expense, /print:absolute/);
});

test('purchase print overlay hides the underlying list; editor prints only the sheet', () => {
  assert.match(purchase, /\(printingInvoice \|\| printingPayment\) \? 'print:hidden'/);
  assert.match(purchase, /معاينة الطباعة/);
  assert.match(purchase, /print:hidden`\}>\s*<h2 className=\{voucherSectionTitleClass\}>بيانات المورد والفاتورة/);
  assert.match(purchase, /no-print fixed inset-0/);
});

test('no duplicate page frame inside group B components', () => {
  for (const src of [voucher, receipt, expense, purchase, customer, financial]) {
    assert.doesNotMatch(src, /jf-page-border|page-border|document-border/i);
  }
  assert.match(voucher, /jf-print-doc jf-voucher[^"]*print:border-0/);
  assert.match(customer, /jf-customer-statement[^"]*print:border-0/);
  assert.doesNotMatch(customer, /JILCO Elevators/);
});

test('financial net row flows in tbody, dashboard is display-only', () => {
  assert.doesNotMatch(financial, /<tfoot>/);
  assert.match(financial, /فائض نقدي تشغيلي تقريبي شامل الضريبة/);
  assert.doesNotMatch(dashboard, /printDocument|طباعة الملخص/);
  assert.match(voucher, /print:max-w-none print:gap-0 print:p-0/);
});
