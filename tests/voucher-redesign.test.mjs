import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('receipt and payment vouchers share the JEELCO Finance print design', async () => {
  const [receipt, expense, print] = await Promise.all([
    read('components/ReceiptModule.tsx'),
    read('components/ExpenseModule.tsx'),
    read('components/VoucherPrint.tsx'),
  ]);
  assert.match(receipt, /kind="receipt"/);
  assert.match(expense, /kind="payment"/);
  assert.match(print, /جيلكو المالية \| JEELCO Finance/);
  assert.match(print, /#087474/);
  assert.match(print, /#1b2b5b/);
  assert.doesNotMatch(receipt + expense, /border-\[6px\]|gold-500/);
});

test('print and share stay disabled until a voucher is saved', async () => {
  const [receipt, expense, share] = await Promise.all([
    read('components/ReceiptModule.tsx'),
    read('components/ExpenseModule.tsx'),
    read('components/ShareButton.tsx'),
  ]);
  for (const source of [receipt, expense]) {
    assert.match(source, /disabled=\{isDirty \|\| saving\}/);
    assert.match(source, /<ShareButton disabled=\{isDirty \|\| saving\}/);
    assert.match(source, /احفظ السند أولًا/);
  }
  assert.match(share, /disabled\?: boolean/);
});
