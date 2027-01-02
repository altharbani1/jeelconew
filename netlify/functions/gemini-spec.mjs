// JEELCO Finance: server-side Gemini gateway (B-06). The API key never
// reaches the browser; callers are authenticated app users with quote or
// specs permission, rate-limited per user, and usage is audit-logged.
const MAX_BODY_BYTES = 8 * 1024;
const MAX_PROMPT_CHARS = 2000;
export const GEMINI_RATE_LIMIT = { perUserPerHour: 20 };
const clean = v => String(v || '').replace(/\s+/g, '');

export function geminiConfig(env = process.env) {
  const config = {
    supabaseUrl: clean(env.SUPABASE_URL || env.VITE_SUPABASE_URL).replace(/\/$/, ''),
    serviceKey: clean(env.SUPABASE_SERVICE_ROLE_KEY_GEMINI || env.SUPABASE_SERVICE_ROLE_KEY),
    geminiKey: clean(env.GEMINI_API_KEY),
    model: clean(env.GEMINI_MODEL) || 'gemini-3-flash-preview',
  };
  config.configured = Boolean(config.supabaseUrl && config.serviceKey && config.geminiKey);
  return config;
}

const json = (status, body) => ({
  statusCode: status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});
const fail = (status, error) => json(status, { ok: false, error });

function serviceHeadersForKey(key) {
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  const isNew = key.startsWith('sb_secret_') || key.startsWith('sb_publishable_');
  if (!isNew && key.split('.').length === 3) headers.Authorization = `Bearer ${key}`;
  return headers;
}

