import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('purchases use the approved Al Amana-style JEELCO Finance design', async () => {
  const [purchase, types] = await Promise.all([
    read('components/PurchaseModule.tsx'),
    read('types.ts'),
  ]);
  for (const label of ['فواتير الشراء', 'المدفوعات', 'الموردون', 'المنتجات', 'كشف مورد', 'التقارير']) {
    assert.match(purchase, new RegExp(label));
  }
  assert.match(purchase, /voucherFontStyle/);
  assert.match(purchase, /مشتريات هذا الشهر شامل الضريبة/);
  assert.match(purchase, /supplierFilter/);
  assert.match(purchase, /سند الصرف/);
  assert.match(purchase, /renderInvoiceDetails/);
  assert.match(purchase, /الدفعات وسندات الصرف المرتبطة/);
  assert.match(types, /'draft' \| 'approved'/);
});

test('purchase print and share stay disabled until saved; drafts do not stock', async () => {
  const purchase = await read('components/PurchaseModule.tsx');
  assert.match(purchase, /disabled=\{invoiceDirty \|\| invoiceSaving\}/);
  assert.match(purchase, /<ShareButton disabled=\{invoiceDirty \|\| invoiceSaving\}/);
  assert.match(purchase, /احفظ فاتورة الشراء أولًا/);
  assert.match(purchase, /status !== 'draft' && !alreadyStocked/);
  assert.match(purchase, /stockApplied: alreadyStocked \|\| shouldStock/);
  assert.match(purchase, /المسودة لا تدخل المخزون أو المستحقات/);
});
