import { useSupabaseAuth } from './SupabaseAuthContext';
import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useCloudSync } from '../lib/useCloudSync';
import { gateModules } from '../lib/permissionGate';
import { cacheScope } from '../lib/cachePolicy.mjs';

interface PurchaseContextType {
    suppliers: any[];
    purchaseInvoices: any[];
    supplierPayments: any[];
    setSuppliers: React.Dispatch<React.SetStateAction<any[]>>;
    setPurchaseInvoices: React.Dispatch<React.SetStateAction<any[]>>;
    setSupplierPayments: React.Dispatch<React.SetStateAction<any[]>>;
    savePurchaseRecord: (collection: string, id: string, data: any) => Promise<boolean>;
    deletePurchaseRecord: (collection: string, id: string) => Promise<boolean>;
    syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const PurchaseContext = createContext<PurchaseContextType | undefined>(undefined);

export const PurchaseProvider: React.FC<{ children: ReactNode; enabled?: boolean }> = ({ children, enabled }) => {
    const [suppliers, setSuppliers] = useState<any[]>([]);
    const [purchaseInvoices, setPurchaseInvoices] = useState<any[]>([]);
    const [supplierPayments, setSupplierPayments] = useState<any[]>([]);

    const { user: cloudUser } = useSupabaseAuth();
    const permissions = ['view_purchases', 'view_inventory', 'view_reports', 'view_manager_dashboard', 'view_approvals', 'view_projects'];
    const modules = gateModules(cloudUser, [
        { collection: 'jilco_suppliers', stateSetter: setSuppliers, permissions },
        { collection: 'jilco_purchase_invoices', stateSetter: setPurchaseInvoices, permissions },
        { collection: 'jilco_supplier_payments', stateSetter: setSupplierPayments, permissions }
    ]);

    const { syncStatus, saveRecord, deleteRecord } = useCloudSync(modules, cacheScope(cloudUser?.company_id, cloudUser?.id), { enabled });

    return (
        <PurchaseContext.Provider value={{
            suppliers, purchaseInvoices, supplierPayments,
            setSuppliers, setPurchaseInvoices, setSupplierPayments,
            savePurchaseRecord: saveRecord,
            deletePurchaseRecord: deleteRecord,
            syncStatus
        }}>
            {children}
        </PurchaseContext.Provider>
    );
};

export const usePurchase = () => {
    const context = useContext(PurchaseContext);
    if (context === undefined) throw new Error('usePurchase must be used within a PurchaseProvider');
    return context;
};
