import { useSupabaseAuth } from './SupabaseAuthContext';
import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useCloudSync } from '../lib/useCloudSync';
import { gateModules } from '../lib/permissionGate';
import { cacheScope } from '../lib/cachePolicy.mjs';
import { SupplierProduct, InventoryTransaction } from '../types';

interface InventoryContextType {
    supplierProducts: SupplierProduct[];
    inventoryTransactions: InventoryTransaction[];
    setSupplierProducts: React.Dispatch<React.SetStateAction<SupplierProduct[]>>;
    setInventoryTransactions: React.Dispatch<React.SetStateAction<InventoryTransaction[]>>;
    saveInventoryRecord: (collection: string, id: string, data: any) => Promise<boolean>;
    deleteInventoryRecord: (collection: string, id: string) => Promise<boolean>;
    syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const InventoryContext = createContext<InventoryContextType | undefined>(undefined);

export const InventoryProvider: React.FC<{ children: ReactNode; enabled?: boolean }> = ({ children, enabled }) => {
    const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
    const [inventoryTransactions, setInventoryTransactions] = useState<InventoryTransaction[]>([]);

    const { user: cloudUser } = useSupabaseAuth();
    const permissions = ['view_inventory', 'view_purchases', 'view_maintenance', 'view_reports', 'view_manager_dashboard', 'view_projects'];
    const modules = gateModules(cloudUser, [
        { collection: 'jilco_supplier_products', stateSetter: setSupplierProducts as React.Dispatch<React.SetStateAction<any[]>>, permissions },
        { collection: 'jilco_inventory_transactions', stateSetter: setInventoryTransactions as React.Dispatch<React.SetStateAction<any[]>>, permissions }
    ]);

    const { syncStatus, saveRecord, deleteRecord } = useCloudSync(modules, cacheScope(cloudUser?.company_id, cloudUser?.id), { enabled });

    return (
        <InventoryContext.Provider value={{
            supplierProducts,
            inventoryTransactions,
            setSupplierProducts,
            setInventoryTransactions,
            saveInventoryRecord: saveRecord,
            deleteInventoryRecord: deleteRecord,
            syncStatus
        }}>
            {children}
        </InventoryContext.Provider>
    );
};

export const useInventory = () => {
    const context = useContext(InventoryContext);
    if (!context) throw new Error('useInventory must be used within an InventoryProvider');
    return context;
};
