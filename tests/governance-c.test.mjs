// Track C governance behavior tests: cache policy, lazy view->context
// mapping, paging, and error-report sanitization. These test behavior of
// the pure modules, not source text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheScope, scopedCacheKey, writeScopedCache, clearScopedCaches, MAX_CACHE_CHARS } from '../lib/cachePolicy.mjs';
import { contextsForViews, viewFromSearch, isValidView, VIEW_CONTEXTS } from '../lib/viewData.mjs';
import { pageSlice, LIST_PAGE_SIZE } from '../lib/paging.mjs';
import { buildErrorReport, sanitizeErrorText } from '../lib/errorReportPayload.mjs';

const fakeStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key: i => [...map.keys()][i] ?? null,
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    map,
  };
};

test('cache scope is company:user and maintenance is never cached', () => {
  assert.equal(cacheScope('co1', 'u1'), 'co1:u1');
  assert.equal(cacheScope(null, 'u1'), undefined);
  assert.equal(scopedCacheKey('jilco_customers', 'co1:u1'), 'jilco_customers::co1:u1');
  assert.equal(scopedCacheKey('jilco_maintenance_tickets', 'co1:u1'), null);
  assert.equal(scopedCacheKey('jilco_customers', undefined), null);
});

test('oversize collections are not cached and quota failure never throws', () => {
  const storage = fakeStorage({ 'jilco_customers::co1:u1': '[]' });
  const big = [{ blob: 'x'.repeat(MAX_CACHE_CHARS + 10) }];
  assert.equal(writeScopedCache(storage, 'jilco_customers::co1:u1', big), false);
  assert.equal(storage.getItem('jilco_customers::co1:u1'), null);
  const full = { setItem() { throw new Error('QuotaExceeded'); }, removeItem() {} };
  assert.equal(writeScopedCache(full, 'k', [{ id: 1 }]), false);
  assert.equal(writeScopedCache(storage, 'k', [{ id: 1 }]), true);
  assert.equal(storage.getItem('k'), '[{"id":1}]');
});

test('logout cache clearing removes only the current scope', () => {
  const storage = fakeStorage({
    'jilco_customers::co1:u1': '[]', 'jilco_specs_db::co1:u1': '{}',
    'jilco_customers::co1:u2': '[]', 'unrelated': 'x',
  });
  assert.equal(clearScopedCaches(storage, 'co1:u1'), 2);
  assert.equal(storage.getItem('jilco_customers::co1:u2'), '[]');
  assert.equal(storage.getItem('unrelated'), 'x');
});

test('dashboard activates only sales+project; HR stays unloaded', () => {
  const needed = contextsForViews(['dashboard']);
  assert.deepEqual([...needed].sort(), ['project', 'sales']);
  assert.equal(needed.has('hr'), false);
  assert.equal(needed.has('subcontract'), false);
});

test('visited views accumulate contexts and unknown views add nothing', () => {
  const needed = contextsForViews(['dashboard', 'hr', 'nonsense']);
  assert.ok(needed.has('hr') && needed.has('manager') && needed.has('sales'));
  for (const view of Object.keys(VIEW_CONTEXTS)) assert.ok(isValidView(view), view);
  assert.equal(isValidView('admin'), false);
});

test('viewFromSearch honors ?view= and maintenance asset links', () => {
  assert.equal(viewFromSearch('?view=invoices'), 'invoices');
  assert.equal(viewFromSearch('?view=bogus'), 'dashboard');
  assert.equal(viewFromSearch(''), 'dashboard');
  assert.equal(viewFromSearch('?maintenanceAsset=abc'), 'maintenance');
});

test('pageSlice pages and clamps out-of-range pages', () => {
  const items = Array.from({ length: 60 }, (_, i) => i);
  assert.equal(pageSlice(items, 1).length, LIST_PAGE_SIZE);
  assert.deepEqual(pageSlice(items, 3), items.slice(50));
  assert.deepEqual(pageSlice(items, 99), items.slice(50));
  assert.deepEqual(pageSlice([], 5), []);
  assert.deepEqual(pageSlice(null, 1), []);
});

test('error reports are sanitized of emails, phones, tokens and long numbers', () => {
  const report = buildErrorReport({
    context: 'test',
    error: new Error('failed for user@example.com phone 0551234567 id 1234567890123 token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature'),
    view: 'invoices', version: '1.0.0', at: '2027-01-02T00:00:00Z',
  });
  assert.ok(!report.message.includes('user@example.com'));
  assert.ok(!report.message.includes('0551234567'));
  assert.ok(!report.message.includes('1234567890123'));
  assert.ok(!report.message.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.equal(report.view, 'invoices');
  assert.equal(sanitizeErrorText('x'.repeat(900)).length, 500);
});
