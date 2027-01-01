import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/20270102100000_manager_dashboard.sql', import.meta.url), 'utf8');

test('manager migration is additive and guards manager collections', () => {
  assert.match(sql, /add column if not exists bank_account_id/);
  assert.match(sql, /manager_collections_isolation/);
  assert.match(sql, /can_access_manager_collection/);
  assert.match(sql, /view_manager_dashboard/);
  assert.match(sql, /Approval decisions are immutable/);
  assert.match(sql, /Approval decisions cannot be deleted/);
  assert.match(sql, /guard_receipt_bank_account/);
  assert.doesNotMatch(sql, /drop table|delete from public\.(?!jilco_realtime_data)/i);
});
