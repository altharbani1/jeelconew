import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { A4, PRINT_GEOMETRY, paginateRows, overflowMm } from '../lib/printPagination.mjs';

test('ISO 216 A4 geometry', () => {
  assert.deepEqual(A4, { widthMm: 210, heightMm: 297 });
  for (const g of Object.values(PRINT_GEOMETRY)) {
    assert.ok(g.contentWidthMm <= 297 && g.contentHeightMm <= 297);
  }
});
for (const rows of [10, 50, 100, 500]) {
  test(`pagination ${rows} rows: whole rows, header repeated, no loss`, () => {
    const pages = paginateRows(Array(rows).fill(7), { contentHeightMm: 260, headerMm: 10, firstPageReservedMm: 40, lastPageReservedMm: 30 });
    assert.deepEqual(pages.flat(), Array.from({ length: rows }, (_, i) => i));
    pages.forEach((page, i) => {
      const used = 10 + (i === 0 ? 40 : 0) + page.length * 7 + (i === pages.length - 1 ? 30 : 0);
      assert.ok(used <= 260 || page.length === 1, `page ${i} overflow ${used}`);
    });
  });
}
test('empty and single-row documents', () => {
  assert.deepEqual(paginateRows([]), [[]]);
  assert.deepEqual(paginateRows([250], { contentHeightMm: 260 }), [[0]]);
  assert.equal(overflowMm(300, 260), 40);
});
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const pdf = readFileSync(new URL('../lib/pdfShareService.ts', import.meta.url), 'utf8');
test('print design system guards', () => {
  assert.match(index, /Print Design System v5/);
  assert.match(index, /table-layout: fixed/);
  assert.match(index, /display: table-header-group !important/);
  assert.match(index, /jf-watermark/);
  assert.match(index, /@page jf-finance/);
});
test('download/print PDF is native selectable text, not raster', () => {
  assert.match(pdf, /printDocumentWithTitle/);
  const dl = pdf.slice(pdf.indexOf('export async function downloadPdf'));
  assert.doesNotMatch(dl.slice(0, 300), /generatePdfBlob/);
});
