import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageCanvasHeightPx, pdfPageKind, pdfPageLayout, sliceHeightMm } from '../lib/pdfLayout.mjs';

const pdf = readFileSync(new URL('../lib/pdfShareService.ts', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('PDF geometry equals @page print geometry for finance, quote, landscape', () => {
  assert.match(index, /@page jf-finance \{\s+size: A4 portrait;\s+margin: 14mm 10mm 16mm;[\s\S]*?padding: 3\.5mm;/);
  assert.match(index, /@page jf-quote \{\s+size: A4 portrait;\s+margin: 12mm 9mm 14mm;[\s\S]*?padding: 3mm;/);
  assert.match(index, /@page jf-finance-landscape \{\s+size: A4 landscape;\s+margin: 12mm 10mm 14mm;[\s\S]*?padding: 3\.5mm;/);

  const finance = pdfPageLayout('finance');
  assert.equal(finance.contentWidth, 183);
  assert.equal(finance.contentHeight, 260);
  assert.equal(finance.contentX, 13.5);
  assert.equal(finance.contentY, 17.5);
  assert.equal(finance.captureWidthPx, Math.round(183 * 96 / 25.4));

  const quote = pdfPageLayout('quote');
  assert.equal(quote.contentWidth, 186);
  assert.equal(quote.contentHeight, 265);
  assert.equal(quote.contentX, 12);
  assert.equal(quote.contentY, 15);

  const landscape = pdfPageLayout('landscape');
  assert.equal(landscape.orientation, 'l');
  assert.equal(landscape.contentWidth, 270);
  assert.equal(landscape.contentHeight, 177);
});

test('frame matches print border/outline, not the old 6mm overlay', () => {
  const { border, outline } = pdfPageLayout('finance');
  assert.deepEqual([border.x, border.y, border.width, border.height], [10, 14, 190, 267]);
  assert.deepEqual([outline.x, outline.y, outline.width, outline.height], [8.4, 12.4, 193.2, 270.2]);
  assert.ok(Math.abs(border.lineWidth - 0.9 * 25.4 / 72) < 1e-9);
  assert.ok(Math.abs(outline.lineWidth - 0.35 * 25.4 / 72) < 1e-9);
  assert.doesNotMatch(pdf, /pdf\.rect\(6, 6/);
});

test('kind detection and slice math place content at full print width', () => {
  assert.equal(pdfPageKind(['jf-print-doc']), 'finance');
  assert.equal(pdfPageKind(['quote-print-document']), 'quote');
  assert.equal(pdfPageKind(['jf-print-doc-landscape']), 'landscape');
  const layout = pdfPageLayout('finance');
  const canvasWidth = layout.captureWidthPx * 2.5;
  assert.equal(pageCanvasHeightPx(canvasWidth, layout), Math.floor(canvasWidth * 260 / 183));
  assert.ok(Math.abs(sliceHeightMm(canvasWidth, canvasWidth, layout) - 183) < 1e-9);
});

test('capture re-lays out at print width with print CSS instead of shrinking screen', () => {
  assert.match(pdf, /buildCaptureClone\(element, layout\.captureWidthPx\)/);
  assert.match(pdf, /printCaptureCss/);
  // Capture CSS is generated from the document's own @media print rules
  // (index + Tailwind print: + component <style> blocks), not hand-copied.
  assert.match(pdf, /CSSMediaRule/);
  assert.match(pdf, /conditionText\.includes\('print'\)/);
  assert.match(pdf, /windowWidth: layout\.captureWidthPx/);
  assert.match(pdf, /layout\.contentX \+ \(layout\.contentWidth - slice\.width\) \/ 2/);
  assert.doesNotMatch(pdf, /marginX|onclone/);
});
