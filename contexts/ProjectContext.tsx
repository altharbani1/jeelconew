import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useSupabaseAuth } from './SupabaseAuthContext';
import { useCloudSync } from '../lib/useCloudSync';
import { gateModules } from '../lib/permissionGate';
import { cacheScope } from '../lib/cachePolicy.mjs';

interface ProjectContextType {
    projects: any[];
    phases: any[];
    contracts: any[];
    expenses: any[];
    claims: any[];
    documents: any[];
    warranties: any[];
    setProjects: React.Dispatch<React.SetStateAction<any[]>>;
    setPhases: React.Dispatch<React.SetStateAction<any[]>>;
    setContracts: React.Dispatch<React.SetStateAction<any[]>>;
    setExpenses: React.Dispatch<React.SetStateAction<any[]>>;
    setClaims: React.Dispatch<React.SetStateAction<any[]>>;
    setDocuments: React.Dispatch<React.SetStateAction<any[]>>;
    setWarranties: React.Dispatch<React.SetStateAction<any[]>>;
    saveProjectRecord: (collection: string, id: string, data: any) => Promise<boolean>;
    deleteProjectRecord: (collection: string, id: string) => Promise<boolean>;
    refreshProjects: () => Promise<void>;
    syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const ProjectContext = createContext<ProjectContextType | undefined>(undefined);

export const ProjectProvider: React.FC<{ children: ReactNode; enabled?: boolean }> = ({ children, enabled }) => {
    const { user } = useSupabaseAuth();
    const [projects, setProjects] = useState<any[]>([]);
    const [phases, setPhases] = useState<any[]>([]);
    const [contracts, setContracts] = useState<any[]>([]);
    const [expenses, setExpenses] = useState<any[]>([]);
    const [claims, setClaims] = useState<any[]>([]);
    const [documents, setDocuments] = useState<any[]>([]);
    const [warranties, setWarranties] = useState<any[]>([]);

    const modules = gateModules(user, [
        { collection: 'jilco_projects', stateSetter: setProjects, permissions: ['view_projects', 'view_contracts', 'view_subcontracts', 'view_maintenance', 'view_reports', 'view_manager_dashboard', 'view_purchases', 'view_expenses'] },
        { collection: 'jilco_phases', stateSetter: setPhases, permissions: ['view_projects', 'view_reports', 'view_manager_dashboard'] },
        { collection: 'jilco_contracts_archive', stateSetter: setContracts, permissions: ['view_contracts', 'view_claims', 'view_projects', 'view_reports', 'view_manager_dashboard', 'view_approvals', 'view_hr', 'view_warranties'] },
        { collection: 'jilco_expenses_archive', stateSetter: setExpenses, permissions: ['view_expenses', 'view_projects', 'view_reports', 'view_manager_dashboard', 'view_approvals'] },
        { collection: 'jilco_claims_archive', stateSetter: setClaims, permissions: ['view_claims', 'view_contracts', 'view_reports', 'view_manager_dashboard', 'view_approvals', 'view_projects', 'view_hr'] },
        { collection: 'jilco_documents', stateSetter: setDocuments, permissions: ['view_documents', 'view_projects', 'view_reports', 'view_manager_dashboard'] },
        { collection: 'jilco_warranties_archive', stateSetter: setWarranties, permissions: ['view_warranties', 'view_maintenance', 'view_reports', 'view_manager_dashboard'] }
    ]);

    const { syncStatus, saveRecord, deleteRecord, loadAll } = useCloudSync(modules, cacheScope(user?.company_id, user?.id), { enabled });

    return (
        <ProjectContext.Provider value={{
            projects, phases, contracts, expenses, claims, documents, warranties,
            setProjects, setPhases, setContracts, setExpenses, setClaims, setDocuments, setWarranties,
            saveProjectRecord: saveRecord,
            deleteProjectRecord: deleteRecord,
            refreshProjects: loadAll,
            syncStatus
        }}>
            {children}
        </ProjectContext.Provider>
    );
};

export const useProject = () => {
    const context = useContext(ProjectContext);
    if (context === undefined) throw new Error('useProject must be used within a ProjectProvider');
    return context;
};
