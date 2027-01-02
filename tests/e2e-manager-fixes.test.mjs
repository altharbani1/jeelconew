import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeReceivables, computeExpectedCashFlow, collectPendingApprovals,
  buildApprovalRecord, canApproveAmount, approvalAgeHours, inventoryStock,
  riyadhToday, normalizeDigits, DEFAULT_REORDER_LEVEL,
} from '../lib/managerDashboard.mjs';
import { handleDocumentSend } from '../netlify/functions/whatsapp-document.mjs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// --- 1: claim + invoice for one installment are one debt -------------------
test('receivables: explicitly linked claim and invoice are not doubled; equal amount alone is not a link', () => {
  const r = computeReceivables({
    invoices: [{ id: 'i1', number: 'INV-2027-0001', customerName: 'تجربة قبول', grandTotal: 43700, paidAmount: 0, dueDate: '2027-01-15', status: 'pending' }],
    claims: [{ id: 'c1', number: 'FC-2027-001', customerName: 'تجربة قبول', claimAmount: 43700, paidAmount: 0, dueDate: '2027-01-15', status: 'approved', invoiceId: 'i1' }],
  }, '2027-01-02');
  assert.equal(r.total, 43700);
  assert.equal(r.rows.length, 1);
  assert.equal(r.topDebtors[0].amount, 43700);

  // Same customer, same amount, no explicit link: two separate debts.
  const coincidence = computeReceivables({
    invoices: [{ id: 'i1', number: 'INV-1', customerName: 'أ', grandTotal: 43700, paidAmount: 0, dueDate: '2027-01-15', status: 'pending' }],
    claims: [{ id: 'c1', customerName: 'أ', claimAmount: 43700, paidAmount: 0, dueDate: '2027-01-15', status: 'pending' }],
  }, '2027-01-02');
  assert.equal(coincidence.total, 87400);

  const flow = computeExpectedCashFlow({
    invoices: [{ id: 'i1', number: 'INV-1', customerName: 'أ', grandTotal: 43700, dueDate: '2027-01-15', status: 'pending' }],
    claims: [{ id: 'c1', customerName: 'أ', claimAmount: 43700, paidAmount: 0, dueDate: '2027-01-15', status: 'pending', invoiceNumber: 'INV-1' }],
  }, '2027-01-02', 30);
  assert.equal(flow.inflow, 43700);
});

test('receivables: distinct amounts/customers and conflicting projects stay separate', () => {
  const r = computeReceivables({
    invoices: [{ id: 'i1', number: 'INV-1', customerName: 'أ', customerId: 'cu1', projectId: 'p1', grandTotal: 10000, paidAmount: 0, status: 'pending' }],
    claims: [
      { id: 'c1', customerName: 'أ', customerId: 'cu1', projectId: 'p2', claimAmount: 10000, status: 'pending' },
      { id: 'c2', customerName: 'ب', claimAmount: 10000, status: 'pending' },
      { id: 'c3', customerName: 'أ', customerId: 'cu1', claimAmount: 3000, status: 'pending' },
    ],
  }, '2027-01-02');
  assert.equal(r.total, 33000);
});

test('receivables: credit note reduces, debit note increases what is owed', () => {
  const base = {
    invoices: [{ id: 'i1', number: 'INV-1', customerName: 'أ', grandTotal: 11500, paidAmount: 1500, status: 'partial' }],
    claims: [],
  };
  const credit = computeReceivables({
    ...base,
    taxNotes: [{ id: 'n1', number: 'CN-1', kind: 'credit', status: 'issued', originalInvoiceNumber: 'INV-1', grandTotal: 2300 }],
  }, '2027-01-02');
  assert.equal(credit.total, 7700);

  const debit = computeReceivables({
    ...base,
    taxNotes: [{ id: 'n2', number: 'DN-1', kind: 'debit', status: 'issued', originalInvoiceNumber: 'INV-1', grandTotal: 1150, customerName: 'أ' }],
  }, '2027-01-02');
  assert.equal(debit.total, 11150);

  // Draft notes do not count; a debit note on a fully paid invoice revives due.
  const revived = computeReceivables({
    invoices: [{ id: 'i1', number: 'INV-1', customerName: 'أ', grandTotal: 1000, paidAmount: 1000, status: 'paid' }],
    taxNotes: [
      { id: 'n3', kind: 'debit', status: 'issued', originalInvoiceNumber: 'INV-1', grandTotal: 500, customerName: 'أ' },
      { id: 'n4', kind: 'credit', status: 'draft', originalInvoiceNumber: 'INV-1', grandTotal: 500 },
    ],
  }, '2027-01-02');
  assert.equal(revived.total, 500);
});

