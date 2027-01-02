// JEELCO Finance phone OTP via WhatsApp Cloud API.
// Same Meta account/template as maintenance; finance-only HMAC domain/secret.
import { createHmac, randomInt, randomUUID } from 'node:crypto';

export const OTP_TEMPLATE_NAME = 'jeelco_login_otp';
export const OTP_TEMPLATE_LANGUAGE = 'ar';
export const OTP_TTL_SECONDS = 600;
export const OTP_RESEND_SECONDS = 60;
export const FINANCE_ROLES = ['admin','manager','sales','accountant','technician'];
const MAX_BODY_BYTES = 8 * 1024;
const GENERIC_REQUEST_MESSAGE = 'إذا كان الرقم مسجلًا في النظام فسيصلك رمز تحقق عبر واتساب خلال لحظات.';
const GENERIC_VERIFY_ERROR = 'رمز التحقق غير صحيح أو منتهٍ. تحقق من الرمز أو اطلب رمزًا جديدًا.';
const NOT_CONFIGURED_ERROR = 'خدمة الدخول برقم الجوال غير مفعلة بعد. استخدم البريد الإلكتروني أو تواصل مع المكتب.';
const clean = v => String(v || '').replace(/\s+/g, '');

export function otpConfig(env = process.env) {
  const config = {
    supabaseUrl: clean(env.SUPABASE_URL || env.VITE_SUPABASE_URL).replace(/\/$/, ''),
    serviceKey: clean(env.SUPABASE_SERVICE_ROLE_KEY_OTP || env.SUPABASE_SERVICE_ROLE_KEY),
    whatsappAccessToken: clean(env.WHATSAPP_ACCESS_TOKEN_FINANCE || env.WHATSAPP_ACCESS_TOKEN),
    whatsappPhoneNumberId: clean(env.WHATSAPP_PHONE_NUMBER_ID),
    graphVersion: clean(env.WHATSAPP_GRAPH_VERSION) || 'v23.0',
    hashSecret: String(env.OTP_HASH_SECRET || ''),
  };
  const required = {
    SUPABASE_URL: config.supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: config.serviceKey,
    WHATSAPP_ACCESS_TOKEN: config.whatsappAccessToken,
    WHATSAPP_PHONE_NUMBER_ID: config.whatsappPhoneNumberId,
    OTP_HASH_SECRET: config.hashSecret.length >= 32 ? config.hashSecret : '',
  };
  config.missing = Object.entries(required).filter(([,v]) => !v).map(([k]) => k);
  config.configured = config.missing.length === 0;
  return config;
}
export function normalizeOtpPhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/[^\d]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('966')) digits = digits.slice(3);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return /^5\d{8}$/.test(digits) ? `966${digits}` : null;
}
export const generateOtpCode = (fn = randomInt) => String(fn(0, 1_000_000)).padStart(6, '0');
export const hmacHex = (secret, value) => createHmac('sha256', secret).update(String(value)).digest('hex');
export const otpCodeHash = (secret, phone, code) => hmacHex(secret, `jeelco-finance-login-otp:v1:${phone}:${code}`);
export const otpPhoneHash = (secret, phone) => hmacHex(secret, `jeelco-finance-login-otp-phone:v1:${phone}`);
export const otpIpHash = (secret, ip) => ip ? hmacHex(secret, `jeelco-finance-login-otp-ip:v1:${ip}`) : null;
export function buildOtpTemplatePayload(to, code) {
  return { messaging_product:'whatsapp', recipient_type:'individual', to, type:'template',
    template:{ name:OTP_TEMPLATE_NAME, language:{code:OTP_TEMPLATE_LANGUAGE}, components:[
      {type:'body', parameters:[{type:'text', text:String(code)}]},
      {type:'button', sub_type:'url', index:'0', parameters:[{type:'text', text:String(code)}]},
    ]}};
}
export function serviceHeadersForKey(key) {
  const headers = { apikey:key, 'Content-Type':'application/json' };
  const isNew = key.startsWith('sb_secret_') || key.startsWith('sb_publishable_');
  if (!isNew && key.split('.').length === 3) headers.Authorization = `Bearer ${key}`;
  return headers;
}
const json = (status, body) => ({ statusCode:status, headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}, body:JSON.stringify(body) });
const fail = (status, error, extra={}) => json(status, {ok:false,error,...extra});
export function clientIp(headers={}, env=process.env) {
  // Only the Netlify platform header is trustworthy; forwarded headers are
  // spoofable outside the platform and ignored unless explicitly enabled
  // for a known proxy deployment.
  const direct = headers['x-nf-client-connection-ip'] || headers['X-Nf-Client-Connection-Ip'];
  if (direct) return String(direct).split(',')[0].trim();
  if (env.TRUST_PROXY_HEADERS === '1') {
    const f = headers['x-forwarded-for'] || headers['X-Forwarded-For']
      || headers['x-real-ip'] || headers['X-Real-Ip'];
    return f ? String(f).split(',')[0].trim() : '';
  }
  return '';
}
function sameOrigin(headers={}) {
  const origin = headers.origin || headers.Origin, host = headers.host || headers.Host;
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}
async function readJson(res) { const t = await res.text().catch(()=> ''); try { return t ? JSON.parse(t) : null; } catch { return null; } }

