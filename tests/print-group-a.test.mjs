import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(`../components/${name}`, import.meta.url), 'utf8');
const invoice = read('InvoiceModule.tsx');
const quote = read('QuotePreview.tsx');
const contract = read('ContractModule.tsx');
const claim = read('FinancialClaimModule.tsx');
const sidebar = read('Sidebar.tsx');

test('tax documents: totals/QR share one grid row, amounts never wrap', () => {
  assert.match(invoice, /sm:grid-cols-\[minmax\(0,1fr\)_300px_auto\]/);
  assert.match(invoice, /whitespace-nowrap">\{money\(line\.total\)\}/);
  assert.match(invoice, /'ضريبة %'/);
  assert.doesNotMatch(invoice, /max-w-\[360px\]/);
});

test('quote: internal royal frame is screen-only (central Page Border owns print)', () => {
  const frames = quote.match(/pointer-events-none z-0 print:hidden/g) || [];
  assert.ok(frames.length >= 15, `expected print:hidden frames, got ${frames.length}`);
  assert.doesNotMatch(quote, /pointer-events-none z-0"/);
});

test('quote: every section flows in print and inner margin cannot collapse', () => {
  assert.doesNotMatch(quote, /className="a4-page /);
  assert.match(quote, /print:m-0/);
  assert.match(quote, /whitespace-nowrap print:text-xl/);
});

test('contract: stamp has reserved space, footer counts sections not pages', () => {
  assert.doesNotMatch(contract, /absolute bottom-2 left-1\/2 w-28/);
  assert.match(contract, /الجزء \{page\} من 3/);
  assert.doesNotMatch(contract, /الصفحة \{page\} من 3/);
});

test('claim: long description flows as a block, not one table row', () => {
  assert.match(claim, /تفاصيل الدفعة \/ البيان/);
  assert.match(claim, /المبلغ المستحق \(ر\.س\)/);
  assert.doesNotMatch(claim, /min-w-\[420px\]/);
});

test('sidebar never prints', () => {
  assert.match(sidebar, /no-print print:hidden/);
});
