import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {
  fetchAllKeysetPages, fetchAllRangePages, createKeyedQueue,
  RecordConflictError, isRecordConflict, safeLabel,
} from '../lib/syncGuards.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('keyset paging loads past the 1000-row cap without truncation', async () => {
  const all = Array.from({ length: 2350 }, (_, i) => ({ id: String(i).padStart(6, '0') }));
  const rows = await fetchAllKeysetPages(async (cursor, pageSize) => {
    const start = cursor === undefined ? 0 : all.findIndex(r => r.id === cursor) + 1;
    return all.slice(start, start + pageSize);
  }, { pageSize: 500, cursorOf: r => r.id });
  assert.equal(rows.length, 2350);
  assert.equal(rows[2349].id, '002349');
});

test('keyset paging aborts on a non-advancing cursor instead of looping', async () => {
  await assert.rejects(
    fetchAllKeysetPages(async () => [{ id: 'x' }, { id: 'x' }], { pageSize: 2, cursorOf: r => r.id }),
    /did not advance|exceeded/,
  );
});

test('range paging loads every page and stops on a short page', async () => {
  const all = Array.from({ length: 1201 }, (_, i) => i);
  const rows = await fetchAllRangePages(async (from, to) => all.slice(from, to + 1), { pageSize: 500 });
  assert.equal(rows.length, 1201);
});

test('keyed queue serialises same-record saves, parallelises others', async () => {
  const queue = createKeyedQueue();
  const order = [];
  const slow = queue.run('a', async () => { await new Promise(r => setTimeout(r, 30)); order.push('a1'); });
  const second = queue.run('a', async () => { order.push('a2'); });
  const other = queue.run('b', async () => { order.push('b1'); });
  await Promise.all([slow, second, other]);
  assert.deepEqual(order, ['b1', 'a1', 'a2']);
});

test('conflict error carries an Arabic user message; safeLabel never throws', () => {
  const error = new RecordConflictError('jilco_claims_archive', 'r1');
  assert.equal(isRecordConflict(error), true);
  assert.match(error.message, /تعارض حفظ/);
  assert.deepEqual(safeLabel({ new: { label: 'جديد', tone: 'in' } }, 'active'),
    { label: 'active', tone: 'neutral' });
  assert.equal(safeLabel({ a: 'أ' }, 'zzz', 'غير معروف'), 'غير معروف');
});

// --- useCloudSync behaviour with a mocked cloud ---------------------------
const guards = await import('../lib/syncGuards.mjs');
const localDataCleanup = await import('../lib/localDataCleanup.mjs');
const cachePolicy = await import('../lib/cachePolicy.mjs');
function loadHook(cloud) {
  const source = read('../lib/useCloudSync.ts');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const effects = [];
  const cache = new Map();
  const alerts = [];
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    exports: module.exports,
    require: (name) => name === 'react'
      ? { useState: (init) => [init, () => {}], useRef: (current) => ({ current }), useCallback: (fn) => fn, useEffect: (effect) => effects.push(effect) }
      : name.includes('syncGuards') ? guards : name.includes('cachePolicy') ? cachePolicy
      : name.includes('localDataCleanup') ? localDataCleanup : { cloudService: cloud },
    localStorage: {
      getItem: (key) => cache.get(key) ?? null,
      setItem: (key, value) => cache.set(key, value),
      removeItem: (key) => cache.delete(key),
    },
    window: { addEventListener() {}, removeEventListener() {}, alert: (m) => alerts.push(m) },
    console,
  });
  return { useCloudSync: module.exports.useCloudSync, effects, alerts };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('two sessions: stale save conflicts, alerts, and realtime value wins', async () => {
  let realtimeCallback;
  const saveArgs = [];
  let cloudAmount = 100;
  const cloud = {
    loadCollection: async () => [{ record_id: 'r1', data: { id: 'r1', amount: cloudAmount }, updated_at: '2027-01-01T00:00:00.000Z' }],
    subscribeToCollection: (collection, cb) => { realtimeCallback = cb; return () => {}; },
    saveRecord: async (...args) => {
      saveArgs.push(args);
      // Another session saves 200 while our optimistic save is in flight.
      cloudAmount = 200;
      realtimeCallback({ eventType: 'UPDATE', new: { record_id: 'r1', data: { id: 'r1', amount: 200 }, updated_at: '2027-01-01T00:01:00.000Z' } });
      throw new guards.RecordConflictError('jilco_claims_archive', 'r1');
    },
    deleteRecord: async () => true,
  };
  const { useCloudSync, effects, alerts } = loadHook(cloud);
  let state = [];
  const hook = useCloudSync(
    [{ collection: 'jilco_claims_archive', stateSetter: (fn) => { state = typeof fn === 'function' ? fn(state) : fn; } }],
    'account-a',
  );
  const cleanups = effects.map(effect => effect());
  await flush(); await flush();
  assert.equal(state[0].amount, 100);

  const saved = await hook.saveRecord('jilco_claims_archive', 'r1', { id: 'r1', amount: 150 });
  assert.equal(saved, false);
  // Expected version from load was passed to the conditional save.
  assert.equal(saveArgs[0][5], '2027-01-01T00:00:00.000Z');
  // User was told, and the other session's 200 is what the list now shows.
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /تعارض حفظ/);
  await flush(); await flush();
  assert.equal(state.find(r => r.id === 'r1').amount, 200);
  cleanups.forEach(cleanup => cleanup?.());
});

