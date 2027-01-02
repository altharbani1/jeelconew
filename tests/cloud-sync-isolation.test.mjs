import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as syncGuards from '../lib/syncGuards.mjs';
import * as localDataCleanup from '../lib/localDataCleanup.mjs';
import * as cachePolicy from '../lib/cachePolicy.mjs';

const source = readFileSync(new URL('../lib/useCloudSync.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const flush = () => new Promise(resolve => setImmediate(resolve));

async function run(scope, rows, enabled = true) {
  const effects = [];
  const cache = new Map([
    ['jilco_customers', JSON.stringify([{ id: 'old-other-account' }])],
    ['jilco_customers::account-a', JSON.stringify([{ id: 'account-a-only' }])],
  ]);
  const states = [];
  let calls = 0;
  const cloud = {
    loadCollection: async () => { calls++; return rows; },
    subscribeToCollection: () => () => {},
    deleteRecord: () => { throw new Error('Read attempted to delete data'); },
    saveRecord: () => { throw new Error('Read attempted to rewrite data'); },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    exports: module.exports,
    require: name => name === 'react'
      ? { useState: () => ['idle', () => {}], useRef: current => ({ current }), useCallback: fn => fn, useEffect: effect => effects.push(effect) }
      : name.includes('syncGuards') ? syncGuards : name.includes('cachePolicy') ? cachePolicy
      : name.includes('localDataCleanup') ? localDataCleanup : { cloudService: cloud },
    localStorage: { getItem: key => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value) },
    window: { addEventListener() {}, removeEventListener() {} },
    console,
  });
  module.exports.useCloudSync([{ collection: 'jilco_customers', stateSetter: value => states.push(value) }], scope, { enabled });
  const cleanups = effects.map(effect => effect());
  await flush();
  cleanups.forEach(cleanup => cleanup?.());
  return { cache, states, calls };
}

// Lazy activation (C-02): a disabled context loads nothing and opens no
// realtime channel, even for a signed-in user.
const disabled = await run('company-a:account-a', [{ record_id: 'x', data: { id: 'x' } }], false);
assert.equal(disabled.calls, 0);
const signedOut = await run(undefined, []);
assert.equal(signedOut.calls, 0);
assert.equal(signedOut.states.length, 1);
const empty = await run('account-b', []);
assert.equal(empty.cache.get('jilco_customers::account-b'), '[]');
assert.equal(empty.states.some(state => state.some?.(row => row.id === 'old-other-account' || row.id === 'account-a-only')), false);
const loaded = await run('account-b', [{ record_id: 'legacy-key', data: { id: 'different-id', fullName: 'Customer' } }]);
assert.equal(JSON.parse(loaded.cache.get('jilco_customers::account-b'))[0].id, 'different-id');
console.log('PASS signed-out loading, tenant cache isolation, authoritative empty response and read-only loading');
