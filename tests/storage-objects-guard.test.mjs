import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// Renaming/deleting storage.objects rows with plain SQL moves metadata
// only and orphans the physical file (signed URLs sign, downloads 404).
// Object moves must go through the Storage API. The one historical
// exception is the repair migration that realigns rows back to their
// physical keys.
const ALLOWED = new Set(['20270102200000_realign_company_assets.sql']);

test('migrations never update/delete storage.objects directly', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const offenders = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
    if (ALLOWED.has(file)) continue;
    const sql = readFileSync(new URL(file, dir), 'utf8')
      .replace(/--.*$/gm, '');
    if (/\b(update|delete\s+from)\s+storage\.objects\b/i.test(sql)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});
