import { useSupabaseAuth } from './SupabaseAuthContext';
import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useCloudSync } from '../lib/useCloudSync';
import { cacheScope } from '../lib/cachePolicy.mjs';
import { gateModules } from '../lib/permissionGate';

interface ElevatorContextType {
    elevators: any[];
    setElevators: React.Dispatch<React.SetStateAction<any[]>>;
    saveElevatorRecord: (collection: string, id: string, data: any) => Promise<boolean>;
    deleteElevatorRecord: (collection: string, id: string) => Promise<boolean>;
    syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const ElevatorContext = createContext<ElevatorContextType | undefined>(undefined);

export const ElevatorProvider: React.FC<{ children: ReactNode; enabled?: boolean }> = ({ children, enabled }) => {
    const [elevators, setElevators] = useState<any[]>([]);

    const { user: cloudUser } = useSupabaseAuth();
    const modules = gateModules(cloudUser, [
        { collection: 'jilco_smart_elevators', stateSetter: setElevators, permissions: ['view_smart_elevator'] }
    ]);

    const { syncStatus, saveRecord, deleteRecord } = useCloudSync(modules, cacheScope(cloudUser?.company_id, cloudUser?.id), { enabled });

    return (
        <ElevatorContext.Provider value={{
            elevators,
            setElevators,
            saveElevatorRecord: saveRecord,
            deleteElevatorRecord: deleteRecord,
            syncStatus
        }}>
            {children}
        </ElevatorContext.Provider>
    );
};

export const useElevator = () => {
    const context = useContext(ElevatorContext);
    if (context === undefined) throw new Error('useElevator must be used within an ElevatorProvider');
    return context;
};
