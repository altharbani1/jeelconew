import { supabase } from './supabaseClient';

/**
 * خدمة توليد المواصفات الفنية عبر بوابة خادمية (B-06).
 * مفتاح Gemini لا يصل إلى المتصفح أبدًا؛ الدالة الخادمية تتحقق من
 * جلسة المستخدم وصلاحيته وحد المعدل وتسجل الاستخدام.
 */
export const generateTechnicalDescription = async (shortPrompt: string): Promise<string> => {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) return '⚠️ سجل الدخول أولًا ثم أعد المحاولة.';
    const res = await fetch('/.netlify/functions/gemini-spec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ prompt: shortPrompt }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return `⚠️ ${data?.error || 'حدث خطأ أثناء الاتصال بمحرك الذكاء الاصطناعي. يرجى المحاولة لاحقاً.'}`;
    }
    return data.text || 'تعذر توليد الوصف، حاول صياغة الطلب بشكل آخر.';
  } catch (error) {
    console.error('Gemini gateway error:', error);
    return '⚠️ حدث خطأ أثناء الاتصال بمحرك الذكاء الاصطناعي. يرجى المحاولة لاحقاً.';
  }
};
