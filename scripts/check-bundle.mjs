// Bundle budget (C-05): fail CI when a chunk or the whole dist grows past
// the agreed ceiling, instead of letting dependencies creep in silently.
// Budgets are set from the measured 2027-01-02 build with headroom; raise
// them only in a reviewed change that explains the growth.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BUDGETS = {
  maxJsChunkBytes: 700_000,      // largest single JS chunk (jspdf/html2canvas are lazy)
  maxCssBytes: 120_000,
  maxPortalHtmlBytes: 100_000,   // Cairo font embedded (GitHub App cannot push binary font files)
  maxDistBytes: 4_500_000,
};
const dist = new URL('../dist', import.meta.url).pathname;
let total = 0; const failures = [];
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
for (const file of walk(dist)) {
  const size = statSync(file).size; total += size;
  const rel = file.slice(dist.length + 1);
  if (rel.endsWith('.js') && size > BUDGETS.maxJsChunkBytes)
    failures.push(`${rel}: ${size} > ${BUDGETS.maxJsChunkBytes} bytes`);
  if (rel.endsWith('.css') && size > BUDGETS.maxCssBytes)
    failures.push(`${rel}: ${size} > ${BUDGETS.maxCssBytes} bytes`);
  if (rel === 'portal/index.html' && size > BUDGETS.maxPortalHtmlBytes)
    failures.push(`${rel}: ${size} > ${BUDGETS.maxPortalHtmlBytes} bytes`);
}
if (total > BUDGETS.maxDistBytes) failures.push(`dist total: ${total} > ${BUDGETS.maxDistBytes} bytes`);
console.log(`bundle: dist=${total} bytes`);
if (failures.length) { console.error('Bundle budget exceeded:\n' + failures.join('\n')); process.exit(1); }
console.log('bundle budget OK');
