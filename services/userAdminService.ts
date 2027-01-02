import { supabase } from './supabaseClient';
import { fetchAllRangePages } from '../lib/syncGuards.mjs';
import { User } from '../types';

export async function manageCloudUser(action: 'create' | 'update' | 'delete', user: Partial<User> & { id?: string }) {
  const { data, error } = await supabase.functions.invoke('user-admin', { body: { action, id: user.id, email: user.username, name: user.name, password: user.password, role: user.role, status: user.status } });
  if (error) throw new Error(error.message || 'تعذر تنفيذ العملية على حساب المستخدم');
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function listCloudUsers(): Promise<User[]> {
  const data = await fetchAllRangePages(async (from, to) => {
    const { data, error } = await supabase.from('app_users').select('id, email, full_name, role')
      .order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, to);
    if (error) throw error;
    return data || [];
  });
  return (data || []).map((u: any) => ({ id: u.id, username: u.email || '', name: u.full_name || u.email || '', role: (u.role || 'staff') as User['role'], status: 'active' as const }));
}

export async function resetTechnicianPassword(id: string, password: string) {
  if (password.trim().length < 12 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('كلمة المرور يجب أن تكون 12 حرفًا على الأقل مع أحرف وأرقام');
  const { data, error } = await supabase.functions.invoke('user-admin', { body: { action: 'password', id, password } });
  if (error || !data?.ok) throw new Error('تعذّر تغيير كلمة مرور الفني. تحقق من الصلاحيات ومتطلبات كلمة المرور.');
}
