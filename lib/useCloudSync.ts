import { useState, useEffect, useRef, Dispatch, SetStateAction } from 'react';
import { cloudService } from '../services/cloudService';

interface SyncModule {
    collection: string;
    stateSetter: Dispatch<SetStateAction<any[]>>;
}

type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

const getLocalCacheKey = (collection: string, cacheScope?: string) =>
    cacheScope ? `${collection}::${cacheScope}` : null;

export const useCloudSync = (modules: SyncModule[], cacheScope?: string) => {
    const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
    const currentScope = useRef(cacheScope);
    currentScope.current = cacheScope;
    const loadVersion = useRef(0);

    // ✅ useRef لتجنب stale closure — يضمن وصول saveRecord/deleteRecord لأحدث stateSetters
    const modulesRef = useRef(modules);
    modulesRef.current = modules;

    const sortNewestFirst = (arr: any[]) => {
        return [...arr].sort((a, b) => {
            const dateA = new Date(a.createdAt || a.date || a.timestamp || 0).getTime();
            const dateB = new Date(b.createdAt || b.date || b.timestamp || 0).getTime();
            return dateB - dateA;
        });
    };

    useEffect(() => {
        const mods = modulesRef.current;
        // Clear the previous account's records before loading the next identity.
        mods.forEach(({ stateSetter }) => stateSetter([]));
        if (!cacheScope) { setSyncStatus('idle'); return; }
        let disposed = false;
        loadAllInternal(mods);

        // الاشتراك في التحديثات اللحظية لكل collection
        const unsubscribes = mods.map(({ collection, stateSetter }) =>
            cloudService.subscribeToCollection(collection, (payload) => {
                if (disposed || currentScope.current !== cacheScope) return;
                setSyncStatus('syncing');

                if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
                    const updatedRecord = payload.new;
                    stateSetter((prev: any[]) => {
                        const exists = prev.find(q => (q.id || q.number) === updatedRecord.record_id);
                        const newArr = exists
                            ? prev.map(q => (q.id || q.number) === updatedRecord.record_id ? updatedRecord.data : q)
                            : [updatedRecord.data, ...prev];
                        return sortNewestFirst(newArr);
                    });
                } else if (payload.eventType === 'DELETE') {
                    const deletedId = payload.old.record_id;
                    stateSetter((prev: any[]) => prev.filter(q => (q.id || q.number) !== deletedId));
                }

                setSyncStatus('synced');
            })
        );

        const refreshSubcontractCosts = () => { void loadAllInternal(modulesRef.current); };
        window.addEventListener('subcontract-data-changed', refreshSubcontractCosts);
        return () => {
            disposed = true;
            loadVersion.current += 1;
            unsubscribes.forEach(unsub => unsub());
            window.removeEventListener('subcontract-data-changed', refreshSubcontractCosts);
        };
    }, [cacheScope]); // eslint-disable-line react-hooks/exhaustive-deps

    const loadAllInternal = async (mods: SyncModule[]) => {
        if (!cacheScope || currentScope.current !== cacheScope) return;
        const version = ++loadVersion.current;
        const isCurrent = () => currentScope.current === cacheScope && version === loadVersion.current;
        setSyncStatus('syncing');
        try {
            await Promise.all(mods.map(async ({ collection, stateSetter }) => {
                // 1. محلي أولاً للسرعة
                const localKey = getLocalCacheKey(collection, cacheScope);
                const requiresFreshData = collection.startsWith('jilco_maintenance_') || collection === 'jilco_projects' || collection === 'jilco_phases';
                const localData = localKey && !requiresFreshData ? localStorage.getItem(localKey) : null;
                let localRecords: any[] = [];
                if (localData) {
                    try {
                        const parsedLocal = JSON.parse(localData);
                        localRecords = Array.isArray(parsedLocal) ? parsedLocal : [];
                        stateSetter(sortNewestFirst(localRecords));
                    } catch (e) { }
                }

                // 2. السحابة
                const cloudData = await cloudService.loadCollection(collection);
                if (!isCurrent()) return;
                if (cloudData && cloudData.length > 0) {
                    const parsed = cloudData.map((row: any) => {
                        const item = row.data;
                        // Loading records must never rewrite or delete cloud data.
                        if (collection !== 'jilco_contracts_archive') return item;

                        // Old relational rows did not persist payment terms or technical specs.
                        // Recover only fields that are still empty in the cloud from this browser's
                        // last full copy. Once saved, the cloud values become authoritative.
                        const local = localRecords.find((record: any) => {
                            const recordId = record.id || record.data?.id;
                            const itemId = item.id || item.data?.id;
                            const recordNumber = record.number || record.data?.number;
                            const itemNumber = item.number || item.data?.number;
                            return (recordId && itemId && recordId === itemId)
                                || (recordNumber && itemNumber && recordNumber === itemNumber);
                        });
                        if (!local) return item;
                        return {
                            ...local,
                            ...item,
                            data: {
                                ...local.data,
                                ...item.data,
                                paymentTerms: item.data?.paymentTerms?.length
                                    ? item.data.paymentTerms
                                    : (local.data?.paymentTerms || [])
                            },
                            specs: { ...(local.specs || {}), ...(item.specs || {}) }
                        };
                    });
                    stateSetter(sortNewestFirst(parsed));
                    if (localKey) localStorage.setItem(localKey, JSON.stringify(parsed));
                } else if (cloudData && localKey) {
                    // A successful empty cloud response is authoritative. Remove
                    // stale records for this same account instead of preserving them.
                    stateSetter([]);
                    localStorage.setItem(localKey, '[]');
                }
                // Failed cloud reads retain only this account's cached records.
            }));
            if (isCurrent()) setSyncStatus('synced');
        } catch (e) {
            if (!isCurrent()) return;
            console.error('useCloudSync loadAll error:', e);
            setSyncStatus('error');
        }
    };

    const applyInvoicePaymentUpdates = (updates: any[]) => {
        if (!updates.length) return;
        const invoiceModule = modulesRef.current.find(m => m.collection === 'jilco_invoices_archive');
        const apply = (records: any[]) => records.map(invoice => {
            const update = updates.find((item: any) =>
                (item.number && item.number === invoice.number)
                || (item.id && item.id === (invoice.id || invoice.number))
            );
            return update ? {
                ...invoice,
                ...(update.paidAmount !== undefined ? { paidAmount: Number(update.paidAmount) || 0 } : {}),
                ...(update.openingPaidAmount !== undefined ? { openingPaidAmount: Number(update.openingPaidAmount) || 0 } : {}),
                ...(update.status !== undefined ? { status: update.status } : {}),
                ...(update.voidReason !== undefined ? { voidReason: update.voidReason } : {}),
                ...(Array.isArray(update.items) ? { items: update.items } : {}),
                ...(update.grandTotal !== undefined ? { grandTotal: Number(update.grandTotal), discountAmount: Number(update.discountAmount) || 0 } : {}),
                ...(update.customerId !== undefined ? { customerId: update.customerId || undefined } : {})
            } : invoice;
        });

        invoiceModule?.stateSetter(prev => apply(prev));
        try {
            const key = getLocalCacheKey('jilco_invoices_archive', cacheScope);
            if (!key) return;
            const localInvoices = JSON.parse(localStorage.getItem(key) || '[]');
            localStorage.setItem(key, JSON.stringify(apply(Array.isArray(localInvoices) ? localInvoices : [])));
        } catch (error) {
            console.error('Failed to update cached invoice payment totals:', error);
        }
    };

    const matchesRecordId = (record: any, collection: string, id: string) =>
        (collection === 'jilco_receipts_archive' || collection === 'jilco_invoices_archive')
            ? (record.number || record.id) === id || record.id === id
            : (record.id || record.number) === id;

    const saveRecord = async (collection: string, id: string, data: any, previousCustomer?: { status: string; notes: unknown[] }): Promise<boolean> => {
        if (!cacheScope || currentScope.current !== cacheScope) return false;
        setSyncStatus('syncing');
        try {
            const mod = modulesRef.current.find(m => m.collection === collection);
            if (collection === 'jilco_projects' || collection === 'jilco_phases' || collection === 'jilco_customers' || collection.startsWith('jilco_hr_') || collection.startsWith('jilco_maintenance_') || collection === 'jilco_warranties_archive') {
                const saved = await cloudService.saveRecord(collection, id, data, previousCustomer, stored => { data = stored; });
                if (currentScope.current !== cacheScope) return saved;
                if (!saved) {
                    setSyncStatus('error');
                    return false;
                }
                const apply = (records: any[]) => sortNewestFirst(
                    records.some(record => matchesRecordId(record, collection, id))
                        ? records.map(record => matchesRecordId(record, collection, id) ? data : record)
                        : [data, ...records]
                );
                mod?.stateSetter(apply);
                try {
                    const key = getLocalCacheKey(collection, cacheScope);
                    if (key) {
                        const records = JSON.parse(localStorage.getItem(key) || '[]');
                        localStorage.setItem(key, JSON.stringify(apply(Array.isArray(records) ? records : [])));
                    }
                } catch (error) {
                    console.error('Cloud record saved, but its cache could not be updated:', error);
                }
                setSyncStatus('synced');
                return true;
            }
            if (collection === 'jilco_invoices_archive') {
                const result = await cloudService.saveInvoiceRecord(id, data);
                if (currentScope.current !== cacheScope) return result.success;
                if (!result.success || !result.invoice) {
                    setSyncStatus('error');
                    return false;
                }

                const saved = { ...data, ...result.invoice, customerId: result.invoice.customerId || undefined };
                const apply = (records: any[]) => sortNewestFirst(
                    records.some(record => matchesRecordId(record, collection, id))
                        ? records.map(record => matchesRecordId(record, collection, id) ? saved : record)
                        : [saved, ...records]
                );
                mod?.stateSetter(apply);
                try {
                    const key = getLocalCacheKey(collection, cacheScope);
                    const raw = key ? localStorage.getItem(key) : null;
                    let cached: unknown = [];
                    try {
                        cached = raw ? JSON.parse(raw) : [];
                    } catch {
                        // A malformed cache is replaceable after cloud confirmation.
                    }
                    if (key) localStorage.setItem(key, JSON.stringify(apply(Array.isArray(cached) ? cached : [])));
                } catch (error) {
                    console.error('Invoice saved, but its local cache could not be updated:', error);
                }
                setSyncStatus('synced');
                return true;
            }
            if (mod) {
                mod.stateSetter(prev => {
                    const exists = prev.find((q: any) => matchesRecordId(q, collection, id));
                    const newArr = exists ? prev.map((q: any) => matchesRecordId(q, collection, id) ? data : q) : [data, ...prev];
                    return sortNewestFirst(newArr);
                });
            }

            const localKey = getLocalCacheKey(collection, cacheScope);
            // Keep existing quote cache unchanged until cloud confirms a save.
            // The editor remains open on failure, but an unsaved record should
            // not reappear as a saved quote after a reload.
            if (localKey && collection !== 'jilco_quotes_archive') {
                const localArr = JSON.parse(localStorage.getItem(localKey) || '[]');
                const exists = localArr.find((q: any) => matchesRecordId(q, collection, id));
                const updated = exists
                    ? localArr.map((q: any) => matchesRecordId(q, collection, id) ? data : q)
                    : [data, ...localArr];
                localStorage.setItem(localKey, JSON.stringify(updated));
            }

            const result = collection === 'jilco_receipts_archive'
                ? await cloudService.saveReceiptWithInvoiceRecalculation(id, data)
                : { success: await cloudService.saveRecord(collection, id, data), invoices: [] };

            if (currentScope.current !== cacheScope) return result.success;
            if (result.success && localKey && (collection === 'jilco_quotes_archive' || collection === 'jilco_warranties_archive')) {
                const localArr = JSON.parse(localStorage.getItem(localKey) || '[]');
                const exists = localArr.find((q: any) => matchesRecordId(q, collection, id));
                const updated = exists
                    ? localArr.map((q: any) => matchesRecordId(q, collection, id) ? data : q)
                    : [data, ...localArr];
                localStorage.setItem(localKey, JSON.stringify(updated));
            }

            if (result.success) applyInvoicePaymentUpdates(result.invoices);

            setSyncStatus(result.success ? 'synced' : 'error');
            return result.success;
        } catch (e) {
            setSyncStatus('error');
            if (collection.startsWith('jilco_maintenance_')) {
                void loadAllInternal(modulesRef.current);
                throw e;
            }
            return false;
        }
    };

    const deleteRecord = async (collection: string, id: string): Promise<boolean> => {
        if (!cacheScope || currentScope.current !== cacheScope) return false;
        setSyncStatus('syncing');
        try {
            const result = collection === 'jilco_receipts_archive'
                ? await cloudService.deleteReceiptWithInvoiceRecalculation(id)
                : { success: await cloudService.deleteRecord(collection, id), invoices: [] };
            if (currentScope.current !== cacheScope) return result.success;
            if (!result.success) {
                setSyncStatus('error');
                return false;
            }

            const mod = modulesRef.current.find(m => m.collection === collection);
            if (mod) {
                mod.stateSetter(prev => prev.filter((q: any) => !matchesRecordId(q, collection, id)));
            }

            const localKey = getLocalCacheKey(collection, cacheScope);
            if (collection === 'jilco_receipts_archive' || collection.startsWith('jilco_maintenance_')) {
                try {
                    if (!localKey) return true;
                    const localArr = JSON.parse(localStorage.getItem(localKey) || '[]');
                    localStorage.setItem(localKey, JSON.stringify(
                        localArr.filter((q: any) => !matchesRecordId(q, collection, id))
                    ));
                } catch (error) {
                    console.error('Receipt was deleted in the cloud but the local cache could not be updated:', error);
                }
                applyInvoicePaymentUpdates(result.invoices);
            } else {
                if (!localKey) {
                    setSyncStatus('synced');
                    return true;
                }
                const localArr = JSON.parse(localStorage.getItem(localKey) || '[]');
                localStorage.setItem(localKey, JSON.stringify(
                    localArr.filter((q: any) => !matchesRecordId(q, collection, id))
                ));
            }

            setSyncStatus('synced');
            return true;
        } catch (e) {
            setSyncStatus('error');
            return false;
        }
    };

    const voidInvoiceRecord = async (id: string, reason: string): Promise<boolean> => {
        if (!cacheScope || currentScope.current !== cacheScope) return false;
        setSyncStatus('syncing');
        const saved = await cloudService.voidInvoiceRecord(id, reason.trim());
        if (currentScope.current !== cacheScope) return saved;
        if (saved) applyInvoicePaymentUpdates([{ id, number: id, status: 'cancelled', voidReason: reason.trim() }]);
        setSyncStatus(saved ? 'synced' : 'error');
        return saved;
    };

    return {
        syncStatus,
        saveRecord,
        deleteRecord,
        voidInvoiceRecord,
        reserveInvoiceNumber: (year: number) => cloudService.reserveInvoiceNumber(year),
        loadAll: () => loadAllInternal(modulesRef.current)
    };
};
