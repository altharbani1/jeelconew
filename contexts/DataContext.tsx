import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { useSupabaseAuth } from './SupabaseAuthContext';
import { normalizeSpecsDatabase } from '../lib/specsDatabase';
import { loadSpecsSnapshot, saveSpecsSnapshot, SpecsSnapshot } from '../services/specsService';
import { cloudService } from '../services/cloudService';

interface DataContextType {
    config: any;
    setConfig: React.Dispatch<React.SetStateAction<any>>;
    saveSpecsDb: (data: any) => Promise<boolean>;
    saveConfig: (data: any) => Promise<boolean>;
    saveRecord: (collection: string, id: string, data: any) => Promise<boolean>;
    deleteRecordLocallyAndCloud: (collection: string, id: string) => Promise<boolean>;
    migrateAllLocalData: () => Promise<boolean>;
    syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
    specsDb: any;
    specsError: string;
    reloadSpecsDb: () => Promise<void>;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

export const DataProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [config, setConfig] = useState<any>(null);
    const configSaveQueue = useRef<Promise<boolean>>(Promise.resolve(true));
    const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');

    const { user } = useSupabaseAuth();
    const identity = user?.id && user?.company_id ? user.company_id + ':' + user.id : null;
    const identityRef = useRef(identity);
    identityRef.current = identity;
    const specsSnapshot = useRef<SpecsSnapshot | null | undefined>(undefined);
    const specsSaving = useRef(false);
    const [specsError, setSpecsError] = useState('');
    const [specsDb, setSpecsDb] = useState<any>({});

    useEffect(() => {
        // Config only — module data is handled by specialized contexts (SalesContext, ProjectContext, etc.)
        loadConfig();

    }, []);

    const loadConfig = async () => {
        // 1. Local first (fast)
        const localConfig = localStorage.getItem('jilco_quote_data');
        if (localConfig) {
            try { setConfig(JSON.parse(localConfig).config); } catch (e) { }
        }
        // 2. Sync from cloud
        try {
            const cloudConfig = await cloudService.loadCompanyConfig();
            // A cloud read that started before the user edited the profile must
            // not replace that newer local draft when it finally resolves.
            if (cloudConfig && localStorage.getItem('jilco_quote_data') === localConfig) {
                setConfig(cloudConfig);
                // Legacy document modules read this cache when they open.
                const cached = JSON.parse(localConfig || '{}');
                localStorage.setItem('jilco_quote_data', JSON.stringify({ ...cached, config: cloudConfig }));
            }
        } catch (e) {
            console.error('Failed to load config from cloud:', e);
        }
    };

    const loadSpecsDb = async () => {
        if (!identity || !user?.company_id) return;
        const capturedIdentity = identity;
        try {
            const snapshot = await loadSpecsSnapshot(user.company_id);
            if (identityRef.current !== capturedIdentity) return;
            specsSnapshot.current = snapshot;
            const normalized = normalizeSpecsDatabase(snapshot?.raw);
            setSpecsDb(normalized);
            setSpecsError('');
            localStorage.setItem('jilco_specs_db::' + capturedIdentity, JSON.stringify(normalized));
        } catch {
            if (identityRef.current === capturedIdentity) setSpecsError('تعذر تحميل المواصفات من السحابة. حدّث البيانات قبل الحفظ.');
        }
    };

    useEffect(() => {
        setSpecsDb({});
        specsSnapshot.current = undefined;
        setSpecsError('');
        if (!identity) return;
        try {
            const cached = JSON.parse(localStorage.getItem('jilco_specs_db::' + identity) || '{}');
            setSpecsDb(normalizeSpecsDatabase(cached));
        } catch { /* Cloud data remains authoritative. */ }
        void loadSpecsDb();
    }, [identity]);

    // Generic Save — used by modules without a dedicated context (e.g., SpecsManager, SmartElevator)
    const saveRecord = async (collection: string, id: string, recordData: any): Promise<boolean> => {
        setSyncStatus('syncing');
        try {
            const success = await cloudService.saveRecord(collection, id, recordData);

            if (!success) { setSyncStatus('error'); return false; }
            // Keep local cache fresh
            const localArray = JSON.parse(localStorage.getItem(collection) || '[]');
            const localRecord = recordData?.id ? recordData : { id, ...recordData };
            const exists = localArray.find((q: any) => (q.id || q.number) === id);
            const updatedLocalArray = exists
                ? localArray.map((q: any) => (q.id || q.number) === id ? localRecord : q)
                : [localRecord, ...localArray];
            localStorage.setItem(collection, JSON.stringify(updatedLocalArray));

            setSyncStatus(success ? 'synced' : 'error');
            return success;
        } catch (e) {
            setSyncStatus('error');
            return false;
        }
    };

    const deleteRecordLocallyAndCloud = async (collection: string, id: string): Promise<boolean> => {
        setSyncStatus('syncing');
        try {
            const localArray = JSON.parse(localStorage.getItem(collection) || '[]');
            localStorage.setItem(collection, JSON.stringify(
                localArray.filter((q: any) => (q.id || q.number) !== id)
            ));
            const success = await cloudService.deleteRecord(collection, id);
            setSyncStatus(success ? 'synced' : 'error');
            return success;
        } catch (e) {
            setSyncStatus('error');
            return false;
        }
    };

