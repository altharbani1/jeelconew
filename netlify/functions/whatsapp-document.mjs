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
    serviceKey: clean(env.SUPABASE_SERVICE_ROLE_KEY_WHATSAPP || env.SUPABASE_SERVICE_ROLE_KEY),
    whatsappAccessToken: clean(env.WHATSAPP_ACCESS_TOKEN_FINANCE || env.WHATSAPP_ACCESS_TOKEN),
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
  const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1');
  if (!tail.includes('%%EOF')) return null;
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

// B-07: report documents (statements, inventory/HR/company reports) are an
// explicit, permission-checked path instead of the old empty-number bypass.
export const REPORT_DOCUMENT_PERMISSIONS = {
  'كشف الحساب': { permissions: ['view_customers', 'view_invoices', 'view_hr'], roles: ['manager', 'sales', 'accountant'] },
  'تقرير المخزون': { permissions: ['view_inventory'], roles: ['manager', 'accountant'] },
  'الملف التعريفي للشركة': { permissions: ['view_company_profile'], roles: ['manager'] },
  'سجل نشاط المستخدمين': { permissions: ['view_activity_log'], roles: ['manager'] },
  'كشف راتب': { permissions: ['view_hr'], roles: ['manager', 'accountant'] },
  'مسير رواتب معتمد': { permissions: ['view_hr'], roles: ['manager', 'accountant'] },
  'كشف عمولة': { permissions: ['view_hr'], roles: ['manager', 'accountant'] },
  'كشف تكاليف المشروع': { permissions: ['view_projects'], roles: ['manager', 'accountant'] },
  'تقرير إنجاز المشروع': { permissions: ['view_projects'], roles: ['manager', 'accountant'] },
};

export function callerHasPermission(caller, permissions, defaultRoles) {
  if (!caller || caller.status !== 'active') return false;
  if (caller.role === 'admin') return true;
  if (Array.isArray(caller.custom_permissions)) {
    return permissions.some(p => caller.custom_permissions.includes(p));
  }
  return defaultRoles.includes(caller.role);
}

