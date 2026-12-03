import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { Permission } from '../types';
import { supabase } from '../services/supabaseClient';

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

  const requestVersion = useRef(0);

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
      if (session?.user) {
        fetchAppUser(session.user.id);
      } else {
        setUser(null);
      }
    });
    const refresh = () => {
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session?.user) void fetchAppUser(data.session.user.id, true);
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
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    let result = { hasSession: !!data?.session, hasUser: !!data?.user, error: error?.message };
    if (data?.user) {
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
    </SupabaseAuthContext.Provider>
  );
};

export const useSupabaseAuth = () => {
  const ctx = useContext(SupabaseAuthContext);
  if (!ctx) throw new Error('useSupabaseAuth must be used within SupabaseAuthProvider');
  return ctx;
};
