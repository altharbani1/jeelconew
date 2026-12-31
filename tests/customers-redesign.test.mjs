import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const customers = read('../components/CustomerModule.tsx');
const sites = read('../components/CustomerSites.tsx');
const sidebar = read('../components/Sidebar.tsx');
const types = read('../types.ts');
const index = read('../index.html');

test('customers use the approved Al Amana-style JEELCO Finance design', () => {
  assert.match(customers, /voucherFontStyle/);
  assert.match(customers, /كل العملاء/);
  assert.match(customers, /عليهم مستحقات/);
  assert.match(customers, /متابعات مستحقة/);
  assert.match(customers, /الرصيد المستحق/);
  assert.match(customers, /حفظ العميل/);
  assert.match(customers, /احفظ العميل أولًا|معطّل حتى ينجح الحفظ/);
  for (const tab of ['الملخص', 'الفواتير', 'عروض الأسعار', 'سندات القبض', 'كشف الحساب', 'جهات الاتصال', 'المواقع والمصاعد', 'المتابعة والملاحظات']) {
    assert.match(customers, new RegExp(tab));
  }
  assert.doesNotMatch(customers, /rounded-2xl|rounded-3xl|rounded-xl/);
});

test('customer contacts, type and short national address are editable', () => {
  assert.match(types, /interface CustomerContact/);
  assert.match(types, /nationalAddressShort\?: string/);
  assert.match(types, /primaryContactName\?: string/);
  assert.match(customers, /جهات اتصال إضافية/);
  assert.match(customers, /العنوان الوطني المختصر/);
  assert.match(customers, /نوع العميل/);
  assert.match(customers, /contractor: 'مقاول'/);
});

test('quotes link by customerId with unique legacy-name fallback', () => {
  assert.match(types, /customerId\?: string;\n  status\?:/);
  assert.match(sidebar, /customerId: customer\.id/);
  assert.match(customers, /quoteBelongsToCustomer/);
  assert.match(customers, /بمعرّف العميل/);
  assert.match(customers, /بالاسم القديم/);
  assert.match(sites, /entry\.details\?\.customerId/);
});

test('deleting a customer with linked documents is blocked', () => {
  assert.match(customers, /linkedCounts/);
  assert.match(customers, /لا يمكن حذف/);
  for (const label of ['فاتورة', 'سند قبض', 'عرض سعر', 'عقد صيانة', 'بلاغ صيانة', 'مطالبة مالية', 'شهادة ضمان']) {
    assert.match(customers, new RegExp(label));
  }
});

test('customer statement prints on the safe named A4 page', () => {
  assert.match(customers, /print-document jf-print-doc/);
  assert.match(customers, /كشف حساب عميل/);
  assert.match(customers, /الرصيد الختامي/);
  assert.match(customers, /<tfoot>/);
  assert.match(index, /@page jf-finance \{[^}]*margin: 14mm 10mm 16mm;/s);
  assert.match(index, /counter\(page\)/);
  assert.doesNotMatch(customers, /الختم<\/div>/);
});
