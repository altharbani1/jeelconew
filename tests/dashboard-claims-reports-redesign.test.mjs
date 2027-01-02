import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('dashboard, claims and reports use the JEELCO Finance Tajawal design', async () => {
  const sources = await Promise.all([
    read('components/Dashboard.tsx'),
    read('components/FinancialClaimModule.tsx'),
    read('components/FinancialReportModule.tsx'),
  ]);
  for (const source of sources) {
    assert.match(source, /from '.\/VoucherPrint\.tsx'/);
    assert.match(source, /voucherFontStyle/);
    assert.match(source, /bg-brand-surface/);
    assert.match(source, /brand-navy|#1b2b5b/);
    assert.match(source, /overflow-x-auto/);
    assert.doesNotMatch(source, /gold-500|border-\[6px\]|rounded-2xl|p-8/);
  }
});

test('dashboard reads live contexts, filters, and never deletes projects', async () => {
  const dashboard = await read('components/Dashboard.tsx');
  assert.match(dashboard, /useSales\(\)/);
  assert.match(dashboard, /useProject\(\)/);
  assert.match(dashboard, /adjustedInvoiceAmounts/);
  assert.match(dashboard, /derivedInvoiceStatus/);
  assert.match(dashboard, /dashboard-period/);
  assert.match(dashboard, /dashboard-project-filter/);
  assert.match(dashboard, /hasPermission/);
  assert.doesNotMatch(dashboard, /jilco_projects|jilco_customers|jilco_receipts_archive/);
  assert.doesNotMatch(dashboard, /handleDeleteProject|Trash2/);
  assert.doesNotMatch(dashboard, /aiStatus|جاهز للعمل/);
});

test('claim print/share stay disabled until saved; no invented company data', async () => {
  const claim = await read('components/FinancialClaimModule.tsx');
  assert.match(claim, /disabled=\{isDirty \|\| saving\}/);
  assert.match(claim, /<ShareButton\s+disabled=\{isDirty \|\| saving\}/);
  assert.match(claim, /احفظ المطالبة أولًا/);
  assert.match(claim, /jf-print-doc jf-voucher/);
  assert.match(claim, /jf-draft-banner/);
  assert.match(claim, /amountInArabicWords/);
  assert.match(claim, /statusFilter/);
  assert.match(claim, /contractNumber/);
  assert.doesNotMatch(claim, /١٠١٠٧٢٤٥٨٢|٣١٠٢٤٥٦٧٨٩٠٠٠٠٣|jilco-elevators\.com|const tafqit/);
  assert.doesNotMatch(claim, /setTimeout\(\(\) => window\.print\(\), 500\)/);
});

test('financial report prints complete details with a working distribution bar', async () => {
  const report = await read('components/FinancialReportModule.tsx');
  assert.match(report, /id="printable-area"[^>]*jf-print-doc/);
  assert.match(report, /setExpanded\(\{ revenue: true, purchases: true, expenses: true, salaries: true \}\)/);
  assert.match(report, /setShowAllDetails\(true\)/);
  assert.match(report, /style=\{\{ width:/);
  assert.match(report, /customInvalid/);
  assert.match(report, /detailSearch/);
  assert.doesNotMatch(report, /w-\[\$\{/);
  assert.doesNotMatch(report, /toLocaleString\('ar-SA'/);
  // A-04: corrected operating profit (before VAT) is the headline;
  // the old cash/VAT-inclusive figure is labelled as such, not profit.
  assert.match(report, /صافي الربح التشغيلي \(قبل الضريبة\)/);
  assert.match(report, /فائض نقدي تشغيلي تقريبي شامل الضريبة \(ليس صافي ربح\)/);
});
