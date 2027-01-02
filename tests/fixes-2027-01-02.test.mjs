import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  linkedContractClaims, contractClaimTotals, findLinkedContract, normalizeLinkKey,
} from '../lib/contracts.mjs';
import { mergeActivityLogs, resolveAssetValue } from '../lib/companyAssets.mjs';
import { endOfServiceSummary } from '../lib/managerDashboard.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- Claim <-> contract linking -------------------------------------------
test('claims link by normalized id/number across wrapped legacy shapes', () => {
  const contract = { id: 'FA-453', data: { id: 'FA-453', number: 'FA-453', totalValue: 176000 } };
  const claims = [
    { id: 'c1', contractNumber: ' fa-453 ', claimAmount: 100, status: 'pending' },
    { data: { id: 'c2', contractId: 'FA-453', claimAmount: 50, status: 'paid' } },
    { id: 'c3', contractId: 'FA-999', claimAmount: 999, status: 'pending' },
    { id: 'c4', claimAmount: 221792, status: 'pending' }, // unlinked legacy: stays unlinked
    { id: 'c5', contractNumber: 'FA-453', claimAmount: 10, status: 'cancelled' },
  ];
  const linked = linkedContractClaims(claims, contract);
  assert.deepEqual(linked.map(c => c.id), ['c1', 'c2']);
  const totals = contractClaimTotals(claims, contract.data);
  assert.equal(totals.claimedAmount, 150);
  assert.equal(totals.paidAmount, 50);
});

test('claims link through an explicit project chain only', () => {
  const contract = { id: 'uuid-1', number: 'FA-500' };
  const projects = [{ id: 'PRJ-1', contractNumber: 'fa-500' }, { id: 'PRJ-2', contractId: 'other' }];
  const claims = [
    { id: 'c1', projectId: 'PRJ-1', claimAmount: 10, status: 'pending' },
    { id: 'c2', projectId: 'PRJ-2', claimAmount: 20, status: 'pending' },
    { id: 'c3', projectId: 'PRJ-missing', claimAmount: 30, status: 'pending' },
  ];
  assert.deepEqual(linkedContractClaims(claims, contract, projects).map(c => c.id), ['c1']);
});

test('findLinkedContract resolves commission references by id then number', () => {
  const contracts = [{ id: 'uuid-1', data: { number: 'FA-453' } }];
  assert.equal(findLinkedContract(contracts, { contractId: 'uuid-1' })?.id, 'uuid-1');
  assert.equal(findLinkedContract(contracts, { contractNumber: ' fa-453' })?.id, 'uuid-1');
  assert.equal(findLinkedContract(contracts, { contractNumber: 'FA-1' }), undefined);
  assert.equal(normalizeLinkKey(' fa - 453 '), 'FA-453');
});

test('claims load for contract viewers too', () => {
  const ctx = read('contexts/ProjectContext.tsx');
  assert.match(ctx, /jilco_claims_archive.*view_contracts/);
});

// --- Activity log ----------------------------------------------------------
test('merge keeps local activity when the server list is empty', () => {
  const local = [{ id: 'l1', userId: 'u', action: 'دخول', details: '', timestamp: '2027-01-02T03:19:00Z' }];
  assert.equal(mergeActivityLogs([], local).length, 1);
  assert.equal(mergeActivityLogs(local, local).length, 1);
});

test('activity screen surfaces server errors instead of silent zero', () => {
  const mod = read('components/ActivityLogModule.tsx');
  assert.match(mod, /loadError/);
  assert.match(mod, /إعادة المحاولة/);
  const logger = read('services/loggerService.ts');
  assert.match(logger, /get_activity_log/);
  assert.match(logger, /error: error\?\.message/);
});

// --- Logo/stamp ------------------------------------------------------------
test('durable storage ref resolves through signing, ref preserved on failure', async () => {
  const ok = await resolveAssetValue('storage:jilco-assets/co/logo.jpeg', 'co',
    async path => `https://example.test/${path}?sig=1`);
  assert.match(ok.url, /logo\.jpeg/);
  const failed = await resolveAssetValue('storage:jilco-assets/co/logo.jpeg', 'co', async () => null);
  assert.equal(failed.url, null);
  assert.equal(failed.ref, 'storage:jilco-assets/co/logo.jpeg');
});

test('print modules never let the legacy cache override resolved config', () => {
  for (const file of ['ReceiptModule', 'FinancialClaimModule', 'InvoiceModule',
    'ExpenseModule', 'CustomerModule', 'PurchaseModule']) {
    const src = read(`components/${file}.tsx`);
    assert.doesNotMatch(src, /jilco_quote_data/, `${file} still reads legacy config cache`);
  }
});

test('company profile retries a preview when a fresh URL arrives', () => {
  const src = read('components/CompanyProfileModule.tsx');
  assert.match(src, /setBrokenImages\(new Set\(\)\)/);
  assert.match(src, /reloadConfig/);
  const ctx = read('contexts/DataContext.tsx');
  assert.match(ctx, /\[identity\]/);
  assert.match(ctx, /resolveConfigImages\(cachedConfig\)/);
});

// --- Numbering -------------------------------------------------------------
test('quote/contract/project numbering reserves server-side first', () => {
  assert.match(read('components/QuoteModule.tsx'), /reserveDocumentNumber\(\s*'quote'/);
  assert.match(read('components/QuoteModule.tsx'), /reserveDocumentNumber\(\s*'contract'/);
  assert.match(read('components/ContractModule.tsx'), /reserveDocumentNumber\(/);
  assert.match(read('components/ProjectModule.tsx'), /reserveDocumentNumber\(\s*'project'/);
});

// --- End of service: monthly run-rate can exceed accrued for new joiners --
test('EOS monthly accrual above accrued is explained by a recent join date', () => {
  const summary = endOfServiceSummary([
    { id: 'a', status: 'active', joinDate: '2026-12-17', basicSalary: 800, housingAllowance: 88000, transportAllowance: 800, otherAllowances: 8800 },
    { id: 'b', status: 'active', joinDate: '2026-08-29', basicSalary: 2100 },
  ], '2027-01-02');
  assert.ok(summary.monthlyAccrual > 4000);
  assert.ok(summary.monthlyAccrual > summary.totalAccrued);
});

// --- Migration -------------------------------------------------------------
test('migration carries the server guards and activity RPC', () => {
  const sql = read('supabase/migrations/20270102190000_activity_quotes_purchases_numbering.sql');
  assert.match(sql, /create or replace function public\.get_activity_log/);
  assert.match(sql, /New quotes must start as draft/);
  assert.match(sql, /Expired quote cannot be sent/);
  assert.match(sql, /Quote item discount exceeds line gross/);
  assert.match(sql, /guard_purchase_json/);
  assert.match(sql, /Supplier payment exceeds the invoice remainder/);
  assert.match(sql, /r\.data->'data'->>'number'/);
  assert.doesNotMatch(sql, /delete from public\.(activity_log|jilco_realtime_data)/i);
});
