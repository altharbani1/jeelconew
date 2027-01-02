// The three tests/*.cjs scripts drive a real browser via Puppeteer, which
// is deliberately not a project dependency (C-11). They are excluded from
// test:all; this entry point explains how to run them instead of failing
// with a bare module-not-found.
import { existsSync } from 'node:fs';
if (!existsSync(new URL('../node_modules/puppeteer', import.meta.url))) {
  console.error('Browser tests need Puppeteer, which is not installed by design.');
  console.error('Run them manually with: npm i --no-save puppeteer && node tests/technician-mobile.cjs');
  process.exit(2);
}
console.log('Puppeteer present: run tests/technician-*.cjs individually against a test environment.');