const memorySendLog = [];
export async function checkWhatsAppRateLimit({ api, senderId, phone, now = Date.now() }) {
  // Kept for compatibility/diagnostics; the authoritative limit is the
  // atomic reservation RPC. Recipient counting is global, not per sender.
  const hourAgo = new Date(now - 3600000).toISOString();
  let senderCount = null;
  let recipientCount = null;
  if (api) {
    const bySender = await api(`/rest/v1/whatsapp_document_sends?sender_id=eq.${encodeURIComponent(senderId)}&created_at=gte.${encodeURIComponent(hourAgo)}&select=id`);
    if (bySender.ok && Array.isArray(bySender.data)) senderCount = bySender.data.length;
    const byRecipient = await api(`/rest/v1/whatsapp_document_sends?recipient_phone=eq.${encodeURIComponent(phone)}&created_at=gte.${encodeURIComponent(hourAgo)}&select=id`);
    if (byRecipient.ok && Array.isArray(byRecipient.data)) recipientCount = byRecipient.data.length;
  }
  const recent = memorySendLog.filter(entry => entry.at > now - 3600000);
  if (senderCount == null) senderCount = recent.filter(entry => entry.senderId === senderId).length;
  if (recipientCount == null) recipientCount = recent.filter(entry => entry.phone === phone).length;
  return {
    allowed: senderCount < WHATSAPP_RATE_LIMIT.perSenderPerHour
      && recipientCount < WHATSAPP_RATE_LIMIT.perRecipientPerHour,
    senderCount, recipientCount,
  };
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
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

  const idempotencyKey = String(input?.idempotencyKey || '').trim();
  if (!/^[A-Za-z0-9_-]{16,200}$/.test(idempotencyKey)) {
    return fail(400, 'طلب الإرسال ناقص مفتاح منع التكرار. حدّث الصفحة ثم أعد الإرسال.');
  }
  const documentKind = input?.documentKind === 'report' ? 'report' : 'saved';
  const documentNumber = param(input?.documentNumber, '', 60);
  const documentLabel = param(input?.documentLabel, 'المستند', 60);
  const documentReference = param(input?.documentReference, '', 200);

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
  const callerQ = await api(`/rest/v1/app_users?id=eq.${encodeURIComponent(callerId)}&select=id,company_id,role,status,custom_permissions`);
  const caller = Array.isArray(callerQ.data) ? callerQ.data[0] : null;
  if (!callerQ.ok || !caller?.company_id || caller.status !== 'active' || !WHATSAPP_SENDER_ROLES.includes(caller.role))
    return fail(403, 'حسابك غير مفعّل لإرسال المستندات. تواصل مع المدير.');

  if (documentKind === 'report') {
    const rule = REPORT_DOCUMENT_PERMISSIONS[documentLabel];
    if (!rule) return fail(422, 'هذا النوع من التقارير غير مسموح بإرساله من رقم الشركة. حمّل PDF وشاركه من جهازك.');
    if (!callerHasPermission(caller, rule.permissions, rule.roles))
      return fail(403, 'صلاحيتك لا تشمل إرسال هذا التقرير عبر واتساب الشركة.');
  } else {
    // Fail-closed: a saved document must be found in this company.
    // Infrastructure errors block the send instead of allowing it.
    if (!documentNumber || documentNumber === '-') {
      return fail(422, 'هذا المستند غير محفوظ في النظام. احفظه أولًا ثم أعد الإرسال.');
    }
    const enc = encodeURIComponent(documentNumber);
    const ref = encodeURIComponent(documentReference || documentNumber);
    const company = encodeURIComponent(caller.company_id);
    const lookups = [
      `/rest/v1/invoices?number=eq.${enc}&company_id=eq.${company}&select=legacy_id&limit=1`,
      `/rest/v1/quotes?number=eq.${enc}&company_id=eq.${company}&select=legacy_id&limit=1`,
      `/rest/v1/receipts?number=eq.${enc}&company_id=eq.${company}&select=legacy_id&limit=1`,
      `/rest/v1/contracts?number=eq.${enc}&company_id=eq.${company}&select=legacy_id&limit=1`,
      `/rest/v1/jilco_realtime_data?company_id=eq.${company}&data->>number=eq.${enc}&select=record_id&limit=1`,
      `/rest/v1/jilco_realtime_data?company_id=eq.${company}&record_id=eq.${ref}&select=record_id&limit=1`,
      `/rest/v1/jilco_realtime_data?company_id=eq.${company}&data->>id=eq.${ref}&select=record_id&limit=1`,
    ];
    let found = false;
    for (const path of lookups) {
      const result = await api(path);
      if (!result.ok || !Array.isArray(result.data)) {
        return fail(503, 'تعذر التحقق من حفظ المستند الآن، فلم يُرسل شيء. حاول مرة أخرى بعد قليل.');
      }
      if (result.data.length) { found = true; break; }
    }
    if (!found)
      return fail(422, 'هذا المستند غير محفوظ في النظام. احفظه أولًا ثم أعد الإرسال.');
  }

  // Atomic reservation: rate limit + idempotency + mandatory log row,
  // before any provider call. No reservation, no send.
  const reserve = await api('/rest/v1/rpc/reserve_whatsapp_document_send', {
    method: 'POST',
    body: JSON.stringify({
      p_company_id: caller.company_id,
      p_sender_id: callerId,
      p_sender_role: caller.role,
      p_recipient_phone: phone,
      p_document_type: param(input?.documentType, '', 40) || null,
      p_document_number: documentNumber || null,
      p_document_label: documentLabel,
      p_document_kind: documentKind,
      p_document_reference: documentReference || null,
      p_pdf_sha256: await sha256Hex(pdf),
      p_idempotency_key: idempotencyKey,
    }),
  });
  const reservation = Array.isArray(reserve.data) ? reserve.data[0] : reserve.data;
  if (!reserve.ok || !reservation?.result_status) {
    return fail(503, 'تعذر حجز عملية الإرسال وتسجيلها الآن، فلم يُرسل شيء. حاول مرة أخرى بعد قليل.');
  }
  if (reservation.result_status === 'already_sent') {
    return json(200, { ok: true, duplicate: true, sendStatus: 'sent', message: 'هذا المستند أُرسل مسبقًا، فلم يُرسل مرة ثانية.', providerMessageId: reservation.provider_message_id || null });
  }
  if (reservation.result_status === 'in_progress' || reservation.result_status === 'unknown') {
    return json(409, { ok: false, sendStatus: reservation.result_status, error: 'عملية إرسال هذا المستند قيد التنفيذ أو نتيجتها غير مؤكدة، فلم يُرسل مرة ثانية. تحقق من واتساب المستلم قبل إعادة المحاولة.' });
  }
  if (reservation.result_status === 'already_failed') {
    return json(409, { ok: false, sendStatus: 'failed', error: 'محاولة إرسال هذا المستند السابقة فشلت. أعد التأكيد لمحاولة جديدة.' });
  }
  if (reservation.result_status === 'rate_limited') {
    return fail(429, 'تجاوزت حد إرسال واتساب لهذه الساعة. حاول لاحقًا أو حمّل PDF وشاركه من جهازك.');
  }
  if (reservation.result_status !== 'reserved' || !reservation.send_id) {
    return fail(503, 'تعذر حجز عملية الإرسال الآن، فلم يُرسل شيء. حاول مرة أخرى بعد قليل.');
  }
  const sendId = reservation.send_id;
  const finish = async (status, providerMessageId, error) => {
    memorySendLog.push({ senderId: callerId, phone, at: Date.now() });
    if (memorySendLog.length > 500) memorySendLog.splice(0, memorySendLog.length - 500);
    await api('/rest/v1/rpc/finish_whatsapp_document_send', {
      method: 'POST',
      body: JSON.stringify({
        p_send_id: sendId, p_status: status,
        p_provider_message_id: providerMessageId || null,
        p_error: error || null,
      }),
    }).catch(() => null);
  };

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
      await finish('failed', null, 'media_upload');
      return json(502, { ok: false, sendStatus: 'failed', error: metaErrorMessage(uploadData) });
    }
    mediaId = String(uploadData.id);
  } catch {
    await finish('failed', null, 'media_upload_network');
    return json(502, { ok: false, sendStatus: 'failed', error: 'تعذر رفع ملف PDF إلى واتساب الآن. حاول مرة أخرى.' });
  }

  // 2) Send the general document template with the PDF attached.
  const payload = buildDocumentTemplatePayload({
    to: phone,
    mediaId,
    fileName: safeFileName,
    customerName: input?.customerName,
    documentLabel,
    documentNumber: documentNumber || '-',
    templateName: config.documentTemplate,
  });
  let sendRes;
  try {
    sendRes = await fetchFn(`https://graph.facebook.com/${config.graphVersion}/${config.whatsappPhoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.whatsappAccessToken}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // The provider may have accepted it; never auto-resend this key.
    await finish('unknown', null, 'template_send_network');
    return json(502, { ok: false, sendStatus: 'unknown', error: 'انقطع الاتصال أثناء الإرسال ونتيجته غير مؤكدة، فلا تعيد الإرسال قبل التحقق من واتساب المستلم.' });
  }
  const sendData = await readJson(sendRes);
  if (!sendRes.ok || !sendData?.messages?.[0]?.id) {
    await finish('failed', null, 'template_send');
    return json(502, { ok: false, sendStatus: 'failed', error: metaErrorMessage(sendData) });
  }
  await finish('sent', sendData.messages[0].id, null);
  return json(200, { ok: true, sendStatus: 'sent', message: 'أُرسل المستند عبر واتساب من رقم جيلكو الرسمي.', providerMessageId: sendData.messages[0].id });
}

function sameOrigin(headers = {}) {
  const origin = headers.origin || headers.Origin, host = headers.host || headers.Host;
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return fail(405, 'طريقة الطلب غير مدعومة.');
  if (!sameOrigin(event.headers || {})) return fail(403, 'طلب غير مسموح.');
  if ((event.body || '').length > MAX_BODY_BYTES) return fail(413, 'حجم ملف PDF كبير جدًا للإرسال المباشر. حمّله وشاركه من جهازك.');
  let input;
  try { input = JSON.parse(event.body || '{}'); } catch { return fail(400, 'بيانات الطلب غير صالحة.'); }
  // Structured server log (C-03): status/duration only — never the
  // recipient number or document contents.
  const started = Date.now();
  const result = await handleDocumentSend({ input, headers: event.headers || {} });
  console.log(JSON.stringify({ fn: 'whatsapp-document', status: result.statusCode, ms: Date.now() - started }));
  return result;
}
