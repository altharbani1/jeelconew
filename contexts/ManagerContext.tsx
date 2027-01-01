import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useCloudSync } from '../lib/useCloudSync';
import { useSupabaseAuth } from './SupabaseAuthContext';
import {
  BANK_ACCOUNTS_COLLECTION, APPROVALS_COLLECTION, APPROVAL_SETTINGS_COLLECTION,
} from '../lib/managerDashboard.mjs';

interface ManagerContextType {
  bankAccounts: any[];
  approvals: any[];
  approvalSettings: any[];
  setBankAccounts: React.Dispatch<React.SetStateAction<any[]>>;
  setApprovals: React.Dispatch<React.SetStateAction<any[]>>;
  setApprovalSettings: React.Dispatch<React.SetStateAction<any[]>>;
  saveManagerRecord: (collection: string, id: string, data: any) => Promise<boolean>;
  deleteManagerRecord: (collection: string, id: string) => Promise<boolean>;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const ManagerContext = createContext<ManagerContextType | undefined>(undefined);

export const ManagerProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { user: cloudUser } = useSupabaseAuth();
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [approvalSettings, setApprovalSettings] = useState<any[]>([]);

  const modules = [
    { collection: BANK_ACCOUNTS_COLLECTION, stateSetter: setBankAccounts },
    { collection: APPROVALS_COLLECTION, stateSetter: setApprovals },
    { collection: APPROVAL_SETTINGS_COLLECTION, stateSetter: setApprovalSettings },
  ];
  const { syncStatus, saveRecord, deleteRecord } = useCloudSync(modules, cloudUser?.id);

  return (
    <ManagerContext.Provider value={{
      bankAccounts, approvals, approvalSettings,
      setBankAccounts, setApprovals, setApprovalSettings,
      saveManagerRecord: saveRecord, deleteManagerRecord: deleteRecord, syncStatus,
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
