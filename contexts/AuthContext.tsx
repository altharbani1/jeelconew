import React, { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { User, UserRole, Permission, ROLE_PERMISSIONS } from '../types';
import { supabase } from '../services/supabaseClient';
import { loggerService } from '../services/loggerService';
import { fetchAllRangePages } from '../lib/syncGuards.mjs';
import { clearLocalCompanyData } from '../lib/localDataCleanup.mjs';
import { cacheScope, clearScopedCaches } from '../lib/cachePolicy.mjs';

interface CloudIdentity { id: string; email: string; company_id?: string; role?: string; status?: string; full_name?: string; custom_permissions?: Permission[] | null; }
interface AuthContextType { currentUser: User | null; authError: string | null; users: User[]; login: (username: string, pass: string) => Promise<boolean>; logout: () => Promise<void>; addUser: (user: User, password?: string, employee?: string) => Promise<string>; updateUser: (user: User, password?: string) => Promise<void>; deleteUser: (id: string) => Promise<void>; isAdmin: boolean; hasPermission: (permission: Permission) => boolean; }
const AuthContext = createContext<AuthContextType | undefined>(undefined);
const USERS_KEY = 'jilco_system_users';
const withoutPassword = (user: User): User => { const { password: _password, ...safe } = user; return safe; };
const KNOWN_ROLES = ['admin', 'manager', 'sales', 'accountant', 'technician'];
const roleOf = (role?: string): UserRole | null => KNOWN_ROLES.includes(role || '') ? role as UserRole : null;

// This is the only client entry point for privileged user administration. The Edge Function
// performs auth.admin operations server-side; passwords never enter localStorage or backups.
const invokeAdminUsers = async (action: string, payload: Record<string, unknown> = {}) => {
  // Keep the browser client on the deployed, JWT-verified function. The
  // function accepts the descriptive aliases used by the UI as well.
  const body = {
    action,
    ...payload,
    ...(payload.full_name && !payload.name ? { name: payload.full_name } : {}),
    ...(payload.user_id && !payload.id ? { id: payload.user_id } : {}),
  };
  const { data, error } = await supabase.functions.invoke('user-admin', { body });
  if (error) {
    let message = error.message || 'تعذر تنفيذ العملية الآمنة للمستخدم.';
    try {
      const response = (error as any).context;
      const details = response && typeof response.json === 'function' ? await response.json() : null;
      if (details?.error) message = details.error;
    } catch { /* keep the SDK message */ }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
};

export const AuthProvider: React.FC<{ children: ReactNode; cloudUser?: CloudIdentity | null }> = ({ children, cloudUser }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!cloudUser || cloudUser.status === 'inactive') { setCurrentUser(null); setUsers([]); setAuthError(null); localStorage.removeItem(USERS_KEY); localStorage.removeItem('jilco_current_session'); return; }
    const role = roleOf(cloudUser.role);
    if (!role) { setCurrentUser(null); setUsers([]); setAuthError('دور حسابك غير معروف في النظام. تواصل مع مدير النظام لتعيين دور صحيح لحسابك.'); localStorage.removeItem(USERS_KEY); localStorage.removeItem('jilco_current_session'); return; }
    setAuthError(null);
    const sessionUser = withoutPassword({ id: cloudUser.id, username: cloudUser.email, name: cloudUser.full_name || cloudUser.email, customPermissions: cloudUser.custom_permissions ?? undefined, role, status: 'active', lastLogin: new Date().toISOString() });
    setCurrentUser(sessionUser);
    setUsers(prev => prev.some(u => u.id === sessionUser.id) ? prev.map(u => u.id === sessionUser.id ? { ...u, ...sessionUser } : u) : [...prev, sessionUser]);
    localStorage.removeItem(USERS_KEY);
    localStorage.removeItem('jilco_current_session');
  }, [cloudUser]);
  useEffect(() => {
    if (!cloudUser || cloudUser.status !== 'active') return;
    let disposed = false;
    let request = 0;
    const refresh = async () => {
      const version = ++request;
      const data = await fetchAllRangePages(async (from, to) => {
        const { data, error } = await supabase.from('app_users')
          .select('id, email, full_name, role, status, custom_permissions, created_at')
          .order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, to);
        if (error) throw error;
        return data || [];
      }).catch(() => null);
      const error = data ? null : new Error('users load failed');
      if (disposed || version !== request || error || !data) return;
      setUsers(data.filter((row: any) => ['admin','manager','sales','accountant','technician'].includes(row.role))
        .map((row: any) => withoutPassword({ id: row.id, username: row.email || row.id, name: row.full_name || row.email || 'مستخدم', role: roleOf(row.role)!, status: row.status, customPermissions: row.custom_permissions ?? undefined })));
    };
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 30000);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [cloudUser?.id, cloudUser?.company_id, cloudUser?.role, cloudUser?.status]);


  const login = async (username: string, pass: string) => {
    const email = username.trim().toLowerCase(); if (!email || !pass) return false;
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: pass }); if (error || !data.user) return false;
    let matched = users.find(u => u.id === data.user!.id);
    if (!matched) {
      const { data: profile, error: profileError } = await supabase.from('app_users')
        .select('id,email,full_name,role,status,custom_permissions').eq('id', data.user.id).single();
      if (profileError || !profile || profile.status !== 'active' || !['admin','manager','sales','accountant','technician'].includes(profile.role || '')) {
        await supabase.auth.signOut({ scope: 'local' });
        return false;
      }
      matched = { id: profile.id, username: profile.email || email, name: profile.full_name || email,
        role: roleOf(profile.role)!, status: 'active', customPermissions: profile.custom_permissions ?? undefined };
    }
    const sessionUser = withoutPassword({ ...matched, lastLogin: new Date().toISOString() }); setCurrentUser(sessionUser);
    loggerService.addLog(sessionUser, 'تسجيل دخول', 'تم تسجيل الدخول بنجاح للنظام', 'الأمان'); return true;
  };
  const logout = async () => {
    if (currentUser) loggerService.addLog(currentUser, 'تسجيل خروج', 'تم تسجيل الخروج من النظام', 'الأمان');
    // Revoke all Supabase sessions before clearing the local mirror. This
    // prevents a stale browser tab from retaining a valid cloud session.
    try { await supabase.auth.signOut({ scope: 'global' }); } finally {
      setCurrentUser(null);
      clearLocalCompanyData(localStorage);
      // Financial caches must not outlive the session on a shared device.
      clearScopedCaches(localStorage, cacheScope(cloudUser?.company_id, cloudUser?.id));
      localStorage.removeItem('jilco_current_session');
      localStorage.removeItem(USERS_KEY);
      localStorage.removeItem('jilco_quote_data');
    }
  };
  const addUser = async (user: User, password?: string, employee?: string): Promise<string> => {
    if (!password) throw new Error('يرجى تحديد كلمة مرور مؤقتة للمستخدم.');
    const data = await invokeAdminUsers('create', { employee, email: user.username.trim().toLowerCase(), password, full_name: user.name.trim(), role: user.role, status: user.status, custom_permissions: user.customPermissions ?? null });
    const safe = withoutPassword({ ...user, id: data?.user?.id || data?.id || user.id, username: user.username.trim().toLowerCase() }); setUsers(prev => [...prev.filter(existing => existing.id !== safe.id), safe]);
    if (currentUser) loggerService.addLog(currentUser, 'إضافة مستخدم', `تم إنشاء مستخدم جديد: ${safe.name}`, 'المستخدمين');
    return safe.id;
  };
  const updateUser = async (user: User, password?: string) => {
    const safe = withoutPassword(user); await invokeAdminUsers('update', { user_id: safe.id, email: safe.username, password: password || undefined, full_name: safe.name, role: safe.role, status: safe.status, custom_permissions: safe.customPermissions ?? null });
    setUsers(prev => prev.map(existing => existing.id === safe.id ? safe : existing)); if (currentUser?.id === safe.id) { setCurrentUser(safe); }
    if (currentUser) loggerService.addLog(currentUser, 'تعديل مستخدم', `تم تحديث بيانات المستخدم: ${safe.name}`, 'المستخدمين');
  };
  const deleteUser = async (id: string) => { const target = users.find(u => u.id === id); await invokeAdminUsers('delete', { user_id: id }); setUsers(prev => prev.map(u => u.id === id ? { ...u, status: 'inactive' as const } : u)); if (currentUser) loggerService.addLog(currentUser, 'تعطيل مستخدم', `تم تعطيل المستخدم: ${target?.name || id}`, 'المستخدمين'); };
  const hasPermission = useCallback((permission: Permission) => { if (!currentUser || currentUser.status !== 'active') return false; if (currentUser.role === 'admin') return true; if (Array.isArray(currentUser.customPermissions)) return currentUser.customPermissions.includes(permission); return (ROLE_PERMISSIONS[currentUser.role] || []).includes(permission); }, [currentUser]);
  return <AuthContext.Provider value={{ currentUser, authError, users, login, logout, addUser, updateUser, deleteUser, isAdmin: currentUser?.role === 'admin', hasPermission }}>{children}</AuthContext.Provider>;
};
export const useAuth = () => { const context = useContext(AuthContext); if (!context) throw new Error('useAuth must be used within an AuthProvider'); return context; };