test('same-session double save is serialised with a fresh version', async () => {
  const seenVersions = [];
  let version = '2027-01-01T00:00:00.000Z';
  const cloud = {
    loadCollection: async () => [{ record_id: 'r1', data: { id: 'r1', amount: 100 }, updated_at: version }],
    subscribeToCollection: () => () => {},
    saveRecord: async (collection, id, data, _prev, _stored, expected, onVersion) => {
      seenVersions.push(expected);
      await new Promise(r => setTimeout(r, 10));
      version = `2027-01-01T00:00:0${seenVersions.length}.000Z`;
      onVersion(version);
      return true;
    },
    deleteRecord: async () => true,
  };
  const { useCloudSync, effects } = loadHook(cloud);
  let state = [];
  const hook = useCloudSync(
    [{ collection: 'jilco_claims_archive', stateSetter: (fn) => { state = typeof fn === 'function' ? fn(state) : fn; } }],
    'account-a',
  );
  const cleanups = effects.map(effect => effect());
  await flush(); await flush();
  const [first, second] = await Promise.all([
    hook.saveRecord('jilco_claims_archive', 'r1', { id: 'r1', amount: 150 }),
    hook.saveRecord('jilco_claims_archive', 'r1', { id: 'r1', amount: 175 }),
  ]);
  assert.equal(first, true);
  assert.equal(second, true);
  assert.deepEqual(seenVersions, ['2027-01-01T00:00:00.000Z', '2027-01-01T00:00:01.000Z']);
  assert.equal(state.find(r => r.id === 'r1').amount, 175);
  cleanups.forEach(cleanup => cleanup?.());
});

// --- static guards ---------------------------------------------------------
test('screens are wrapped in an error boundary with Arabic retry', () => {
  const app = read('../App.tsx');
  assert.match(app, /<ErrorBoundary resetKey=\{currentView\}>/);
  const boundary = read('../components/ErrorBoundary.tsx');
  assert.match(boundary, /إعادة عرض القسم/);
  assert.match(boundary, /getDerivedStateFromError/);
  const customers = read('../components/CustomerModule.tsx');
  assert.match(customers, /statusMeta\(customer\.status\)/);
  assert.doesNotMatch(customers, /STATUS_LABELS\[customer\.status\]\.tone/);
});

test('index.html has no importmap or external font; quote print width is pinned', () => {
  const index = read('../index.html');
  assert.doesNotMatch(index, /importmap/);
  assert.doesNotMatch(index, /fonts\.googleapis/);
  assert.match(index, /#printable-area\.quote-print-document \{\s*width: auto !important;/);
  assert.match(index, /body:has\(#printable-area:is\(\.jf-print-doc,\.jf-print-doc-landscape\)\)/);
});

test('large lists page their rendered rows at 25', () => {
  for (const file of ['CustomerModule', 'InvoiceModule', 'ContractModule', 'FinancialClaimModule',
    'PurchaseModule', 'InventoryModule', 'HRModule']) {
    const source = read(`../components/${file}.tsx`);
    assert.match(source, /pageSlice<any>\(/, file);
    assert.match(source, /<ListPager /, file);
  }
  assert.match(read('../components/projects/ProjectPortfolio.tsx'), /pageSlice<any>\(visible, listPage\)/);
});

test('saved receipt snapshot normalises amount-in-words; period notices exist', () => {
  const receipt = read('../components/ReceiptModule.tsx');
  assert.match(receipt, /snapshotOf\(currentReceipt\) !== savedSnapshot/);
  assert.match(receipt, /outsidePeriod/);
  assert.match(read('../components/ExpenseModule.tsx'), /outsidePeriod/);
  assert.match(read('../components/FinancialReportModule.tsx'), /الشهر الحالي فقط/);
});