export async function sendWhatsAppMessage(config, payload, fetchFn = fetch) {
  let res;
  try {
    res = await fetchFn(`https://graph.facebook.com/${config.graphVersion}/${config.whatsappPhoneNumberId}/messages`, {
      method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${config.whatsappAccessToken}`},
      body:JSON.stringify(payload), signal:AbortSignal.timeout(10_000),
    });
  } catch { return {ok:false,status:0}; }
  const data = await readJson(res);
  if (!res.ok) {
    const err = data?.error;
    return { ok:false, status:res.status,
      providerErrorCode:Number.isFinite(Number(err?.code)) ? Number(err.code) : null,
      providerErrorSubcode:Number.isFinite(Number(err?.error_subcode)) ? Number(err.error_subcode) : null,
      providerTraceId:String(err?.fbtrace_id || '').replace(/[^A-Za-z0-9_-]/g,'').slice(0,80) || null };
  }
  return { ok:true, providerMessageId:data?.messages?.[0]?.id || null };
}

export async function handleOtpRequest({input, headers={}, env=process.env, fetchFn=fetch, randomIntFn=randomInt, randomUUIDFn=randomUUID, sleepFn=(ms)=>new Promise(r=>setTimeout(r,ms)), nowFn=Date.now}={}) {
  const startedAt = nowFn();
  const finishRequest = async (response) => {
    // B-09: uniform response-time floor so registered/unregistered
    // numbers are not distinguishable by timing.
    const floor = Math.max(0, Math.min(10000, Number(env.OTP_MIN_RESPONSE_MS ?? 1200) || 0));
    const wait = floor - (nowFn() - startedAt);
    if (wait > 0) await sleepFn(wait);
    return response;
  };
  const config = otpConfig(env);
  if (!config.configured) return fail(503, NOT_CONFIGURED_ERROR);
  const action = input?.action;
  if (!['request','verify','listPhones','setPhone','confirmSession'].includes(action)) return fail(400,'طلب غير صالح.');
  const serviceHeaders = serviceHeadersForKey(config.serviceKey);
  const api = async (path, options={}) => {
    try {
      const res = await fetchFn(`${config.supabaseUrl}${path}`, {...options, headers:{...serviceHeaders,...(options.headers||{})}, signal:AbortSignal.timeout(10_000)});
      return {ok:res.ok,status:res.status,data:await readJson(res)};
    } catch { return {ok:false,status:0,data:null}; }
  };
  const rpc = (name, body) => api(`/rest/v1/rpc/${name}`, {method:'POST', body:JSON.stringify(body)});

  if (action === 'listPhones' || action === 'setPhone') {
    const auth = headers.authorization || headers.Authorization || '';
    const token = auth.replace(/^Bearer\s+/i,'').trim();
    if (!token) return fail(401,'سجل الدخول أولًا.');
    const callerRes = await api('/auth/v1/user', {headers:{Authorization:`Bearer ${token}`}});
    const callerId = callerRes.data?.id;
    if (!callerRes.ok || !callerId) return fail(401,'جلسة غير صالحة.');
    const callerQ = await api(`/rest/v1/app_users?id=eq.${encodeURIComponent(callerId)}&select=id,company_id,role,status`);
    const caller = Array.isArray(callerQ.data) ? callerQ.data[0] : null;
    if (!callerQ.ok || !caller?.company_id || caller.role !== 'admin' || caller.status !== 'active')
      return fail(403,'إدارة أرقام الدخول للمدير فقط.');
    const auditPhoneChange = (targetId, change) => api('/rest/v1/activity_log', {
      method:'POST', headers:{Prefer:'return=minimal'},
      body:JSON.stringify({company_id:caller.company_id,user_id:callerId,actor_role:caller.role,
        action:change,module:'المستخدمين',entity_kind:'login_phone',entity_ref:targetId,
        details:{},source:'server_function'}),
    }).catch(()=>null);
    if (action === 'listPhones') {
      const q = await api(`/rest/v1/login_phone_identities?company_id=eq.${encodeURIComponent(caller.company_id)}&select=app_user_id,phone_normalized`);
      if (!q.ok) return fail(503,'تعذر تحميل أرقام الدخول.');
      return json(200,{ok:true,phones:(q.data||[]).map(r=>({userId:r.app_user_id,phone:`0${String(r.phone_normalized).slice(3)}`}))});
    }
    const userId = String(input?.userId || '');
    if (!/^[0-9a-f-]{36}$/i.test(userId)) return fail(400,'مستخدم غير صالح.');
    const targetQ = await api(`/rest/v1/app_users?id=eq.${encodeURIComponent(userId)}&select=id,company_id,role,status,email`);
    const target = Array.isArray(targetQ.data) ? targetQ.data[0] : null;
    if (!targetQ.ok || !target || target.company_id !== caller.company_id) return fail(404,'المستخدم غير موجود.');
    const rawPhone = String(input?.phone || '').trim();
    if (!rawPhone) {
      const del = await api(`/rest/v1/login_phone_identities?app_user_id=eq.${encodeURIComponent(userId)}`, {method:'DELETE', headers:{Prefer:'return=minimal'}});
      if (del.ok) await auditPhoneChange(userId, 'otp_phone_unlinked');
      return del.ok ? json(200,{ok:true,phone:''}) : fail(503,'تعذر حذف رقم الدخول.');
    }
    const phone = normalizeOtpPhone(rawPhone);
    if (!phone) return fail(400,'أدخل رقم جوال سعودي صحيحًا يبدأ بـ05.');
    if (target.status !== 'active' || !FINANCE_ROLES.includes(target.role) || !target.email)
      return fail(400,'لا يمكن ربط الرقم بمستخدم غير نشط أو دور غير معروف.');
    const up = await api('/rest/v1/login_phone_identities?on_conflict=app_user_id', {
      method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'},
      body:JSON.stringify({app_user_id:userId,company_id:caller.company_id,phone_normalized:phone,updated_at:new Date().toISOString()}),
    });
    if (up.status === 409) return fail(409,'رقم الجوال مرتبط بمستخدم آخر في جيلكو المالية.');
    if (!up.ok) return fail(503,'تعذر حفظ رقم الدخول.');
    await auditPhoneChange(userId, 'otp_phone_linked');
    return json(200,{ok:true,phone:`0${phone.slice(3)}`});
  }

  if (action === 'confirmSession') {
    const auth = headers.authorization || headers.Authorization || '';
    const token = auth.replace(/^Bearer\s+/i,'').trim();
    if (!token) return fail(401,'سجل الدخول أولًا.');
    const callerRes = await api('/auth/v1/user', {headers:{Authorization:`Bearer ${token}`}});
    const callerId = callerRes.data?.id;
    if (!callerRes.ok || !callerId) return fail(401,'جلسة غير صالحة.');
    const confirmPhone = normalizeOtpPhone(input?.phone);
    await rpc('confirm_finance_login_otp_session', {
      p_app_user_id: callerId,
      p_phone_hash: confirmPhone ? otpPhoneHash(config.hashSecret, confirmPhone) : otpPhoneHash(config.hashSecret, 'unknown'),
      p_ip_hash: otpIpHash(config.hashSecret, clientIp(headers, env)),
    }).catch(()=>null);
    return json(200,{ok:true});
  }

  const phone = normalizeOtpPhone(input?.phone);
  if (!phone) return fail(400,'أدخل رقم جوال سعودي صحيحًا يبدأ بـ05.');
  const phoneHash = otpPhoneHash(config.hashSecret, phone);
  const ipHash = otpIpHash(config.hashSecret, clientIp(headers, env));

  if (action === 'request') {
    const challengeId = randomUUIDFn(), code = generateOtpCode(randomIntFn);
    const begin = await rpc('begin_finance_login_otp', {p_challenge_id:challengeId,p_phone_normalized:phone,p_code_hash:otpCodeHash(config.hashSecret,phone,code),p_phone_hash:phoneHash,p_ip_hash:ipHash});
    const row = Array.isArray(begin.data) ? begin.data[0] : begin.data;
    if (!begin.ok || !row?.result_status) return finishRequest(fail(503,'تعذر بدء الدخول برقم الجوال الآن. حاول مرة أخرى بعد قليل.'));
    if (row.result_status === 'rate_limited') {
      const retryAfterSeconds = Math.max(1, Math.min(3600, Number(row.retry_after_seconds) || OTP_RESEND_SECONDS));
      return finishRequest(fail(429,'انتظر قليلًا قبل طلب رمز جديد.',{retryAfterSeconds}));
    }
    if (row.result_status === 'unregistered')
      return finishRequest(json(200,{ok:true,message:GENERIC_REQUEST_MESSAGE,expiresInSeconds:OTP_TTL_SECONDS,retryAfterSeconds:OTP_RESEND_SECONDS}));
    if (row.result_status !== 'created') return finishRequest(fail(503,'تعذر بدء الدخول برقم الجوال الآن. حاول مرة أخرى بعد قليل.'));
    const sent = await sendWhatsAppMessage(config, buildOtpTemplatePayload(phone, code), fetchFn);
    const finish = await rpc('finish_finance_login_otp_send', {
      p_challenge_id:challengeId,p_success:Boolean(sent.ok),p_provider_message_id:sent.providerMessageId||null,
      p_error_code:sent.ok?null:['meta',sent.status||0,sent.providerErrorCode||'unknown',sent.providerErrorSubcode||'none',sent.providerTraceId||'no_trace'].join('_').slice(0,240),
      p_phone_hash:phoneHash,p_ip_hash:ipHash});
    if (!finish.ok || finish.data !== true) return finishRequest(fail(503,'تعذر إكمال إرسال رمز التحقق الآن. حاول مرة أخرى بعد قليل.'));
    if (!sent.ok) return finishRequest(fail(503,'تعذر إرسال رمز التحقق عبر واتساب الآن. حاول مرة أخرى بعد قليل.'));
    return finishRequest(json(200,{ok:true,message:GENERIC_REQUEST_MESSAGE,expiresInSeconds:OTP_TTL_SECONDS,retryAfterSeconds:OTP_RESEND_SECONDS}));
  }

  const code = String(input?.code || '').replace(/\D/g,'');
  if (!/^\d{6}$/.test(code)) return fail(400,GENERIC_VERIFY_ERROR);
  const verified = await rpc('verify_finance_login_otp', {p_phone_normalized:phone,p_code_hash:otpCodeHash(config.hashSecret,phone,code),p_phone_hash:phoneHash,p_ip_hash:ipHash});
  const row = Array.isArray(verified.data) ? verified.data[0] : verified.data;
  if (!verified.ok || !row?.result_status) return fail(503,'تعذر التحقق من الرمز الآن. حاول مرة أخرى بعد قليل.');
  if (row.result_status === 'locked') return fail(429,'تجاوزت عدد محاولات التحقق. انتظر ثم اطلب رمزًا جديدًا.');
  if (row.result_status !== 'verified' || !row.result_app_user_id) return fail(401,GENERIC_VERIFY_ERROR);
  const recordSession = success => rpc('record_finance_login_otp_session_event',{p_app_user_id:row.result_app_user_id,p_phone_hash:phoneHash,p_ip_hash:ipHash,p_success:success});
  const authUser = await api(`/auth/v1/admin/users/${row.result_app_user_id}`);
  const email = authUser.data?.email;
  const banned = authUser.data?.banned_until && Date.parse(authUser.data.banned_until) > Date.now();
  if (!authUser.ok || !email || banned) { await recordSession(false); return fail(403,'هذا الحساب غير متاح للدخول الآن. تواصل مع المكتب.'); }
  if (env.OTP_REQUIRE_ADMIN_MFA === '1') {
    const profileQ = await api(`/rest/v1/app_users?id=eq.${encodeURIComponent(row.result_app_user_id)}&select=role`);
    const role = Array.isArray(profileQ.data) ? profileQ.data[0]?.role : null;
    const factors = Array.isArray(authUser.data?.factors) ? authUser.data.factors : [];
    if (role === 'admin' && !factors.some(f => f?.status === 'verified')) {
      await recordSession(false);
      return fail(403,'دخول المدير برقم الجوال يتطلب تفعيل التحقق بخطوتين أولًا. استخدم البريد الإلكتروني أو تواصل مع المكتب.');
    }
  }
  const generated = await api('/auth/v1/admin/generate_link',{method:'POST',body:JSON.stringify({type:'magiclink',email})});
  const tokenHash = generated.data?.properties?.hashed_token || generated.data?.hashed_token;
  if (!generated.ok || !tokenHash) { await recordSession(false); return fail(503,'تم التحقق من الرمز لكن تعذر إنشاء جلسة الدخول. اطلب رمزًا جديدًا بعد قليل.'); }
  await recordSession(true);
  return json(200,{ok:true,tokenHash,verificationType:'magiclink'});
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return fail(405,'طريقة الطلب غير مدعومة.');
  if (!sameOrigin(event.headers || {})) return fail(403,'طلب غير مسموح.');
  if ((event.body || '').length > MAX_BODY_BYTES) return fail(413,'حجم الطلب كبير جدًا.');
  let input; try { input = JSON.parse(event.body || '{}'); } catch { return fail(400,'بيانات الطلب غير صالحة.'); }
  // Structured server log (C-03): action/status/duration only — never the
  // phone number, code, or token.
  const started = Date.now();
  const result = await handleOtpRequest({input, headers:event.headers || {}});
  console.log(JSON.stringify({ fn: 'auth-otp', action: input?.action || 'unknown', status: result.statusCode, ms: Date.now() - started }));
  return result;
}
