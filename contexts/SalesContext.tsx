import React, { createContext, useContext, useState, ReactNode } from 'react';
import { useCloudSync } from '../lib/useCloudSync';
import { cacheScope } from '../lib/cachePolicy.mjs';
import { useSupabaseAuth } from './SupabaseAuthContext';
import { gateModules } from '../lib/permissionGate';

interface SalesContextType {
    quotes: any[];
    customers: any[];
    invoices: any[];
    receipts: any[];
    taxNotes: any[];
    setQuotes: React.Dispatch<React.SetStateAction<any[]>>;
    setCustomers: React.Dispatch<React.SetStateAction<any[]>>;
    setInvoices: React.Dispatch<React.SetStateAction<any[]>>;
    setReceipts: React.Dispatch<React.SetStateAction<any[]>>;
    setTaxNotes: React.Dispatch<React.SetStateAction<any[]>>;
    saveSalesRecord: (collection: string, id: string, data: any, previousCustomer?: { status: string; notes: unknown[] }) => Promise<boolean>;
    deleteSalesRecord: (collection: string, id: string) => Promise<boolean>;
    voidInvoiceRecord: (id: string, reason: string) => Promise<boolean>;
    reserveInvoiceNumber: (year: number) => Promise<string>;
    saveQuote: (id: string, quote: any) => Promise<boolean>;
    deleteQuote: (id: string) => Promise<boolean>;
    syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const SalesContext = createContext<SalesContextType | undefined>(undefined);

export const SalesProvider: React.FC<{ children: ReactNode; enabled?: boolean }> = ({ children, enabled }) => {
    const { user: cloudUser } = useSupabaseAuth();
    const [quotes, setQuotes] = useState<any[]>([]);
    const [customers, setCustomers] = useState<any[]>([]);
    const [invoices, setInvoices] = useState<any[]>([]);
    const [receipts, setReceipts] = useState<any[]>([]);
    const [taxNotes, setTaxNotes] = useState<any[]>([]);

    const modules = gateModules(cloudUser, [
        { collection: 'jilco_quotes_archive', stateSetter: setQuotes, permissions: ['view_quotes', 'view_contracts', 'view_reports', 'view_manager_dashboard', 'view_approvals'] },
        { collection: 'jilco_customers', stateSetter: setCustomers, permissions: ['view_customers', 'view_quotes', 'view_invoices', 'view_contracts', 'view_claims', 'view_receipts', 'view_reports', 'view_manager_dashboard'] },
        { collection: 'jilco_invoices_archive', stateSetter: setInvoices, permissions: ['view_invoices', 'view_receipts', 'view_reports', 'view_manager_dashboard', 'view_approvals', 'view_projects', 'view_claims'] },
        { collection: 'jilco_receipts_archive', stateSetter: setReceipts, permissions: ['view_receipts', 'view_invoices', 'view_reports', 'view_manager_dashboard', 'view_approvals', 'view_projects', 'view_claims'] },
        { collection: 'jilco_tax_notes', stateSetter: setTaxNotes, permissions: ['view_invoices', 'view_receipts', 'view_reports', 'view_manager_dashboard'] }
    ]);

    // SupabaseAuthContext contains the verified cloud identity, unlike a local
    // session mirror that may still refer to the previous user during startup.
    const { syncStatus, saveRecord, deleteRecord, voidInvoiceRecord, reserveInvoiceNumber } = useCloudSync(modules, cacheScope(cloudUser?.company_id, cloudUser?.id), { enabled });

    const saveSalesRecord = (collection: string, id: string, data: any, previousCustomer?: { status: string; notes: unknown[] }) =>
        saveRecord(collection, id, data, previousCustomer);

    const deleteSalesRecord = (collection: string, id: string) =>
        deleteRecord(collection, id);

    const saveQuote = (id: string, data: any) =>
        saveRecord('jilco_quotes_archive', id, data);

    const deleteQuote = (id: string) =>
        deleteRecord('jilco_quotes_archive', id);

    return (
        <SalesContext.Provider value={{
            quotes, customers, invoices, receipts, taxNotes,
            setQuotes, setCustomers, setInvoices, setReceipts, setTaxNotes,
            saveSalesRecord, deleteSalesRecord, voidInvoiceRecord, reserveInvoiceNumber, saveQuote, deleteQuote, syncStatus
        }}>
            {children}
        </SalesContext.Provider>
    );
};

export const useSales = () => {
    const context = useContext(SalesContext);
    if (!context) throw new Error('useSales must be used within a SalesProvider');
    return context;
};
