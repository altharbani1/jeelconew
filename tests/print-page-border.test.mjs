import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const pdf = readFileSync(new URL('../lib/pdfShareService.ts', import.meta.url), 'utf8');

test('Page Border repeats on portrait, landscape and quote named pages', () => {
  for (const page of ['jf-finance', 'jf-finance-landscape', 'jf-quote']) {
    const block = index.match(new RegExp(`@page ${page} \\{[\\s\\S]*?\\n    \\}`))?.[0] || '';
    assert.match(block, /border: 0\.9pt solid #087474/);
    assert.match(block, /outline: 0\.35pt solid #1b2b5b/);
    assert.match(block, /@top-center/);
    assert.match(block, /counter\(page\).*counter\(pages\)/);
  }
  assert.match(index, /\.quote-print-document \{ page: jf-quote/);
  assert.match(index, /\.jf-print-doc-landscape \{ page: jf-finance-landscape/);
});

test('shared PDF draws Document Border, header and page numbers', () => {
  assert.match(pdf, /pdf\.rect\(layout\.outline\.x, layout\.outline\.y, layout\.outline\.width, layout\.outline\.height\)/);
  assert.match(pdf, /pdf\.rect\(layout\.border\.x, layout\.border\.y, layout\.border\.width, layout\.border\.height\)/);
  assert.match(pdf, /JEELCO Finance/);
  assert.match(pdf, /صفحة \$\{index \+ 1\} من \$\{slices\.length\}/);
  assert.match(pdf, /arabicTextImage\('جيلكو المالية \| JEELCO Finance'\)/);
  assert.match(pdf, /querySelectorAll\('tr, \.jf-keep'\)/);
});
