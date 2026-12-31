// Group D print: warranty, subcontract contract/documents/statement/register.
// Page Border is central (@page jf-finance in index.html); components only
// opt in via jf-print-doc (portrait) / jf-print-doc-landscape (landscape)
// and must not draw their own page frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL('../components/' + f, import.meta.url), 'utf8');
const warranty = read('WarrantyModule.tsx');
const panel = read('SubcontractDocumentsPanel.tsx');
const module_ = read('SubcontractModule.tsx');
const statement = read('SubcontractStatement.tsx');
const register = read('SubcontractRegister.tsx');

test('warranty uses central page border, no internal frame', () => {
  assert.match(warranty, /warranty-certificate-page jf-print-doc/);
  assert.doesNotMatch(warranty, /warranty-decoration/);
  assert.match(warranty, /body:has\(\.warranty-certificate-page\)/);
  assert.match(warranty, /min-height: 254mm/);
});

test('subcontract documents panel prints without blank sheets', () => {
  assert.match(panel, /jf-print-doc jf-subcontract-doc/);
  assert.match(panel, /body:has\(\.jf-subcontract-doc\)/);
  for (const label of ['نوع السند', 'طريقة الدفع', 'تاريخ الاستحقاق', 'نوع الاستلام', 'عدد الحركات'])
    assert.ok(panel.includes(label), label);
});

test('landscape statement/register name the central landscape page', () => {
  for (const src of [statement, register]) {
    assert.match(src, /jf-print-doc-landscape/);
    assert.match(src, /@page jf-finance-landscape \{ size: A4 landscape/);
    assert.doesNotMatch(src, /@page jf-finance-landscape \{[^}]*border/);
  }
  assert.match(statement, /<colgroup>/);
  assert.match(statement, /ar-SA-u-ca-gregory/);
  assert.match(register, /طباعة السجل/);
  assert.match(register, /register-table/);
});

test('subcontract contract template and payment certificate print fully', () => {
  assert.match(module_, /طباعة العقد/);
  assert.match(module_, /jf-print-doc jf-subcontract-contract/);
  assert.match(module_, /نطاق العمل/);
  assert.match(module_, /jf-print-doc jf-payment-certificate/);
  assert.match(module_, /المتبقي بعد هذا المستخلص/);
  assert.match(module_, /whitespace-pre-wrap break-words/);
});
