import { User, UserLog } from '../types';
import { supabase } from './supabaseClient';
import { redactLogText } from '../lib/companyAssets.mjs';

const LOG_KEY = 'jilco_user_logs';

/**
 * B-03: activity is recorded in the server-side append-only audit log
 * (activity_log via log_activity RPC, actor/company derived from the
 * session). The local copy is only an immediate display cache and is
 * cleared on logout; clearing it never erases server history.
 */
export const loggerService = {
  addLog: (user: User | null, action: string, details: string, module: string) => {
    if (!user) return;
    const newLog: UserLog = {
      id: `LOG-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      action,
      details: redactLogText(details),
      module,
      timestamp: new Date().toISOString(),
    };
    try {
      const storedLogs = localStorage.getItem(LOG_KEY);
      const logs: UserLog[] = storedLogs ? JSON.parse(storedLogs) : [];
      localStorage.setItem(LOG_KEY, JSON.stringify([newLog, ...logs].slice(0, 200)));
    } catch (error) {
      console.error('Failed to cache activity log', error);
    }
    void supabase.rpc('log_activity', {
      p_action: action,
      p_module: module,
      p_details: redactLogText(details),
      p_entity_ref: null,
    }).then(({ error }) => {
      if (error) console.error('Server activity log failed:', error.message);
    });
  },

  getLogs: (): UserLog[] => {
    try {
      const storedLogs = localStorage.getItem(LOG_KEY);
      return storedLogs ? JSON.parse(storedLogs) : [];
    } catch (error) {
      console.error('Failed to retrieve activity logs', error);
      return [];
    }
  },

  /**
   * Server audit history (admin/manager with view_activity_log).
   * Reads through the get_activity_log RPC (company + permission checked
   * server-side) and falls back to the RLS-guarded table read. Errors are
   * returned, never swallowed as an empty log: a failed read used to
   * render «السجلات» as zero with no explanation.
   */
  getServerLogs: async (limit = 500): Promise<{ logs: UserLog[] | null; error: string | null }> => {
    let data: any[] | null = null;
    let error: any = null;
    const rpc = await supabase.rpc('get_activity_log', { p_limit: limit });
    if (!rpc.error && Array.isArray(rpc.data)) {
      data = rpc.data;
    } else {
      const table = await supabase
        .from('activity_log')
        .select('id, user_id, actor_role, action, module, entity_kind, entity_ref, details, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);
      data = table.data;
      error = table.error || rpc.error;
    }
    if (error || !data) {
      console.error('Server activity log read failed:', error?.message || error);
      return { logs: null, error: error?.message || 'تعذر قراءة سجل النشاط من الخادم' };
    }
    return { error: null, logs: data.map((row: any) => ({
      id: row.id,
      userId: row.user_id || '',
      userName: row.details?.actor_name || (row.user_id ? 'مستخدم' : 'النظام'),
      userRole: (row.actor_role || 'manager') as UserLog['userRole'],
      action: row.action || '',
      details: typeof row.details?.text === 'string'
        ? row.details.text
        : [row.entity_kind, row.entity_ref].filter(Boolean).join(' · '),
      module: row.module || row.entity_kind || '',
      timestamp: row.created_at,
    })) };
  },

  /** Clears only this device's display cache; server history is append-only. */
  clearLogs: () => {
    localStorage.removeItem(LOG_KEY);
  },
};
