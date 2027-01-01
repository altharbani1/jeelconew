// JEELCO Finance: send a saved document PDF directly via WhatsApp Business
// using the approved general template jeelco_document_pdf (document header).
// Triggered only by the user's explicit button press after saving.
export const DOCUMENT_TEMPLATE_NAME = 'jeelco_document_delivery';
export const DOCUMENT_TEMPLATE_LANGUAGE = 'ar';
export const MAX_PDF_BYTES = 4 * 1024 * 1024;
const MAX_BODY_BYTES = 6 * 1024 * 1024;
// Only finance-facing roles may send documents from the official number.
// Technician/unknown roles are not authorized senders.
export const WHATSAPP_SENDER_ROLES = ['admin', 'manager', 'accountant', 'sales'];
export const WHATSAPP_RATE_LIMIT = { perSenderPerHour: 20, perRecipientPerHour: 5 };
const clean = v => String(v || '').replace(/\s+/g, '');

export function documentConfig(env = process.env) {
  const config = {
    supabaseUrl: clean(env.SUPABASE_URL || env.VITE_SUPABASE_URL).replace(/\/$/, ''),
    serviceKey: clean(env.SUPABASE_SERVICE_ROLE_KEY),
    whatsappAccessToken: clean(env.WHATSAPP_ACCESS_TOKEN),
    whatsappPhoneNumberId: clean(env.WHATSAPP_PHONE_NUMBER_ID),
    graphVersion: clean(env.WHATSAPP_GRAPH_VERSION) || 'v23.0',
    documentTemplate: clean(env.WHATSAPP_DOCUMENT_TEMPLATE) || DOCUMENT_TEMPLATE_NAME,
  };
  config.configured = Boolean(config.supabaseUrl && config.serviceKey && config.whatsappAccessToken && config.whatsappPhoneNumberId);
  return config;
}

export function normalizeRecipientPhone(raw) {
  const digits = String(raw || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0))
    .replace(/\D/g, '')
    .replace(/^00/, '');
  if (!digits) return null;
  const international = /^05\d{8}$/.test(digits) ? `966${digits.slice(1)}`
    : /^5\d{8}$/.test(digits) ? `966${digits}` : digits;
  return /^[1-9]\d{7,14}$/.test(international) ? international : null;
}

const param = (value, fallback, max = 120) => {
  const text = String(value || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
  return text || fallback;
};

export function buildDocumentTemplatePayload({ to, mediaId, fileName, customerName, documentLabel, documentNumber, templateName = DOCUMENT_TEMPLATE_NAME }) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'template',
    template: {
      name: templateName,
      language: { code: DOCUMENT_TEMPLATE_LANGUAGE },
      components: [
        { type: 'header', parameters: [{ type: 'document', document: { id: mediaId, filename: fileName } }] },
        { type: 'body', parameters: [
          { type: 'text', text: param(customerName, 'عميلنا الكريم') },
          { type: 'text', text: param(documentLabel, 'المستند', 60) },
          { type: 'text', text: param(documentNumber, '-', 60) },
        ] },
      ],
    },
  };
}

export function decodePdfBase64(value) {
  const base64 = String(value || '').replace(/^data:application\/pdf;base64,/, '').replace(/\s+/g, '');
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  let buffer;
  try { buffer = Buffer.from(base64, 'base64'); } catch { return null; }
  if (!buffer.length || buffer.length > MAX_PDF_BYTES) return null;
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
  return buffer;
}

function serviceHeadersForKey(key) {
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  const isNew = key.startsWith('sb_secret_') || key.startsWith('sb_publishable_');
  if (!isNew && key.split('.').length === 3) headers.Authorization = `Bearer ${key}`;
  return headers;
}

