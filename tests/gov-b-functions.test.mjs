// Governance track B function/unit/static tests (B-04..B-21 client side).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encryptBackup, decryptBackup, isEncryptedBackup, sha256Hex } from '../lib/backupCrypto.mjs';
import { isSensitiveCollection, isCompanyDataKey, clearLocalCompanyData } from '../lib/localDataCleanup.mjs';
import { handleDocumentSend, decodePdfBase64 } from '../netlify/functions/whatsapp-document.mjs';
import { handleGeminiSpec } from '../netlify/functions/gemini-spec.mjs';
import { clientIp } from '../netlify/functions/auth-otp.mjs';

const read = rel => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const res = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
const uid = '11111111-1111-4111-8111-111111111111';
const cid = '33333333-3333-4333-8333-333333333333';
const headers = { authorization: 'Bearer t', origin: 'https://jeelconew.netlify.app', host: 'jeelconew.netlify.app' };

test('B-04 backup encryption round-trip, checksum, weak passphrase rejected', async () => {
  const plain = JSON.stringify({ jilco_customers: '[]' });
  const cipher = await encryptBackup(plain, 'passphrase-1234');
  assert.ok(isEncryptedBackup(cipher));
  assert.ok(!cipher.includes('jilco_customers'));
  assert.equal(await decryptBackup(cipher, 'passphrase-1234'), plain);
  await assert.rejects(decryptBackup(cipher, 'wrong-passphrase-1'));
  await assert.rejects(encryptBackup(plain, 'short'));
  assert.match(await sha256Hex(plain), /^[0-9a-f]{64}$/);
  const dash = read('components/Dashboard.tsx');
  assert.ok(dash.includes('handleCreateBackup') && dash.includes("currentUser?.role === 'admin'"));
  assert.ok(fs.existsSync(new URL('../scripts/backup-supabase.sh', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../scripts/restore-drill.sh', import.meta.url)));
});

test('B-12 sensitive collections never cached; logout clears company data', () => {
  for (const c of ['jilco_hr_employees', 'jilco_bank_accounts', 'jilco_approvals',
    'jilco_expenses_archive', 'jilco_claims_archive', 'jilco_purchase_invoices']) {
    assert.ok(isSensitiveCollection(c), c);
  }
  assert.ok(!isSensitiveCollection('jilco_quotes_archive'));
  assert.ok(isCompanyDataKey('jilco_customers::scope'));
  assert.ok(!isCompanyDataKey('jilco_lang'));
  const store = new Map([['jilco_customers::s', 'x'], ['jilco_lang', 'ar'], ['other', 'y']]);
  clearLocalCompanyData({
    get length() { return store.size; },
    key: i => [...store.keys()][i],
    removeItem: k => store.delete(k),
  });
  assert.deepEqual([...store.keys()].sort(), ['jilco_lang', 'other']);
  assert.ok(read('lib/useCloudSync.ts').includes('isSensitiveCollection'));
  assert.ok(read('contexts/AuthContext.tsx').includes('clearLocalCompanyData'));
  assert.ok(!read('contexts/AuthContext.tsx').includes("setItem('jilco_current_session'"));
});

test('B-06 Gemini server-only: no key in client bundle config', async () => {
  assert.ok(!read('vite.config.ts').includes('GEMINI_API_KEY'));
  assert.ok(!read('services/geminiService.ts').includes('@google/genai'));
  assert.ok(read('services/geminiService.ts').includes('/.netlify/functions/gemini-spec'));
  const env = { SUPABASE_URL: 'https://finance.example', SUPABASE_SERVICE_ROLE_KEY_GEMINI: 'sb_secret_x', GEMINI_API_KEY: 'g-key' };
  let geminiCalls = 0;
  const fetchFn = async url => {
    const u = String(url);
    if (u.includes('generativelanguage')) { geminiCalls++; return res(200, { candidates: [{ content: { parts: [{ text: 'مواصفة' }] } }] }); }
    if (u.endsWith('/auth/v1/user')) return res(200, { id: uid });
    if (u.includes('app_users')) return res(200, [{ id: uid, company_id: cid, role: 'accountant', status: 'active', custom_permissions: null }]);
    return res(200, true);
  };
  const denied = await handleGeminiSpec({ input: { prompt: 'مصعد' }, headers, env, fetchFn });
  assert.equal(denied.statusCode, 403);
  assert.equal(geminiCalls, 0);
});

test('B-07 WhatsApp fail-closed paths', async () => {
  const env = { SUPABASE_URL: 'https://finance.example', SUPABASE_SERVICE_ROLE_KEY_WHATSAPP: 'sb_secret_x', WHATSAPP_ACCESS_TOKEN_FINANCE: 'wa', WHATSAPP_PHONE_NUMBER_ID: '123' };
  const pdfBase64 = Buffer.from('%PDF-1.4 x\n%%EOF').toString('base64');
  const base = { phone: '0500000001', customerName: 'عميل', documentLabel: 'عرض السعر', documentNumber: 'QT-1', fileName: 'a.pdf', pdfBase64, documentKind: 'saved', idempotencyKey: 'key-000000000001' };
  assert.equal(decodePdfBase64(Buffer.from('%PDF-1.4 no eof').toString('base64')), null, 'PDF without EOF rejected');
  let graph = 0;
  const mk = verifyStatus => async url => {
    const u = String(url);
    if (u.includes('graph.facebook')) graph++;
    if (u.endsWith('/auth/v1/user')) return res(200, { id: uid });
    if (u.includes('app_users')) return res(200, [{ id: uid, company_id: cid, role: 'admin', status: 'active', custom_permissions: null }]);
    if (u.includes('/invoices?') || u.includes('/quotes?')) return res(verifyStatus, verifyStatus === 200 ? [] : {});
    return res(500, {});
  };
  const missing = await handleDocumentSend({ input: { ...base, documentNumber: '-' }, headers, env, fetchFn: mk(200) });
  assert.equal(missing.statusCode, 422, 'unsaved document rejected');
  const infra = await handleDocumentSend({ input: base, headers, env, fetchFn: mk(500) });
  assert.equal(infra.statusCode, 503, 'verification error fail-closed');
  const report = await handleDocumentSend({
    input: { ...base, documentKind: 'report', documentLabel: 'تقرير غير معروف' },
    headers, env, fetchFn: mk(200),
  });
  assert.equal(report.statusCode, 422, 'unknown report rejected');
  assert.equal(graph, 0, 'no Meta call on any rejection');
});

test('B-08/B-16/B-17/B-21 config, headers, CI, hygiene', () => {
  const toml = read('netlify.toml');
  assert.ok(!toml.includes('sb_secret_'), 'no secret key committed'); // publishable key stays until moved to Netlify env (operational)
  for (const h of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy']) {
    assert.ok(toml.includes(h), h);
  }
  const cfg = read('supabase/config.toml');
  assert.ok(cfg.includes('minimum_password_length = 12'));
  assert.ok(cfg.includes('password_requirements = "letters_digits"'));
  assert.ok(cfg.includes('secure_password_change = true'));
  assert.ok(fs.existsSync(new URL('../.github/workflows/ci.yml', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../supabase/archive/README.md', import.meta.url)));
  assert.ok(!fs.existsSync(new URL('../ts_errors.txt', import.meta.url)));
  const mig = read('supabase/migrations/20261231070000_finance_phone_otp_login.sql');
  assert.ok(!/'9665[0-9]{8}'/.test(mig), 'no personal phone in migration');
  const doc = read('docs/GOVERNANCE_TRACK_B.md');
  for (let i = 1; i <= 21; i++) assert.ok(doc.includes(`B-${String(i).padStart(2, '0')}`), `doc B-${i}`);
});

test('B-09 OTP IP spoofing ignored; timing + session confirm wired', () => {
  assert.equal(clientIp({ 'x-forwarded-for': '1.2.3.4' }, {}), '');
  assert.equal(clientIp({ 'x-nf-client-connection-ip': '5.6.7.8', 'x-forwarded-for': '1.2.3.4' }, {}), '5.6.7.8');
  const otp = read('netlify/functions/auth-otp.mjs');
  assert.ok(otp.includes('OTP_MIN_RESPONSE_MS'));
  assert.ok(otp.includes('confirmSession'));
  assert.ok(otp.includes('OTP_REQUIRE_ADMIN_MFA'));
});

test('B-10 user-admin hardening present', () => {
  const fn = read('supabase/functions/user-admin/index.ts');
  for (const needle of ['USER_ADMIN_ALLOWED_ORIGINS', 'hard_delete', 'activity_log', 'view_activity_log']) {
    assert.ok(fn.includes(needle), needle);
  }
  assert.ok(!fn.includes("Access-Control-Allow-Origin': '*'"));
});

test('B-11/B-14/B-20 storage signed URLs, conditional writes, single role source', () => {
  const cloud = read('services/cloudService.ts');
  assert.ok(cloud.includes('createSignedUrl'));
  assert.ok(!cloud.includes('getPublicUrl'));
  assert.ok(cloud.includes('saveRecordWithCurrentVersion'));
  assert.ok(cloud.includes('expectedVersion'));
  assert.ok(!read('contexts/SupabaseAuthContext.tsx').includes('user_roles'));
  assert.ok(!read('services/supabaseClient.ts').includes('testConnection'));
  assert.ok(!fs.existsSync(new URL('../src/lib/supabase.ts', import.meta.url)));
});