async function readJson(res) {
  const text = await res.text().catch(() => '');
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

export function buildSpecPrompt(shortPrompt) {
  return [
    'السياق: أنت مهندس فني خبير في شركة "جيلكو للمصاعد" (Jilco Elevators).',
    `المهمة: اكتب وصفاً فنياً مفصلاً واحترافياً باللغة العربية للبند التالي في عرض السعر: "${shortPrompt}".`,
    'المتطلبات:',
    '- استخدم لغة هندسية دقيقة.',
    '- اجعل الوصف على شكل نقاط (Bulleted List).',
    '- ركز على معايير الجودة والسلامة (مثل المواصفات الأوروبية EN81).',
    '- لا تضف أي مقدمات مثل "بناءً على طلبك" أو "إليك الوصف"، ابدأ بالنقاط مباشرة.',
    'مثال للنتيجة المتوقعة:',
    '- ماكينة سحب إيطالية الصنع جيرليس عالية الكفاءة.',
    '- نظام توفير الطاقة المتطور مع هدوء تام أثناء التشغيل.',
    '- مطابقة لأعلى معايير السلامة والأمان العالمية.',
  ].join('\n');
}

const usageLog = [];
export function checkGeminiRateLimit(userId, now = Date.now()) {
  const recent = usageLog.filter(e => e.userId === userId && e.at > now - 3600000);
  return { allowed: recent.length < GEMINI_RATE_LIMIT.perUserPerHour, count: recent.length };
}
export function recordGeminiUsage(userId, now = Date.now()) {
  usageLog.push({ userId, at: now });
  if (usageLog.length > 1000) usageLog.splice(0, usageLog.length - 1000);
}

export async function handleGeminiSpec({ input, headers = {}, env = process.env, fetchFn = fetch } = {}) {
  const config = geminiConfig(env);
  if (!config.configured) {
    return fail(503, 'خدمة توليد المواصفات غير مفعلة بعد. تواصل مع مدير النظام لإضافة مفتاح الخدمة في إعدادات الخادم.');
  }
  const token = String(headers.authorization || headers.Authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return fail(401, 'سجل الدخول أولًا ثم أعد المحاولة.');
  const prompt = String(input?.prompt || '').trim();
  if (!prompt || prompt.length > MAX_PROMPT_CHARS) {
    return fail(400, 'أدخل وصفًا مختصرًا للبند (حتى 2000 حرف).');
  }

  const serviceHeaders = serviceHeadersForKey(config.serviceKey);
  const api = async (path, options = {}) => {
    try {
      const res = await fetchFn(`${config.supabaseUrl}${path}`, {
        ...options,
        headers: { ...serviceHeaders, ...(options.headers || {}) },
        signal: AbortSignal.timeout(10_000),
      });
      return { ok: res.ok, status: res.status, data: await readJson(res) };
    } catch { return { ok: false, status: 0, data: null }; }
  };

  const callerRes = await api('/auth/v1/user', { headers: { Authorization: `Bearer ${token}` } });
  const callerId = callerRes.data?.id;
  if (!callerRes.ok || !callerId) return fail(401, 'جلستك غير صالحة. سجل الدخول من جديد.');
  const callerQ = await api(
    `/rest/v1/app_users?id=eq.${encodeURIComponent(callerId)}&select=id,company_id,role,status,custom_permissions`);
  const caller = Array.isArray(callerQ.data) ? callerQ.data[0] : null;
  const permitted = caller?.status === 'active' && caller?.company_id && (
    caller.role === 'admin'
    || (Array.isArray(caller.custom_permissions)
      ? caller.custom_permissions.some(p => ['view_quotes', 'view_specs_manager'].includes(p))
      : ['manager', 'sales'].includes(caller.role)));
  if (!callerQ.ok || !permitted) return fail(403, 'صلاحيتك لا تشمل توليد المواصفات الفنية.');

  if (!checkGeminiRateLimit(callerId).allowed) {
    return fail(429, 'تجاوزت حد توليد المواصفات لهذه الساعة. حاول لاحقًا.');
  }
  recordGeminiUsage(callerId);

  let res;
  try {
    res = await fetchFn(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.geminiKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: buildSpecPrompt(prompt) }] }] }),
        signal: AbortSignal.timeout(30_000),
      });
  } catch {
    return fail(502, 'حدث خطأ أثناء الاتصال بمحرك الذكاء الاصطناعي. يرجى المحاولة لاحقاً.');
  }
  const data = await readJson(res);
  if (!res.ok) {
    const message = String(data?.error?.message || '');
    if (/API key not valid|API_KEY_INVALID/i.test(message)) {
      return fail(502, 'مفتاح خدمة الذكاء الاصطناعي غير صالح. تواصل مع مدير النظام.');
    }
    return fail(502, 'حدث خطأ أثناء الاتصال بمحرك الذكاء الاصطناعي. يرجى المحاولة لاحقاً.');
  }
  const text = data?.candidates?.[0]?.content?.parts
    ?.map(part => part?.text || '').join('').trim();

  // Usage audit (prompt length only, never the prompt text itself).
  await api('/rest/v1/activity_log', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      company_id: caller.company_id,
      user_id: callerId,
      actor_role: caller.role,
      action: 'gemini_spec',
      module: 'المواصفات الفنية',
      entity_kind: 'gemini',
      details: { prompt_chars: prompt.length, model: config.model },
      source: 'server_function',
    }),
  }).catch(() => null);

  return json(200, { ok: true, text: text || 'تعذر توليد الوصف، حاول صياغة الطلب بشكل آخر.' });
}

function sameOrigin(headers = {}) {
  const origin = headers.origin || headers.Origin;
  const host = headers.host || headers.Host;
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') return fail(405, 'طريقة الطلب غير مدعومة.');
  if (!sameOrigin(event.headers || {})) return fail(403, 'طلب غير مسموح.');
  if ((event.body || '').length > MAX_BODY_BYTES) return fail(413, 'حجم الطلب كبير جدًا.');
  let input;
  try { input = JSON.parse(event.body || '{}'); } catch { return fail(400, 'بيانات الطلب غير صالحة.'); }
  return handleGeminiSpec({ input, headers: event.headers || {} });
}