// --- 2/24: approvals execute, reappear after edit, correct age -------------
test('approvals: edited document returns to inbox after a decision', () => {
  const claim = { id: 'c1', number: 'FC-1', claimAmount: 5000, status: 'pending', date: '2027-01-02' };
  const [item] = collectPendingApprovals({ claims: [claim] }, '2027-01-02T20:00:00Z');
  assert.ok(item);
  const record = buildApprovalRecord(item, 'approved', { id: 'u1', name: 'مدير', role: 'manager' });
  assert.ok(record.documentFingerprint);
  // Unchanged document stays decided.
  assert.equal(collectPendingApprovals({ claims: [claim], approvals: [record] }).length, 0);
  // Edited amount brings it back, flagged as previously decided.
  const edited = { ...claim, claimAmount: 9000 };
  const again = collectPendingApprovals({ claims: [edited], approvals: [record] });
  assert.equal(again.length, 1);
  assert.equal(again[0].previouslyDecided, true);
  assert.equal(again[0].amount, 9000);
});

test('approvals: subcontract certificates and quote item discounts are collected', () => {
  const items = collectPendingApprovals({
    subcontracts: [{
      id: 'sc1', number: 'SUB-1', status: 'active',
      payments: [
        { id: 'pay1', amount: 7000, status: 'pending', date: '2027-01-01' },
        { id: 'pay2', amount: 3000, status: 'pending', engineerApprovedAt: '2027-01-01T00:00:00Z' },
        { id: 'pay3', amount: 1000, status: 'approved' },
      ],
    }],
    quotes: [{
      id: 'q1', details: { number: 'QT-1', status: 'draft', date: '2027-01-01' },
      items: [{ quantity: 2, unitPrice: 1000, discount: 250, total: 1750 }],
    }],
  }, '2027-01-02T00:00:00Z');
  const certs = items.filter(i => i.documentType === 'subcontract_certificate');
  assert.equal(certs.length, 2);
  assert.equal(certs.find(i => i.documentId === 'pay1').meta.stage, 'engineer');
  assert.equal(certs.find(i => i.documentId === 'pay2').meta.stage, 'finance');
  assert.equal(items.find(i => i.documentType === 'quote_discount').amount, 250);
});

test('approval age: date-only request created today is 0 hours, not 23', () => {
  assert.equal(approvalAgeHours('2027-01-02', '2027-01-02T20:00:00Z'), 0);
  assert.equal(approvalAgeHours('2027-01-01', '2027-01-02T20:00:00Z'), 24);
  assert.equal(approvalAgeHours('2026-12-31', '2027-01-02T20:00:00Z'), 48);
  assert.equal(approvalAgeHours('2027-01-02T10:00:00Z', '2027-01-02T13:30:00Z'), 4);
  assert.equal(approvalAgeHours('', '2027-01-02T13:30:00Z'), null);
});

// --- 3/21: limits -----------------------------------------------------------
test('canApproveAmount: zero/negative never bypass for technician/unknown', () => {
  assert.equal(canApproveAmount('technician', 0), false);
  assert.equal(canApproveAmount('sales', 0), false);
  assert.equal(canApproveAmount('unknown-role', 0), false);
  assert.equal(canApproveAmount('', 0), false);
  assert.equal(canApproveAmount('manager', -100), false);
  assert.equal(canApproveAmount('admin', -100), false);
  assert.equal(canApproveAmount('manager', Number.NaN), false);
  // Leave-type zero decisions remain possible for approver roles.
  assert.equal(canApproveAmount('manager', 0), true);
  assert.equal(canApproveAmount('accountant', 0), true);
  assert.equal(canApproveAmount('admin', 0), true);
  assert.equal(canApproveAmount('accountant', 10000), true);
  assert.equal(canApproveAmount('accountant', 10001), false);
  // A tampered/negative stored limit grants nothing.
  assert.equal(canApproveAmount('manager', 1, { limits: { manager: -5 } }), false);
});

