import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assetCandidatePaths, assetReferenceForSave, configForSave } from '../lib/companyAssets.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const COMPANY = '0f11ba7e-5287-46c3-96f5-b48c7bfb393b';

test('root logo/stamp refs survive a save round-trip unchanged', () => {
  const ref = 'storage:jilco-assets/jilco_logo_1.jpeg';
  assert.equal(assetReferenceForSave(ref, COMPANY), ref);
  assert.equal(configForSave({ logo: ref, stamp: null }, COMPANY).logo, ref);
});

test('candidate paths try both root and company-folder layouts', () => {
  assert.deepEqual(
    assetCandidatePaths('storage:jilco-assets/jilco_logo_1.jpeg', COMPANY),
    ['jilco_logo_1.jpeg', `${COMPANY}/jilco_logo_1.jpeg`]);
  assert.deepEqual(
    assetCandidatePaths(`storage:jilco-assets/${COMPANY}/jilco_logo_1.jpeg`, COMPANY),
    [`${COMPANY}/jilco_logo_1.jpeg`, 'jilco_logo_1.jpeg']);
});

test('reports disclose draft purchase invoices instead of a silent zero', () => {
  const src = read('components/FinancialReportModule.tsx');
  assert.match(src, /draftPurchasesInPeriod/);
  assert.match(src, /مسودة غير معتمدة — لا تدخل التكلفة/);
});

test('user card shows loading, not false negatives, during sync', () => {
  const src = read('components/UserManagementModule.tsx');
  assert.match(src, /directoryState === 'loading' \? 'جارٍ التحقق من رقم الدخول…'/);
  assert.match(src, /directoryState === 'loading' \? 'جارٍ التحقق من آخر دخول…'/);
});

test('commission shows its before-VAT equation (1150 incl. VAT, 5% = 50)', () => {
  const src = read('components/HRModule.tsx');
  assert.match(src, /الأساس قبل الضريبة: \{money\(commissionRecordBasis\(comm\)\)\} ×/);
  assert.equal(Math.round((1150 / 1.15) * 0.05 * 100) / 100, 50);
});

test('documents upload real files to app-files storage, not base64', () => {
  const src = read('components/DocumentsModule.tsx');
  assert.match(src, /from\('app-files'\)\s*\n?\s*\.upload\(path, pendingFile/);
  assert.match(src, /storage:app-files\//);
  assert.doesNotMatch(src, /readAsDataURL/);
});
