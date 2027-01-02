import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useCloudSync } from '../lib/useCloudSync';
import { cacheScope } from '../lib/cachePolicy.mjs';
import { useSupabaseAuth } from './SupabaseAuthContext';
import {
  BANK_ACCOUNTS_COLLECTION, APPROVALS_COLLECTION, APPROVAL_SETTINGS_COLLECTION,
} from '../lib/managerDashboard.mjs';
import { ACCOUNTING_PERIODS_COLLECTION } from '../lib/governance.mjs';

interface ManagerContextType {
  bankAccounts: any[];
  approvals: any[];
  approvalSettings: any[];
  accountingPeriods: any[];
  setBankAccounts: React.Dispatch<React.SetStateAction<any[]>>;
  setApprovals: React.Dispatch<React.SetStateAction<any[]>>;
  setApprovalSettings: React.Dispatch<React.SetStateAction<any[]>>;
  setAccountingPeriods: React.Dispatch<React.SetStateAction<any[]>>;
  saveManagerRecord: (collection: string, id: string, data: any) => Promise<boolean>;
  deleteManagerRecord: (collection: string, id: string) => Promise<boolean>;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const ManagerContext = createContext<ManagerContextType | undefined>(undefined);

export const ManagerProvider: React.FC<{ children: ReactNode; enabled?: boolean }> = ({ children, enabled }) => {
  const { user: cloudUser } = useSupabaseAuth();
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [approvalSettings, setApprovalSettings] = useState<any[]>([]);
  const [accountingPeriods, setAccountingPeriods] = useState<any[]>([]);

  // Only load (and cache) collections this user may view. Mirrors the
  // RLS rule in migration 20270102123000: admin everything; an explicit
  // custom permission list replaces role defaults; manager/accountant
  // have bank + approval access by default. view_manager_dashboard
  // alone no longer loads banks/approvals/limits.
  const canView = (permission: string) => {
    if (!cloudUser || cloudUser.status !== 'active') return false;
    if (cloudUser.role === 'admin') return true;
    if (Array.isArray(cloudUser.custom_permissions)) {
      return cloudUser.custom_permissions.includes(permission as never);
    }
    return cloudUser.role === 'manager' || cloudUser.role === 'accountant';
  };
  const modules = [
    ...(canView('view_bank_accounts')
      ? [{ collection: BANK_ACCOUNTS_COLLECTION, stateSetter: setBankAccounts }] : []),
    ...(canView('view_approvals')
      ? [
          { collection: APPROVALS_COLLECTION, stateSetter: setApprovals },
          { collection: APPROVAL_SETTINGS_COLLECTION, stateSetter: setApprovalSettings },
          { collection: ACCOUNTING_PERIODS_COLLECTION, stateSetter: setAccountingPeriods },
        ] : []),
  ];
  const { syncStatus, saveRecord, deleteRecord } = useCloudSync(modules, cacheScope(cloudUser?.company_id, cloudUser?.id), { enabled });

  // Approval limits are admin-only: a manager/accountant must not raise
  // their own limit. Enforced here, in the dashboard UI, and in SQL
  // (migration 20270102110000).
  const saveManagerRecord = async (collection: string, id: string, data: any) => {
    if (collection === APPROVAL_SETTINGS_COLLECTION && cloudUser?.role !== 'admin') return false;
    return saveRecord(collection, id, data);
  };

  return (
    <ManagerContext.Provider value={{
      bankAccounts, approvals, approvalSettings, accountingPeriods,
      setBankAccounts, setApprovals, setApprovalSettings, setAccountingPeriods,
      saveManagerRecord, deleteManagerRecord: deleteRecord, syncStatus,
    }}>
      {children}
    </ManagerContext.Provider>
  );
};

export const useManager = () => {
  const context = useContext(ManagerContext);
  if (context === undefined) throw new Error('useManager must be used within a ManagerProvider');
  return context;
};
