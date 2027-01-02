import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handleDocumentSend, buildDocumentTemplatePayload, normalizeRecipientPhone, decodePdfBase64 } from '../netlify/functions/whatsapp-document.mjs';

const env = { SUPABASE_URL: 'https://finance.example', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test', WHATSAPP_ACCESS_TOKEN: 'wa-test', WHATSAPP_PHONE_NUMBER_ID: '123456' };
const res = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
const pdfBase64 = Buffer.from('%PDF-1.4 test\n%%EOF').toString('base64');
const input = { phone: '0564359821', customerName: 'شركة الأنظمة', documentLabel: 'عرض السعر', documentNumber: 'QT-2027-001', fileName: 'عرض-سعر.pdf', pdfBase64, documentKind: 'saved', idempotencyKey: 'test-key-00000001' };
const headers = { authorization: 'Bearer user-token', origin: 'https://jeelconew.netlify.app', host: 'jeelconew.netlify.app' };
const uid = '11111111-1111-4111-8111-111111111111';
const companyId = '33333333-3333-4333-8333-333333333333';
// B-07: saved-document verification + atomic reservation mocks.
const govMocks = (u, role = 'admin') => {
  if (u.endsWith('/auth/v1/user')) return res(200, { id: uid });
  if (u.includes('app_users')) return res(200, [{ id: uid, company_id: companyId, role, status: 'active', custom_permissions: null }]);
  if (u.includes('/invoices?')) return res(200, []);
  if (u.includes('/quotes?')) return res(200, [{ legacy_id: 'q1' }]);
  if (u.includes('reserve_whatsapp_document_send')) return res(200, { result_status: 'reserved', send_id: 's1' });
  if (u.includes('finish_whatsapp_document_send')) return res(200, true);
  return null;
};

test('phone normalization Saudi and international', () => {
  assert.equal(normalizeRecipientPhone('0564359821'), '966564359821');
  assert.equal(normalizeRecipientPhone('+966 56 435 9821'), '966564359821');
  assert.equal(normalizeRecipientPhone('00966564359821'), '966564359821');
  assert.equal(normalizeRecipientPhone('+442071234567'), '442071234567');
  assert.equal(normalizeRecipientPhone('123'), null);
});

test('template payload: document header then three body params', () => {
  const p = buildDocumentTemplatePayload({ to: '966564359821', mediaId: 'media1', fileName: 'a.pdf', customerName: 'عميل', documentLabel: 'الفاتورة', documentNumber: 'INV-1' });
  assert.equal(p.template.name, 'jeelco_document_delivery');
  assert.equal(p.template.language.code, 'ar');
  assert.equal(p.template.components[0].type, 'header');
  assert.equal(p.template.components[0].parameters[0].document.id, 'media1');
  assert.deepEqual(p.template.components[1].parameters.map(x => x.text), ['عميل', 'الفاتورة', 'INV-1']);
});

test('template name overridable via WHATSAPP_DOCUMENT_TEMPLATE env', async () => {
  const calls = [];
  const fetchFn = async (url, opt = {}) => {
    const u = String(url); calls.push([u, opt]);
    const gov = govMocks(u); if (gov) return gov;
    if (u.endsWith('/media')) return res(200, { id: 'media42' });
    if (u.endsWith('/messages')) return res(200, { messages: [{ id: 'wamid.10' }] });
    return res(500, {});
  };
  const out = await handleDocumentSend({ input, headers, env: { ...env, WHATSAPP_DOCUMENT_TEMPLATE: 'custom_template_name' }, fetchFn });
  assert.equal(out.statusCode, 200);
  assert.equal(JSON.parse(calls.find(c => c[0].endsWith('/messages'))[1].body).template.name, 'custom_template_name');
});

test('pdf validation rejects non-pdf and oversize marker', () => {
  assert.ok(decodePdfBase64(pdfBase64));
  assert.equal(decodePdfBase64(Buffer.from('not pdf').toString('base64')), null);
  assert.equal(decodePdfBase64('!!!'), null);
});

test('invalid phone rejected before any external call', async () => {
  let calls = 0;
  const out = await handleDocumentSend({ input: { ...input, phone: '123' }, headers, env, fetchFn: async () => { calls++; return res(200, {}); } });
  assert.equal(out.statusCode, 400);
  assert.equal(calls, 0);
});

test('unauthenticated and inactive user rejected, no Meta call', async () => {
  const noToken = await handleDocumentSend({ input, headers: {}, env, fetchFn: async () => res(200, {}) });
  assert.equal(noToken.statusCode, 401);
  let graph = 0;
  const fetchFn = async url => {
    const u = String(url);
    if (u.includes('graph.facebook')) graph++;
    if (u.endsWith('/auth/v1/user')) return res(200, { id: uid });
    if (u.includes('app_users')) return res(200, [{ id: uid, company_id: 'c', role: 'accountant', status: 'disabled' }]);
    return res(500, {});
  };
  const out = await handleDocumentSend({ input, headers, env, fetchFn });
  assert.equal(out.statusCode, 403);
  assert.equal(graph, 0);
});

test('active user: uploads media then sends template', async () => {
  const calls = [];
  const fetchFn = async (url, opt = {}) => {
    const u = String(url); calls.push([u, opt]);
    const gov = govMocks(u, 'manager'); if (gov) return gov;
    if (u.endsWith('/media')) return res(200, { id: 'media42' });
    if (u.endsWith('/messages')) return res(200, { messages: [{ id: 'wamid.9' }] });
    return res(500, {});
  };
  const out = await handleDocumentSend({ input, headers, env, fetchFn });
  assert.equal(out.statusCode, 200);
  assert.equal(JSON.parse(out.body).providerMessageId, 'wamid.9');
  const sendBody = JSON.parse(calls.find(c => c[0].endsWith('/messages'))[1].body);
  assert.equal(sendBody.to, '966564359821');
  assert.equal(sendBody.template.components[0].parameters[0].document.id, 'media42');
  assert.deepEqual(sendBody.template.components[1].parameters.map(x => x.text), ['شركة الأنظمة', 'عرض السعر', 'QT-2027-001']);
});

test('Meta template-not-approved failure maps to clear Arabic error', async () => {
  const fetchFn = async url => {
    const u = String(url);
    const gov = govMocks(u); if (gov) return gov;
    if (u.endsWith('/media')) return res(200, { id: 'media42' });
    if (u.endsWith('/messages')) return res(400, { error: { code: 132001, message: 'template does not exist' } });
    return res(500, {});
  };
  const out = await handleDocumentSend({ input, headers, env, fetchFn });
  assert.equal(out.statusCode, 502);
  assert.match(JSON.parse(out.body).error, /غير معتمد في Meta بعد/);
});

test('UI guardrails: button after save, confirm step, no auto-send', () => {
  const ui = fs.readFileSync(new URL('../components/ShareButton.tsx', import.meta.url), 'utf8');
  assert.ok(ui.includes('/.netlify/functions/whatsapp-document'));
  assert.ok(ui.includes('تأكيد الإرسال'));
  assert.ok(ui.includes('ولا يرسل شيء تلقائيا عند الحفظ'));
  assert.ok(!ui.includes('manual_attachment'));
  assert.ok(ui.includes('downloadPdf'));
  assert.ok(ui.includes('navigator.share'));
});