const json = (status, body) => ({ statusCode: status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
const fail = (status, error) => json(status, { ok: false, error });

async function readJson(res) {
  const text = await res.text().catch(() => '');
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

function metaErrorMessage(data) {
  const code = Number(data?.error?.code);
  if (code === 132001 || code === 132000 || code === 132005)
    return 'قالب إرسال المستندات غير معتمد في Meta بعد. جرّب بعد اعتماده، أو حمّل PDF وشاركه من جهازك.';
  if (code === 131030 || code === 131026)
    return 'رقم المستلم غير مسجل في واتساب أو لا يمكن مراسلته. تحقق من الرقم.';
  if (code === 131047 || code === 131051)
    return 'تعذر الإرسال الآن بسبب قيود مراسلة واتساب. حاول لاحقًا أو شارك الملف من جهازك.';
  return 'تعذر إرسال المستند عبر واتساب الآن. حاول مرة أخرى، أو حمّل PDF وشاركه من جهازك.';
}

const memorySendLog = [];
export async function checkWhatsAppRateLimit({ api, senderId, phone, now = Date.now() }) {
  const hourAgo = new Date(now - 3600000).toISOString();
  let senderCount = null;
  let recipientCount = null;
  if (api) {
    const bySender = await api(`/rest/v1/whatsapp_document_sends?sender_id=eq.${encodeURIComponent(senderId)}&created_at=gte.${encodeURIComponent(hourAgo)}&select=id`);
    if (bySender.ok && Array.isArray(bySender.data)) senderCount = bySender.data.length;
    const byRecipient = await api(`/rest/v1/whatsapp_document_sends?sender_id=eq.${encodeURIComponent(senderId)}&recipient_phone=eq.${encodeURIComponent(phone)}&created_at=gte.${encodeURIComponent(hourAgo)}&select=id`);
    if (byRecipient.ok && Array.isArray(byRecipient.data)) recipientCount = byRecipient.data.length;
  }
  const recent = memorySendLog.filter(entry => entry.at > now - 3600000);
  if (senderCount == null) senderCount = recent.filter(entry => entry.senderId === senderId).length;
  if (recipientCount == null) {
    recipientCount = recent.filter(entry => entry.senderId === senderId && entry.phone === phone).length;
  }
  return {
    allowed: senderCount < WHATSAPP_RATE_LIMIT.perSenderPerHour
      && recipientCount < WHATSAPP_RATE_LIMIT.perRecipientPerHour,
    senderCount, recipientCount,
  };
}

async function logWhatsAppSend({ api, caller, callerId, phone, input, status, providerMessageId, error }) {
  memorySendLog.push({ senderId: callerId, phone, at: Date.now() });
  if (memorySendLog.length > 500) memorySendLog.splice(0, memorySendLog.length - 500);
  // Best effort: the log table arrives with migration 20270102110000; a
  // missing table must not fail a send that already happened.
  await api('/rest/v1/whatsapp_document_sends', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      company_id: caller.company_id || null,
      sender_id: callerId,
      sender_role: caller.role || null,
      recipient_phone: phone,
      document_type: param(input?.documentType, '', 40) || null,
      document_number: param(input?.documentNumber, '', 60) || null,
      document_label: param(input?.documentLabel, '', 60) || null,
      status,
      provider_message_id: providerMessageId || null,
      error: error || null,
    }),
  }).catch(() => null);
}

