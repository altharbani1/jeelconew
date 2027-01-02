import { User, UserLog } from '../types';
import { supabase } from './supabaseClient';
import { redactLogText } from '../lib/companyAssets.mjs';

const LOG_KEY = 'jilco_user_logs';

/**
 * Trigger-written audit rows carry the raw operation (insert/update/delete)
 * and table/collection name. Present them in Arabic at mapping time; client
 * events already carry Arabic action/module text and pass through untouched.
 */
const TRIGGER_ACTION_LABELS: Record<string, string> = {
  insert: 'إنشاء',
  update: 'تعديل',
  delete: 'حذف',
};
const MODULE_LABELS: Record<string, string> = {
  customers: 'العملاء',
  contracts: 'العقود',
  quotes: 'عروض الأسعار',
  invoices: 'المحاسبة',
  receipts: 'المحاسبة',
  jilco_expenses_archive: 'المصروفات',
  jilco_purchase_invoices: 'المشتريات',
  jilco_suppliers: 'الموردون',
  jilco_inventory_transactions: 'المخزون',
  jilco_supplier_products: 'المخزون',
  jilco_projects: 'المشاريع',
  jilco_phases: 'المشاريع',
  subcontracts: 'عقود الباطن',
  financial_claims: 'المطالبات',
  documents: 'الوثائق',
  app_users: 'المستخدمون',
};
const moduleLabel = (row: any): string => {
  // entity_kind holds the collection for realtime rows (module is then the
  // storage table); for client events it is 'client_event' and module holds
  // the Arabic section, so try entity_kind first, then module.
  for (const key of [row.entity_kind, row.module]) {
    if (typeof key !== 'string' || !key) continue;
    if (MODULE_LABELS[key]) return MODULE_LABELS[key];
    if (key.startsWith('jilco_hr_')) return 'الموظفون';
  }
  return row.module || row.entity_kind || '';
};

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
    // Keep each read's own error (source + code) instead of collapsing to
    // whichever came last: «تعذر القراءة» alone cannot distinguish an RPC
    // permission failure from a table/RLS failure in the live report.
    const describeError = (source: 'rpc' | 'table', err: any): string => {
      if (!err) return `${source}: no data returned`;
      const code = err.code ? `[${err.code}]` : '';
      return `${source}${code}: ${err.message || String(err)}`;
    };
    let rpc: { data: any; error: any };
    try {
      rpc = await supabase.rpc('get_activity_log', { p_limit: limit });
    } catch (err) {
      rpc = { data: null, error: err };
    }
    if (!rpc.error && Array.isArray(rpc.data)) {
      data = rpc.data;
    } else {
      let table: { data: any; error: any };
      try {
        table = await supabase
          .from('activity_log')
          .select('id, user_id, actor_role, action, module, entity_kind, entity_ref, details, created_at')
          .order('created_at', { ascending: false })
          .limit(limit);
      } catch (err) {
        table = { data: null, error: err };
      }
      // Only a failure of BOTH reads is an error: a successful table read
      // must not be thrown away because the RPC failed (that collapsed the
      // visible log from the recorded server events to the device cache).
      if (!table.error && Array.isArray(table.data)) {
        data = table.data;
      } else if (!data) {
        const error = `${describeError('rpc', rpc.error)}؛ ${describeError('table', table.error)}`;
        console.error('Server activity log read failed:', error);
        return { logs: null, error };
      }
    }
    if (!data) {
      const error = describeError('rpc', rpc.error);
      console.error('Server activity log read failed:', error);
      return { logs: null, error };
    }
    return { error: null, logs: data.map((row: any) => {
      const label = moduleLabel(row);
      return {
        id: row.id,
        userId: row.user_id || '',
        userName: row.details?.actor_name || (row.user_id ? 'مستخدم' : 'النظام'),
        userRole: (row.actor_role || 'manager') as UserLog['userRole'],
        action: TRIGGER_ACTION_LABELS[String(row.action || '').toLowerCase()] || row.action || '',
        details: typeof row.details?.text === 'string'
          ? row.details.text
          : [label, row.entity_ref].filter(Boolean).join(' · '),
        module: label,
        timestamp: row.created_at,
      };
    }) };
  },

  /** Clears only this device's display cache; server history is append-only. */
  clearLogs: () => {
    localStorage.removeItem(LOG_KEY);
  },
};
