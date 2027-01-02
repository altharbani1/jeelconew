import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const mig = readFileSync(new URL('../supabase/migrations/20270102131000_relational_optimistic_locking.sql', import.meta.url), 'utf8');
const svc = readFileSync(new URL('../services/cloudService.ts', import.meta.url), 'utf8');
const portal = readFileSync(new URL('../public/portal/index.html', import.meta.url), 'utf8');
test('relational tables get version stamps and bump trigger', () => {
  for (const t of ['customers','quotes','contracts','invoices','receipts']) assert.ok(mig.includes(`'${t}'`), t);
  assert.match(mig, /bump_relational_updated_at/);
  assert.match(mig, /__expected_updated_at/);
  assert.match(mig, /errcode = '40001'/);
});
test('client writes conditionally and surfaces conflicts', () => {
  assert.match(svc, /relationalVersionedWrite\('customers'/);
  assert.match(svc, /relationalVersionedWrite\(cfg\.table/);
  assert.match(svc, /__expected_new/);
  assert.match(svc, /saveQuoteError\?\.code === '40001'/);
});
test('portal font is local, no external requests', () => {
  assert.doesNotMatch(portal, /googleapis|gstatic/);
  // Embedded font: the GitHub connector snapshot cannot push binary
  // woff2 files, so the cacheable-file split (C-05) is deferred.
  assert.match(portal, /data:font\/woff2;base64/);
});
