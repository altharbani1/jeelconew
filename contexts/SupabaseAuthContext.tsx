import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { Permission } from '../types';
import { browserSession, supabase } from '../services/supabaseClient';
import { SESSION_WARNING } from '../lib/browserSession';

interface SupabaseUser {
  id: string;
  email: string;
  company_id?: string;
  role?: string;
  status?: string;
  full_name?: string;
  custom_permissions?: Permission[] | null;
}

interface SupabaseAuthContextType {
  user: SupabaseUser | null;
  loading: boolean;
  loadingAuth: boolean;
  loadingProfile: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<any>;
  signOut: () => Promise<void>;
}

const SupabaseAuthContext = createContext<SupabaseAuthContextType | undefined>(undefined);

export const SupabaseAuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<SupabaseUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingAuth, setLoadingAuth] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionWarning, setSessionWarning] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  const requestVersion = useRef(0);
  const expired = useRef(false);

  useEffect(() => {
    const session = supabase.auth.getSession();
    session.then(({ data }) => {
      if (data.session?.user) {
        fetchAppUser(data.session.user.id);
      } else {
        requestVersion.current += 1;
        setUser(null);
      }
      setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user && !expired.current) {
        fetchAppUser(session.user.id);
      } else {
        requestVersion.current += 1;
        setLoadingProfile(false);
        setUser(null);
      }
    });
    const refresh = () => {
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session?.user && !expired.current) void fetchAppUser(data.session.user.id, true);
      });
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      requestVersion.current += 1;
      listener.subscription.unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let timer: number;
    const check = () => {
      window.clearTimeout(timer);
      if (expired.current) return;
      const remaining = browserSession.remaining();
      if (!remaining) {
        expired.current = true;
        requestVersion.current += 1;
        setUser(null);
        setLoadingProfile(false);
        setSessionWarning(false);
        setSessionExpired(true);
        browserSession.expire();
        void supabase.auth.signOut({ scope: 'local' });
        return;
      }
      setSessionWarning(remaining <= SESSION_WARNING);
      timer = window.setTimeout(check, remaining > SESSION_WARNING ? remaining - SESSION_WARNING : remaining);
    };

    const activity = () => {
      browserSession.touch();
      check();
    };
    const activityEvents = ['pointerdown', 'keydown', 'scroll'] as const;
    activityEvents.forEach(event => window.addEventListener(event, activity, { capture: true, passive: true }));
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      window.clearTimeout(timer);
      activityEvents.forEach(event => window.removeEventListener(event, activity, true));
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [user?.id]);

  const fetchAppUser = async (id: string, background = false) => {
    const version = ++requestVersion.current;
    if (!background) setLoadingProfile(true);
    setError(null);
    let timeoutId: any;
    try {
      // Timeout بعد 8 ثواني
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('تعذر تحميل بيانات المستخدم. تحقق من الاتصال أو السياسات (RLS).')), 8000);
      });
      const userPromise = supabase.from('app_users').select('id, email, company_id, role, status, full_name, custom_permissions').eq('id', id).single();
      const { data, error } = await Promise.race([userPromise, timeoutPromise]) as any;
      clearTimeout(timeoutId);
      if (version !== requestVersion.current) return;
      if (error && error.code === 'PGRST116') throw new Error('حسابك غير مرتبط بشركة. اطلب من مسؤول النظام تهيئة الحساب.');
      if (error) throw error;
      if (!data) throw new Error('تعذر تحميل بيانات المستخدم.');
      if (data.status !== 'active') throw new Error('حسابك موقوف. تواصل مع مدير النظام.');
      const role = data.role || (await fetchUserRole(id, data.company_id));
      if (version !== requestVersion.current) return;
      setUser({
        status: data.status,
        full_name: data.full_name,
        custom_permissions: data.custom_permissions,
        id: data.id,
        email: data.email,
        company_id: data.company_id,
        role
      });
      setError(null);
    } catch (err: any) {
      if (version !== requestVersion.current) return;
      setUser(null);
      setError(err.message || 'تعذر تحميل بيانات المستخدم.');
    }
    finally {
      clearTimeout(timeoutId);
      if (version === requestVersion.current) setLoadingProfile(false);
    }
  };

  const fetchUserRole = async (userId: string, companyId: string) => {
    const { data } = await supabase.from('user_roles').select('role_id, roles(name)').eq('user_id', userId).eq('company_id', companyId).single();
    if (!data || !data.roles) return null;
    if (Array.isArray(data.roles)) {
      return data.roles.length > 0 && data.roles[0] && typeof data.roles[0].name === 'string' ? data.roles[0].name : null;
    }
    if (typeof data.roles === 'object' && data.roles !== null && 'name' in data.roles) {
      return (data.roles as any).name;
    }
    return null;
  };

  const signIn = async (email: string, password: string) => {
    setLoadingAuth(true);
    setError(null);
    browserSession.allowLogin();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    let result = { hasSession: !!data?.session, hasUser: !!data?.user, error: error?.message };
    if (data?.user) {
      expired.current = false;
      setSessionExpired(false);
      await fetchAppUser(data.user.id);
      setLoadingAuth(false);
      return result;
    }
    setLoadingAuth(false);
    return result;
  };

  const signOut = async () => {
    requestVersion.current += 1;
    try {
      await supabase.auth.signOut({ scope: 'global' });
    } finally {
      setUser(null);
      setError(null);
    }
  };

  return (
    <SupabaseAuthContext.Provider value={{ user, loading, loadingAuth, loadingProfile, error, signIn, signOut }}>
      {children}
      {user && sessionWarning && <div role="alert" dir="rtl" className="fixed inset-x-4 bottom-4 z-[1000] mx-auto max-w-lg rounded-lg bg-amber-100 p-3 text-sm text-amber-950 shadow">
        ستنتهي الجلسة خلال دقيقة. احفظ عملك قبل طلب تسجيل الدخول مجددًا.
      </div>}
      {!user && sessionExpired && <div role="status" dir="rtl" className="fixed inset-x-4 bottom-4 z-[1000] mx-auto max-w-lg rounded-lg bg-slate-100 p-3 text-sm text-slate-900 shadow">
        انتهت الجلسة. سجل الدخول بكلمة المرور للمتابعة.
      </div>}
    </SupabaseAuthContext.Provider>
  );
};

export const useSupabaseAuth = () => {
  const ctx = useContext(SupabaseAuthContext);
  if (!ctx) throw new Error('useSupabaseAuth must be used within SupabaseAuthProvider');
  return ctx;
};
