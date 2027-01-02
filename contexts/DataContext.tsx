import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { useSupabaseAuth } from './SupabaseAuthContext';
import { normalizeSpecsDatabase } from '../lib/specsDatabase';
import { loadSpecsSnapshot, saveSpecsSnapshot, SpecsSnapshot } from '../services/specsService';
import { cloudService } from '../services/cloudService';
import { configForSave, assetReferenceForSave, isDisplayableAssetUrl } from '../lib/companyAssets.mjs';

// A config shown to the UI must never carry a non-displayable logo/stamp
// (`storage:` ref or an expired signed Storage URL) into an <img>: null
// the preview value and keep the durable reference in logoRef/stampRef
// so a later save never erases the uploaded asset. Inline data: copies
// and external https URLs stay as they are. With `strict` (resolution
// failed), even our own signed Storage URLs are nulled, because a
// failed re-sign means the cached one is most likely expired.
const sanitizeConfigAssets = (cfg: any, companyId?: string | null, strict = false) => {
    if (!cfg || typeof cfg !== 'object') return cfg;
    const out = { ...cfg };
    for (const field of ['logo', 'stamp'] as const) {
        const refKey = `${field}Ref`;
        const value = out[field];
        if (typeof value !== 'string' || !value.trim()) continue;
        const isOwnStorageUrl = /^https:\/\//i.test(value) && value.includes('/jilco-assets/');
        if (isDisplayableAssetUrl(value) && !(strict && isOwnStorageUrl)) continue;
        const derived = assetReferenceForSave(value, companyId);
        out[refKey] = out[refKey]
            || (typeof derived === 'string' && derived.startsWith('storage:') ? derived : null);
        out[field] = null;
    }
    return out;
};

interface DataContextType {
    config: any;
    setConfig: React.Dispatch<React.SetStateAction<any>>;
    saveSpecsDb: (data: any) => Promise<boolean>;
    saveConfig: (data: any) => Promise<boolean>;
    reloadConfig: () => Promise<void>;
    saveRecord: (collection: string, id: string, data: any) => Promise<boolean>;
    deleteRecordLocallyAndCloud: (collection: string, id: string) => Promise<boolean>;
    migrateAllLocalData: () => Promise<boolean>;
    syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
    specsDb: any;
    specsError: string;
    reloadSpecsDb: () => Promise<void>;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

export const DataProvider: React.FC<{ children: ReactNode; specsEnabled?: boolean }> = ({ children, specsEnabled }) => {
    const [config, setConfig] = useState<any>(null);
    const configSaveQueue = useRef<Promise<boolean>>(Promise.resolve(true));
    // Bumped on every local config save. A cloud read only yields to a
    // save that started after the read began — not to any change in the
    // cache text (our own cache rewrite, another tab, quota trimming),
    // which used to silently discard the authoritative cloud config.
    const configSaveCount = useRef(0);
    const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');

    const { user } = useSupabaseAuth();
    const identity = user?.id && user?.company_id ? user.company_id + ':' + user.id : null;
    const identityRef = useRef(identity);
    identityRef.current = identity;
    const specsSnapshot = useRef<SpecsSnapshot | null | undefined>(undefined);
    const specsSaving = useRef(false);
    const [specsError, setSpecsError] = useState('');
    const [specsDb, setSpecsDb] = useState<any>({});

    // Reload whenever the signed-in identity appears/changes: the first
    // mount can race session restore, and a config read that failed then
    // must not leave the whole session on a stale local cache (expired
    // signed logo/stamp URLs rendered as blank previews and prints).
    useEffect(() => {
        if (!identity) return;
        void loadConfig();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [identity]);

    const loadConfig = async () => {
        const capturedIdentity = identityRef.current;
        const capturedSaveCount = configSaveCount.current;
        const companyId = user?.company_id;
        // 1. Local first (fast), but resolve logo/stamp before showing:
        // the cache may hold an expired signed URL or a durable
        // `storage:` reference, neither of which an <img> can load.
        const localConfig = localStorage.getItem('jilco_quote_data');
        if (localConfig) {
            try {
                const cachedConfig = JSON.parse(localConfig).config;
                if (cachedConfig) {
                    // On resolution failure show a sanitized cache
                    // (logo/stamp nulled, refs kept), never the raw
                    // cache: a raw `storage:` ref or expired signed
                    // URL in an <img> is the broken-preview bug.
                    const resolved = await cloudService.resolveConfigImages(cachedConfig)
                        .then((cfg: any) => sanitizeConfigAssets(cfg, companyId))
                        .catch(() => sanitizeConfigAssets(cachedConfig, companyId, true));
                    if (identityRef.current === capturedIdentity) setConfig(resolved);
                }
            } catch (e) { }
        }
        // 2. Sync from cloud (authoritative)
        try {
            const cloudConfig = await cloudService.loadCompanyConfig();
            if (!cloudConfig || identityRef.current !== capturedIdentity) return;
            // A cloud read that started before the user saved a newer
            // profile must not replace that draft when it resolves.
            // The save counter decides this; a mere change in the
            // cache text no longer discards the cloud result.
            if (configSaveCount.current === capturedSaveCount) {
                setConfig(sanitizeConfigAssets(cloudConfig, companyId));
                try {
                    const cached = JSON.parse(localStorage.getItem('jilco_quote_data') || '{}');
                    // Cache durable `storage:` refs, never signed URLs:
                    // a cached signed URL expires and breaks previews.
                    localStorage.setItem('jilco_quote_data', JSON.stringify({
                        ...cached, config: configForSave(cloudConfig, companyId),
                    }));
                } catch (e) {
                    // Storage quota (large inline images) must not
                    // fail the load; the cloud config is already shown.
                    console.error('Company config cache write failed:', e);
                }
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
        // Specs load only when a section that reads them opens (C-02);
        // company config above stays eager because print headers need it.
        if (!identity || !specsEnabled) return;
        try {
            const cached = JSON.parse(localStorage.getItem('jilco_specs_db::' + identity) || '{}');
            setSpecsDb(normalizeSpecsDatabase(cached));
        } catch { /* Cloud data remains authoritative. */ }
        void loadSpecsDb();
    }, [identity, specsEnabled]);

    // Generic Save — used by modules without a dedicated context (e.g., SpecsManager, SmartElevator)
    const saveRecord = async (collection: string, id: string, recordData: any): Promise<boolean> => {
        setSyncStatus('syncing');
        try {
            const success = await cloudService.saveRecordWithCurrentVersion(collection, id, recordData);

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
        configSaveCount.current += 1;
        setConfig(sanitizeConfigAssets(configData, user?.company_id));
        try {
            const existingData = JSON.parse(localStorage.getItem('jilco_quote_data') || '{}');
            // Cache durable `storage:` refs, not expiring signed URLs.
            existingData.config = configForSave(configData, user?.company_id);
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

    // Explicit import only. Maintenance is server-authoritative across devices.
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
                            const saved = await cloudService.saveRecordWithCurrentVersion(collection, itemId, item);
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

    // The legacy browser cache is not scoped to an account. Never replay it at login.
    // Imports remain an explicit administrator action.

    return (
        <DataContext.Provider value={{
            config, setConfig,
            specsDb, specsError, reloadSpecsDb: loadSpecsDb,
            saveRecord, deleteRecordLocallyAndCloud,
            saveConfig, reloadConfig: loadConfig, saveSpecsDb,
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