test('limits UI/context/SQL are admin-only', () => {
  const dashboard = read('components/ManagerDashboard.tsx');
  assert.match(dashboard, /currentUser\?\.role !== 'admin'/);
  assert.match(dashboard, /ضبط الحدود للمدير العام فقط/);
  const context = read('contexts/ManagerContext.tsx');
  assert.match(context, /APPROVAL_SETTINGS_COLLECTION && cloudUser\?\.role !== 'admin'/);
  const sql = read('supabase/migrations/20270102110000_e2e_fixes_manager.sql');
  assert.match(sql, /jilco_approval_settings' and v_role <> 'admin'/);
  assert.match(sql, /decidedBy must be the caller/);
  assert.match(sql, /exceeds the caller limit/);
});

// --- 2: transitions actually execute in the dashboard -----------------------
test('dashboard decide executes document transitions before recording', () => {
  const dashboard = read('components/ManagerDashboard.tsx');
  for (const marker of [
    "status: 'approved', approvedAt: now", // purchase/claim
    'approvePurchaseWithStock', // A-02 shared purchase stock-in
    'decideHRPayroll', // A-12 payroll approve/reject without paying
    'approvePayment(payment)', // subcontract stage
    "setArchive('certificate'", // subcontract reject
    'resolveHRLeave', // leave
    'discountApproved: true', // quote discount
    'const outcome = await executeTransition(item, decision, reason);',
  ]) assert.ok(dashboard.includes(marker), marker);
  assert.ok(!dashboard.includes('افتح المستند لإتمام انتقاله'));
});

// --- 7/8: cloud load failure + optimistic rollback --------------------------
test('cloud load failure throws instead of returning empty; sync keeps cache and reports error', () => {
  const cloud = read('services/cloudService.ts');
  const loadCatch = cloud.slice(cloud.indexOf('Failed to load collection'));
  assert.match(loadCatch.slice(0, 600), /throw e;/);
  assert.ok(!/if \(collection === 'jilco_quotes_archive'.*return \[\]/s.test(cloud));
  const sync = read('lib/useCloudSync.ts');
  assert.match(sync, /Promise\.allSettled/);
  assert.match(sync, /loadFailed\.current = true;\s*\n\s*setSyncStatus\('error'\)/);
  assert.match(sync, /if \(!loadFailed\.current\) setSyncStatus\('synced'\)/);
  // Optimistic save rolls back state and cache on failure/throw.
  assert.match(sync, /rollbackOptimistic/);
  assert.match(sync, /if \(!result\.success\) rollbackOptimistic\(\)/);
  assert.match(sync, /rollbackOnThrow\?\.\(\)/);
  assert.match(sync, /localStorage\.removeItem\(localKeyEarly\)/);
});

// --- 33: atomic bank link ----------------------------------------------------
test('receipt bank link uses atomic RPC with method/account compatibility', () => {
  const cloud = read('services/cloudService.ts');
  assert.match(cloud, /save_receipt_with_bank_account/);
  assert.match(cloud, /سند نقدي يجب ربطه بصندوق نقدي/);
  const sql = read('supabase/migrations/20270102110000_e2e_fixes_manager.sql');
  assert.match(sql, /create or replace function public\.save_receipt_with_bank_account/);
  assert.match(sql, /bank link rolled back/);
});

// --- 36/45/46 ---------------------------------------------------------------
test('inventory reorder is explicit-only, same as inventory screen', () => {
  assert.equal(DEFAULT_REORDER_LEVEL, null);
  const stock = inventoryStock({
    products: [
      { id: 'a', name: 'أ', currentQuantity: 5 },
      { id: 'b', name: 'ب', currentQuantity: 6 },
      { id: 'c', name: 'ج', currentQuantity: -2 },
      { id: 'd', name: 'د', currentQuantity: 3, reorderLevel: 2 },
    ],
  });
  assert.deepEqual(stock.map(r => [r.reorderLevel, r.belowReorder]), [
    [null, false], [null, false], [null, false], [2, false],
  ]);
  assert.equal(stock[2].lowStock, true);
});

test('riyadh today and Arabic-Indic digits', () => {
  // 22:30 UTC = 01:30 next day in Riyadh.
  assert.equal(riyadhToday(new Date('2027-01-01T22:30:00Z')), '2027-01-02');
  assert.equal(riyadhToday(new Date('2027-01-01T10:00:00Z')), '2027-01-01');
  assert.equal(normalizeDigits('٠٥٦٤٣٥٩٨٢١'), '0564359821');
  assert.equal(normalizeDigits('۰۵۶'), '056');
  const dashboard = read('components/ManagerDashboard.tsx');
  assert.match(dashboard, /timeZone: 'Asia\/Riyadh'/);
});

// --- 40: WhatsApp confirmation invalidation ---------------------------------
test('share button: changing phone invalidates confirmation, Arabic digits converted', () => {
  const share = read('components/ShareButton.tsx');
  const onChange = share.slice(share.indexOf('onChange={e => {'));
  assert.match(onChange.slice(0, 500), /setConfirming\(false\)/);
  assert.match(onChange.slice(0, 500), /0x660/);
  assert.match(share, /documentType,/);
});

// --- 23: WhatsApp roles, saved-document check, rate limit, log --------------
const env = {
  SUPABASE_URL: 'https://finance.example', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test',
  WHATSAPP_ACCESS_TOKEN: 'wa-test', WHATSAPP_PHONE_NUMBER_ID: '123456',
};
const res = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
const pdfBase64 = Buffer.from('%PDF-1.4 test\n%%EOF').toString('base64');
let uidSeq = 0;
function mockFetch({ role = 'manager', saved = true, logRows = [] } = {}) {
  const uid = `22222222-2222-4222-8222-${String(++uidSeq).padStart(12, '0')}`;
  const calls = [];
  const fetchFn = async (url, opt = {}) => {
    const u = String(url);
    calls.push([u, opt]);
    if (u.endsWith('/auth/v1/user')) return res(200, { id: uid });
    if (u.includes('/app_users')) return res(200, [{ id: uid, company_id: 'c1', role, status: 'active' }]);
    if (u.includes('reserve_whatsapp_document_send')) {
      return res(200, logRows.length >= 20
        ? { result_status: 'rate_limited', send_id: null }
        : { result_status: 'reserved', send_id: 'send-1' });
    }
    if (u.includes('finish_whatsapp_document_send')) return res(200, true);
    if (u.includes('/invoices?')) return res(200, saved ? [{ legacy_id: 'INV-1' }] : []);
    if (u.includes('/rest/v1/')) return res(200, []);
    if (u.endsWith('/media')) return res(200, { id: 'media1' });
    if (u.endsWith('/messages')) return res(200, { messages: [{ id: 'wamid.1' }] });
    return res(500, {});
  };
  return { fetchFn, calls, headers: { authorization: 'Bearer token' } };
}
let waSeq = 0;
const waInput = phone => ({
  phone, customerName: 'عميل', documentType: 'invoice',
  documentLabel: 'الفاتورة', documentNumber: 'INV-1', fileName: 'inv.pdf', pdfBase64,
  documentKind: 'saved', idempotencyKey: `e2e-key-${String(++waSeq).padStart(8, '0')}`,
});

test('whatsapp: technician role is not an authorized sender', async () => {
  const { fetchFn, headers, calls } = mockFetch({ role: 'technician' });
  const out = await handleDocumentSend({ input: waInput('0564000001'), headers, env, fetchFn });
  assert.equal(out.statusCode, 403);
  assert.ok(!calls.some(([u]) => u.endsWith('/messages')));
});

test('whatsapp: unsaved document number is rejected, saved one sends and logs', async () => {
  const unsaved = mockFetch({ saved: false });
  const rejected = await handleDocumentSend({
    input: waInput('0564000002'), headers: unsaved.headers, env, fetchFn: unsaved.fetchFn,
  });
  assert.equal(rejected.statusCode, 422);
  assert.ok(!unsaved.calls.some(([u]) => u.endsWith('/messages')));

  const okMock = mockFetch({ saved: true });
  const sent = await handleDocumentSend({
    input: waInput('0564000003'), headers: okMock.headers, env, fetchFn: okMock.fetchFn,
  });
  assert.equal(sent.statusCode, 200);
  const reserveCall = okMock.calls.find(([u]) => u.includes('reserve_whatsapp_document_send'));
  assert.ok(reserveCall, 'atomic reservation written before send');
  assert.equal(JSON.parse(reserveCall[1].body).p_document_number, 'INV-1');
  const finishCall = okMock.calls.find(([u]) => u.includes('finish_whatsapp_document_send'));
  const logged = JSON.parse(finishCall[1].body);
  assert.equal(logged.p_status, 'sent');
  assert.equal(logged.p_provider_message_id, 'wamid.1');
});

test('whatsapp: rate limit blocks sender over the hourly cap', async () => {
  const logRows = Array.from({ length: 20 }, (_, i) => ({ id: i }));
  const { fetchFn, headers, calls } = mockFetch({ logRows });
  const out = await handleDocumentSend({ input: waInput('0564000004'), headers, env, fetchFn });
  assert.equal(out.statusCode, 429);
  assert.ok(!calls.some(([u]) => u.endsWith('/messages')));
  const sql = read('supabase/migrations/20270102110000_e2e_fixes_manager.sql');
  assert.match(sql, /create table if not exists public\.whatsapp_document_sends/);
  assert.match(sql, /enable row level security/);
});
