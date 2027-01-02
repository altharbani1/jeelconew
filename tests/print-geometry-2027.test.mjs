// Print-fix batch 2027-01-02: geometry + static guards for the audit plan
// (blank sheets, preview=print width, PDF=print). Rendering itself is
// verified visually after deploy; these tests pin the invariants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pdfPageLayout } from '../lib/pdfLayout.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const index = read('index.html');
const pdf = read('lib/pdfShareService.ts');

test('geometry: preview frame widths equal print content width + frame padding', () => {
  const finance = pdfPageLayout('finance');
  const quote = pdfPageLayout('quote');
  const landscape = pdfPageLayout('landscape');
  assert.equal(finance.captureWidthPx, 692);
  assert.equal(quote.captureWidthPx, 703);
  assert.equal(landscape.captureWidthPx, 1020);
  // 692 + 2*13px frame padding = 718; quote 703 + 2*11 = 725.
  assert.match(index, /body #root \.jf-print-doc:not\(\.jf-preview-natural\) \{\s+width: 718px;/);
  assert.match(index, /\.quote-print-document \{\s+width: 725px;/);
  assert.match(index, /width: 1046px;/);
});

test('A: general isolation anchor covers docs without #printable-area', () => {
  assert.match(index, /body:has\(:is\(\.jf-print-doc,\.jf-print-doc-landscape,\.print-document,\.quote-print-document\)\) #root \*:not\(:has\(/);
  assert.match(index, /position: static !important;\s+transform: none !important;\s+zoom: 1 !important;/);
});

test('A: last-sheet break cancel does not depend on :last-of-type', () => {
  assert.match(index, /\.a4-page:not\(:has\(~ \.a4-page\)\)/);
  assert.match(index, /\.jf-contract-page:not\(:has\(~ \.jf-contract-page\)\)/);
  assert.doesNotMatch(index, /\.a4-page:last-of-type|\.jf-contract-page:last-of-type/);
});

test('A: pinned min-heights leave headroom under the 259.4mm ceiling', () => {
  assert.match(index, /\.jf-voucher \{[^}]*min-height: 238mm/s);
  assert.match(read('components/WarrantyModule.tsx'), /min-height: 244mm/);
  assert.match(read('components/SubcontractModule.tsx'), /min-height: 242mm/);
  for (const src of [index, read('components/WarrantyModule.tsx'), read('components/SubcontractModule.tsx')])
    assert.doesNotMatch(src, /min-height: (246|252|254)mm/);
});

test('A: claim tail pinned, payslip stamp 64px, invoice totals kept', () => {
  assert.match(read('components/FinancialClaimModule.tsx'), /jf-voucher-end jf-keep/);
  assert.match(read('components/HRModule.tsx'), /print:h-\[64px\] print:w-\[64px\]/);
  assert.match(index, /\.jf-hr-print img\[alt="ختم الشركة"\] \{\s+width: 64px/);
  assert.match(read('components/InvoiceModule.tsx'), /jf-keep grid items-start gap-4 sm:grid-cols-\[minmax\(0,1fr\)_300px_auto\]/);
});

test('A: dead dangerous rules deleted; orphans/widows/heading protection', () => {
  assert.doesNotMatch(index, /\.contract-print-page|\.invoice-print-document/);
  assert.match(index, /orphans: 3;\s+widows: 3;/);
  assert.match(index, /:is\(h1,h2,h3,h4\) \{\s+break-after: avoid/);
});

test('B: quote identity is navy/teal, no mono, compact header', () => {
  const quote = read('components/QuotePreview.tsx');
  assert.doesNotMatch(quote, /jilco-|font-mono/);
  assert.match(quote, /min-h-\[104px\]/);
  assert.doesNotMatch(quote, /min-h-\[160px\]/);
});

test('C: PDF capture is print-viewport fixed and single-source', () => {
  assert.match(pdf, /windowWidth: layout\.captureWidthPx/);
  assert.match(pdf, /windowHeight: Math\.round\(layout\.contentHeight \* PX_PER_MM\)/);
  assert.match(pdf, /CSSMediaRule/);
  assert.doesNotMatch(pdf, /min-height: 246mm/);
  assert.match(pdf, /pageHeight \* 0\.025/);
  assert.match(pdf, /querySelectorAll<HTMLElement>\('\.jf-contract-page, \.a4-page'\)/);
  assert.match(pdf, /arabicTextImage\(`صفحة \$\{index \+ 1\} من \$\{slices\.length\}`\)/);
});

test('C: every component print button routes through printDocument', () => {
  const dir = new URL('../components/', import.meta.url);
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.tsx') || name === 'MaintenanceModule.tsx') continue;
    const src = readFileSync(new URL(name, dir), 'utf8');
    assert.doesNotMatch(src, /window\.print/, name);
  }
  assert.match(pdf, /export async function printDocument\(elementId\?: string\)/);
});

test('contract WhatsApp send uses the saved-document ShareButton flow', () => {
  const contract = read('components/ContractModule.tsx');
  assert.match(contract, /id="printable-area" className="print-document jf-print-doc jf-contract-document/);
  assert.match(contract, /documentType="contract"/);
  assert.match(contract, /disabled=\{dirty \|\| saving\}/);
});

test('company stamp preview falls back to the resolved global asset', () => {
  const company = read('components/CompanyProfileModule.tsx');
  assert.match(company, /const previewSrc = \(type: 'logo' \| 'stamp'\)/);
  assert.match(company, /previewSrc\('stamp'\)/);
});