    const saveConfig = async (configData: any): Promise<boolean> => {
        setConfig(configData);
        try {
            const existingData = JSON.parse(localStorage.getItem('jilco_quote_data') || '{}');
            existingData.config = configData;
            localStorage.setItem('jilco_quote_data', JSON.stringify(existingData));
        } catch (error) {
            console.error('Company config local cache save failed:', error);
            // Large logo/stamp previews can exceed browser storage; still save to the cloud.
        }
        // Preserve edit order when an automatic save overlaps another save.
        const queuedSave = configSaveQueue.current.catch(() => false).then(() => cloudService.saveCompanyConfig(configData));
        configSaveQueue.current = queuedSave;
        const success = await queuedSave;
        setSyncStatus(success ? 'synced' : 'error');
        return success;
    };

    const saveSpecsDb = async (specsData: any): Promise<boolean> => {
        if (!identity || !user?.company_id || specsSaving.current || specsSnapshot.current === undefined) {
            setSpecsError('انتظر تحميل المواصفات من السحابة قبل الحفظ.');
            return false;
        }
        const capturedIdentity = identity;
        specsSaving.current = true;
        setSyncStatus('syncing');
        try {
            const normalized = normalizeSpecsDatabase(specsData);
            const snapshot = await saveSpecsSnapshot(user.company_id, specsSnapshot.current, normalized);
            if (identityRef.current !== capturedIdentity) return false;
            specsSnapshot.current = snapshot;
            setSpecsDb(normalized);
            setSpecsError('');
            try { localStorage.setItem('jilco_specs_db::' + capturedIdentity, JSON.stringify(normalized)); } catch {}
            setSyncStatus('synced');
            return true;
        } catch (error) {
            if (identityRef.current === capturedIdentity) {
                setSpecsError(error instanceof Error ? error.message : 'تعذر حفظ المواصفات. تحقق من الاتصال وحدّث البيانات.');
                setSyncStatus('error');
            }
            return false;
        } finally { specsSaving.current = false; }
    };

    // One-time migration: push all localStorage data to Supabase cloud
    const migrateAllLocalData = async (): Promise<boolean> => {
        setSyncStatus('syncing');
        try {
            const collectionsToMigrate = [
                'jilco_invoices_archive', 'jilco_receipts_archive',
                'jilco_contracts_archive', 'jilco_customers', 'jilco_projects', 'jilco_phases',
                'jilco_expenses_archive', 'jilco_claims_archive', 'jilco_documents',
                'jilco_warranties_archive', 'jilco_hr_employees', 'jilco_hr_commissions',
                'jilco_smart_elevators', 'jilco_suppliers', 'jilco_supplier_products',
                'jilco_purchase_invoices', 'jilco_supplier_payments', 'jilco_inventory_transactions',
                'jilco_maintenance_contracts', 'jilco_maintenance_tickets', 'jilco_maintenance_ticket_events', 'jilco_maintenance_part_usages', 'jilco_maintenance_visits'
            ];

            let totalMigrated = 0;
            let failedRecords = 0;
            for (const collection of collectionsToMigrate) {
                const localData = localStorage.getItem(collection);
                if (localData) {
                    const parsedArray = JSON.parse(localData);
                    if (Array.isArray(parsedArray)) {
                        for (const item of parsedArray) {
                            const itemId = item.id || item.number || (Date.now().toString() + Math.random().toString(36).substring(7));
                            const saved = await cloudService.saveRecord(collection, itemId, item);
                            if (saved) totalMigrated++;
                            else failedRecords++;
                        }
                    }
                }
            }

            console.log(`✅ Migration Complete: Migrated ${totalMigrated} records.`);
            setSyncStatus(failedRecords > 0 ? 'error' : 'synced');
            return failedRecords === 0;
        } catch (e) {
            console.error('Migration failed:', e);
            setSyncStatus('error');
            return false;
        }
    };

    // When an existing Chrome installation opens the new cloud-backed build,
    // migrate its local records once after authentication. The marker prevents
    // repeated uploads while keeping the original localStorage untouched.
    useEffect(() => {
        const migrationMarker = 'jilco_cloud_migration_v6';
        if (localStorage.getItem(migrationMarker)) return;
        const sourceKeys = [
            'jilco_customers', 'jilco_projects', 'jilco_invoices_archive', 'jilco_receipts_archive',
            'jilco_maintenance_contracts', 'jilco_maintenance_tickets', 'jilco_maintenance_ticket_events', 'jilco_maintenance_part_usages', 'jilco_maintenance_visits'
        ];
        const hasLocalRecords = sourceKeys.some((key) => {
            const raw = localStorage.getItem(key);
            try { return Array.isArray(JSON.parse(raw || 'null')) && JSON.parse(raw || '[]').length > 0; } catch { return false; }
        });
        if (!hasLocalRecords) return;
        void migrateAllLocalData().then((ok) => {
            if (ok) localStorage.setItem(migrationMarker, new Date().toISOString());
        });
    }, []);

    return (
        <DataContext.Provider value={{
            config, setConfig,
            specsDb, specsError, reloadSpecsDb: loadSpecsDb,
            saveRecord, deleteRecordLocallyAndCloud,
            saveConfig, saveSpecsDb,
            migrateAllLocalData, syncStatus
        }}>
            {children}
        </DataContext.Provider>
    );
};

export const useData = () => {
    const context = useContext(DataContext);
    if (context === undefined) {
        throw new Error('useData must be used within a DataProvider');
    }
    return context;
};