export async function handleDocumentSend({ input, headers = {}, env = process.env, fetchFn = fetch } = {}) {
  const config = documentConfig(env);
  if (!config.configured) return fail(503, 'خدمة إرسال واتساب غير مفعلة بعد. حمّل PDF وشاركه من جهازك.');

  const token = String(headers.authorization || headers.Authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return fail(401, 'سجل الدخول أولًا ثم أعد الإرسال.');

  const phone = normalizeRecipientPhone(input?.phone);
  if (!phone) return fail(400, 'أدخل رقم واتساب صحيحًا: جوال سعودي يبدأ بـ05 أو رقمًا دوليًا كاملًا.');

  const pdf = decodePdfBase64(input?.pdfBase64);
  if (!pdf) return fail(400, 'ملف PDF غير صالح أو أكبر من 4 ميغابايت. حمّله وشاركه من جهازك.');

  const fileName = param(input?.fileName, 'مستند-جيلكو.pdf', 120).replace(/[\\/:*?"<>|]/g, '-');
  const safeFileName = /\.pdf$/i.test(fileName) ? fileName : `${fileName}.pdf`;

  const serviceHeaders = serviceHeadersForKey(config.serviceKey);
  const api = async (path, options = {}) => {
    try {
      const res = await fetchFn(`${config.supabaseUrl}${path}`, { ...options, headers: { ...serviceHeaders, ...(options.headers || {}) }, signal: AbortSignal.timeout(10_000) });
      return { ok: res.ok, status: res.status, data: await readJson(res) };
    } catch { return { ok: false, status: 0, data: null }; }
  };

  const callerRes = await api('/auth/v1/user', { headers: { Authorization: `Bearer ${token}` } });
  const callerId = callerRes.data?.id;
  if (!callerRes.ok || !callerId) return fail(401, 'جلستك غير صالحة. سجل الدخول من جديد ثم أعد الإرسال.');
  const callerQ = await api(`/rest/v1/app_users?id=eq.${encodeURIComponent(callerId)}&select=id,company_id,role,status`);
  const caller = Array.isArray(callerQ.data) ? callerQ.data[0] : null;
  if (!callerQ.ok || !caller || caller.status !== 'active' || !WHATSAPP_SENDER_ROLES.includes(caller.role))
    return fail(403, 'حسابك غير مفعّل لإرسال المستندات. تواصل مع المدير.');

  // The document must be a saved record of this company, identified by its
  // number. Search every document store by number (the UI label/type does
  // not always match the store). A definitive "not found" rejects; an
  // infrastructure error does not block a legitimate send.
  const documentNumber = param(input?.documentNumber, '', 60);
  if (documentNumber && documentNumber !== '-') {
    const enc = encodeURIComponent(documentNumber);
    const company = encodeURIComponent(caller.company_id || '');
    const lookups = [
      `/rest/v1/invoices?number=eq.${enc}&company_id=eq.${company}&select=legacy_id&limit=1`,
      `/rest/v1/quotes?number=eq.${enc}&company_id=eq.${company}&select=legacy_id&limit=1`,
      `/rest/v1/receipts?number=eq.${enc}&company_id=eq.${company}&select=legacy_id&limit=1`,
      `/rest/v1/contracts?number=eq.${enc}&company_id=eq.${company}&select=legacy_id&limit=1`,
      // Some realtime collections are saved without company_id; accept
      // those rows too so a saved claim/purchase is not falsely rejected.
      `/rest/v1/jilco_realtime_data?or=(company_id.eq.${company},company_id.is.null)&data->>number=eq.${enc}&select=record_id&limit=1`,
    ];
    let found = false;
    let definitive = true;
    for (const path of lookups) {
      const result = await api(path);
      if (result.ok && Array.isArray(result.data) && result.data.length) { found = true; break; }
      if (!result.ok) definitive = false;
    }
    if (!found && definitive)
      return fail(422, 'هذا المستند غير محفوظ في النظام. احفظه أولًا ثم أعد الإرسال.');
  }

  // Rate limit per sender and per recipient (DB-backed when the send log
  // table exists, in-memory otherwise so it still applies pre-migration).
  const rate = await checkWhatsAppRateLimit({ api, senderId: callerId, phone });
  if (!rate.allowed)
    return fail(429, 'تجاوزت حد إرسال واتساب لهذه الساعة. حاول لاحقًا أو حمّل PDF وشاركه من جهازك.');

  // 1) Upload the PDF as WhatsApp media.
  let mediaId = null;
  try {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'application/pdf');
    form.append('file', new Blob([pdf], { type: 'application/pdf' }), safeFileName);
    const uploadRes = await fetchFn(`https://graph.facebook.com/${config.graphVersion}/${config.whatsappPhoneNumberId}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.whatsappAccessToken}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    const uploadData = await readJson(uploadRes);
    if (!uploadRes.ok || !uploadData?.id) {
      await logWhatsAppSend({ api, caller, callerId, phone, input, status: 'failed', error: 'media_upload' });
      return fail(502, metaErrorMessage(uploadData));
    }
    mediaId = String(uploadData.id);
  } catch {
    return fail(502, 'تعذر رفع ملف PDF إلى واتساب الآن. حاول مرة أخرى.');
  }

  // 2) Send the general document template with the PDF attached.
  const payload = buildDocumentTemplatePayload({
    to: phone,
    mediaId,
    fileName: safeFileName,
    customerName: input?.customerName,
    documentLabel: input?.documentLabel,
    documentNumber: input?.documentNumber,
    templateName: config.documentTemplate,
  });
  try {
    const sendRes = await fetchFn(`https://graph.facebook.com/${config.graphVersion}/${config.whatsappPhoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.whatsappAccessToken}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    const sendData = await readJson(sendRes);
    if (!sendRes.ok || !sendData?.messages?.[0]?.id) {
      await logWhatsAppSend({ api, caller, callerId, phone, input, status: 'failed', error: 'template_send' });
      return fail(502, metaErrorMessage(sendData));
    }
    await logWhatsAppSend({ api, caller, callerId, phone, input, status: 'sent', providerMessageId: sendData.messages[0].id });
    return json(200, { ok: true, message: 'أُرسل المستند عبر واتساب من رقم جيلكو الرسمي.', providerMessageId: sendData.messages[0].id });
  } catch {
    return fail(502, 'تعذر إرسال المستند عبر واتساب الآن. حاول مرة أخرى.');
  }
}

function sameOrigin(headers = {}) {
  const origin = headers.origin || headers.Origin, host = headers.host || headers.Host;
  if (!origin || !host) return true;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return fail(405, 'طريقة الطلب غير مدعومة.');
  if (!sameOrigin(event.headers || {})) return fail(403, 'طلب غير مسموح.');
  if ((event.body || '').length > MAX_BODY_BYTES) return fail(413, 'حجم ملف PDF كبير جدًا للإرسال المباشر. حمّله وشاركه من جهازك.');
  let input;
  try { input = JSON.parse(event.body || '{}'); } catch { return fail(400, 'بيانات الطلب غير صالحة.'); }
  return handleDocumentSend({ input, headers: event.headers || {} });
}
