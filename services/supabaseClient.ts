import { createClient } from '@supabase/supabase-js';
import { createBrowserSession } from '../lib/browserSession';


const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

if (!supabaseUrl || !supabaseKey) {
	throw new Error('إعدادات الاتصال السحابي ناقصة. أضف VITE_SUPABASE_URL و VITE_SUPABASE_PUBLISHABLE_KEY إلى بيئة البناء ثم أعد النشر.');
}

export const browserSession = createBrowserSession(supabaseUrl);
export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { storageKey: browserSession.authKey, storage: browserSession.storage },
});
