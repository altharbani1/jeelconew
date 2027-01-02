import { useState, useEffect, useRef, useCallback, Dispatch, SetStateAction } from 'react';
import { cloudService } from '../services/cloudService';
import { createKeyedQueue, isRecordConflict, RecordConflictError } from './syncGuards.mjs';
import { isSensitiveCollection } from './localDataCleanup.mjs';
import { scopedCacheKey, writeScopedCache } from './cachePolicy.mjs';

interface SyncModule {
    collection: string;
    stateSetter: Dispatch<SetStateAction<any[]>>;
}

type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

// Cache keys are company:user scoped (C-14); maintenance and sensitive
// collections (B-12) are never cached.
const getLocalCacheKey = (collection: string, cacheScope?: string) =>
    isSensitiveCollection(collection) ? null : scopedCacheKey(collection, cacheScope);

function mergeChanges(records: any[], changes: Map<string, any>) {
    if (!changes.size) return records;
    const pending = new Map(changes);
    const next = [];
    for (const row of records) {
        if (!pending.has(row.id)) next.push(row);
        else {
            const value = pending.get(row.id);
            if (value) next.push(value);
            pending.delete(row.id);
        }
    }
    return [...Array.from(pending.values()).filter(Boolean), ...next];
}

export const useCloudSync = (modules: SyncModule[], cacheScope?: string, options?: { enabled?: boolean }) => {
    // Lazy activation (C-02): until a section that needs this context is
    // opened, nothing loads and no realtime channel opens. Once enabled it
    // stays enabled for the session (visited sections stay fresh).
    const enabled = options?.enabled !== false;
    const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
    const currentScope = useRef(cacheScope);
    currentScope.current = cacheScope;
    // Keep realtime changes that arrive while a paged snapshot is in flight.
    const snapshots = useRef(new Map<string, Map<string, any>>());
    const loadVersion = useRef(0);
    // A failed cloud load must never be reported as "synced" afterwards,
    // not even when a realtime event arrives.
    const loadFailed = useRef(false);
    // Optimistic-lock versions (updated_at) per collection::record, the set
    // of records known to exist in the cloud, per-record save serialisation,
    // and realtime updates deferred while our own save is in flight.
    const versions = useRef(new Map<string, string>());
    const knownRecords = useRef(new Set<string>());
    const saveQueue = useRef(createKeyedQueue());
    const deferredRealtime = useRef(new Map<string, any>());
    const versionKey = (collection: string, id: string) => `${collection}::${id}`;

    // ✅ useRef لتجنب stale closure — يضمن وصول saveRecord/deleteRecord لأحدث stateSetters
    const modulesRef = useRef(modules);
    modulesRef.current = modules;
    const modulesKey = modules.map(m => m.collection).join('|');

    const sortNewestFirst = (arr: any[]) => arr
        .map(record => ({ record, at: new Date(record.createdAt || record.date || record.timestamp || 0).getTime() || 0 }))
        .sort((a, b) => b.at - a.at)
        .map(({ record }) => record);

    useEffect(() => {
        const mods = modulesRef.current;
        // Clear the previous account's records before loading the next identity.
        mods.forEach(({ stateSetter }) => stateSetter([]));
        if (!cacheScope || !enabled) { setSyncStatus('idle'); return; }
        let disposed = false;
        loadAllInternal(mods);

        // الاشتراك في التحديثات اللحظية لكل collection
        const unsubscribes = mods.map(({ collection, stateSetter }) =>
            cloudService.subscribeToCollection(collection, (payload) => {
                if (disposed || currentScope.current !== cacheScope) return;
                // A realtime update for a record we are saving right now must
                // not replace the user's in-flight value. Defer it; the save
                // completion decides (conflict/failure -> apply it, success
                // -> our confirmed value stands).
                const realtimeId = payload.eventType === 'DELETE'
                    ? payload.old?.record_id : payload.new?.record_id;
                if (realtimeId && saveQueue.current.has(versionKey(collection, realtimeId))) {
                    deferredRealtime.current.set(versionKey(collection, realtimeId), payload);
                    return;
                }
                if (realtimeId) {
                    if (payload.eventType === 'DELETE') {
                        knownRecords.current.delete(versionKey(collection, realtimeId));
                        versions.current.delete(versionKey(collection, realtimeId));
                    } else {
                        knownRecords.current.add(versionKey(collection, realtimeId));
                        if (payload.new?.updated_at) {
                            versions.current.set(versionKey(collection, realtimeId), payload.new.updated_at);
                        }
                    }
                }
                setSyncStatus('syncing');

                if (collection.startsWith('jilco_maintenance_')) {
                    const row = payload.eventType === 'DELETE' ? payload.old : payload.new;
                    if (row?.record_id) {
                        const value = payload.eventType === 'DELETE' ? null : row.data;
                        snapshots.current.get(collection)?.set(row.record_id, value);
                        stateSetter(prev => mergeChanges(prev, new Map([[row.record_id, value]])));
                    }
                } else if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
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

                if (!loadFailed.current) setSyncStatus('synced');
            })
        );

        const refreshSubcontractCosts = () => { void loadAllInternal(modulesRef.current); };
        window.addEventListener('subcontract-data-changed', refreshSubcontractCosts);
        return () => {
            disposed = true;
            snapshots.current.clear();
            loadVersion.current += 1;
            unsubscribes.forEach(unsub => unsub());
            window.removeEventListener('subcontract-data-changed', refreshSubcontractCosts);
        };
    }, [cacheScope, modulesKey, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

    const loadAllInternal = async (mods: SyncModule[]) => {
        if (!cacheScope || !enabled || currentScope.current !== cacheScope) return;
        const version = ++loadVersion.current;
        const isCurrent = () => currentScope.current === cacheScope && version === loadVersion.current;
        setSyncStatus('syncing');
        try {
            const maintenanceCompany = mods.some(m => m.collection.startsWith('jilco_maintenance_'))
                ? cloudService.getCurrentCompanyId() : undefined;
            const results = await Promise.allSettled(mods.map(async ({ collection, stateSetter }) => {
                // 1. محلي أولاً للسرعة
                const localKey = getLocalCacheKey(collection, cacheScope);
                const requiresFreshData = collection.startsWith('jilco_maintenance_') || collection === 'jilco_projects' || collection === 'jilco_phases';
                const localData = localKey && !requiresFreshData ? localStorage.getItem(localKey) : null;
                let localRecords: any[] = [];
                if (localData) {
                    try {
                        const parsedLocal = JSON.parse(localData);
                        localRecords = Array.isArray(parsedLocal) ? parsedLocal : [];
                        localRecords.forEach((record: any) => {
                            const rid = record?.id || record?.number;
                            if (rid) knownRecords.current.add(versionKey(collection, rid));
                        });
                        stateSetter(sortNewestFirst(localRecords));
                    } catch (e) { }
                }

                // 2. السحابة
                if (collection.startsWith('jilco_maintenance_')) {
                    const changes = new Map<string, any>();
                    snapshots.current.set(collection, changes);
                    try {
                        const rows = await cloudService.loadCollection(collection, undefined, maintenanceCompany);
                        rows.forEach((row: any) => {
                            knownRecords.current.add(versionKey(collection, row.record_id));
                            if (row.updated_at) versions.current.set(versionKey(collection, row.record_id), row.updated_at);
                        });
                        if (isCurrent()) {
                            const records = rows.map(row => row.data);
                            stateSetter(mergeChanges(collection === 'jilco_maintenance_visits'
                                ? records : sortNewestFirst(records), changes));
                        }
                    } finally {
                        if (snapshots.current.get(collection) === changes) snapshots.current.delete(collection);
                    }
                    return;
                }
                const cloudData = await cloudService.loadCollection(collection);
                if (!isCurrent()) return;
                cloudData.forEach((row: any) => {
                    knownRecords.current.add(versionKey(collection, row.record_id));
                    if (row.updated_at) versions.current.set(versionKey(collection, row.record_id), row.updated_at);
                });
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
                    writeScopedCache(localStorage, localKey, parsed);
                } else if (cloudData && localKey) {
                    // A successful empty cloud response is authoritative. Remove
                    // stale records for this same account instead of preserving them.
                    stateSetter([]);
                    writeScopedCache(localStorage, localKey, []);
                }
                // Failed cloud reads retain only this account's cached records:
                // loadCollection now throws, so the empty branch above is a
                // genuinely empty cloud collection, never a masked failure.
            }));
            if (!isCurrent()) return;
            const failures = results.filter(r => r.status === 'rejected');
            if (failures.length) {
                failures.forEach(r => console.error('useCloudSync collection load failed:', (r as PromiseRejectedResult).reason));
                loadFailed.current = true;
                setSyncStatus('error');
            } else {
                loadFailed.current = false;
                setSyncStatus('synced');
            }
        } catch (e) {
            if (!isCurrent()) return;
            console.error('useCloudSync loadAll error:', e);
            loadFailed.current = true;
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
            writeScopedCache(localStorage, key, apply(Array.isArray(localInvoices) ? localInvoices : []));
        } catch (error) {
            console.error('Failed to update cached invoice payment totals:', error);
        }
    };

    const matchesRecordId = (record: any, collection: string, id: string) =>
        (collection === 'jilco_receipts_archive' || collection === 'jilco_invoices_archive')
            ? (record.number || record.id) === id || record.id === id
            : (record.id || record.number) === id;

    const applyDeferredRealtime = (collection: string, id: string, saveSucceeded: boolean) => {
        const key = versionKey(collection, id);
        const payload = deferredRealtime.current.get(key);
        if (!payload) return;
        deferredRealtime.current.delete(key);
        const deferredVersion = payload.new?.updated_at;
        const ourVersion = versions.current.get(key);
        // On success our confirmed value stands, unless the deferred update
        // is provably newer (another session saved after us).
        if (saveSucceeded && !(deferredVersion && ourVersion && deferredVersion > ourVersion)) return;
        const mod = modulesRef.current.find(m => m.collection === collection);
        if (!mod) return;
        if (payload.eventType === 'DELETE') {
            knownRecords.current.delete(key);
            versions.current.delete(key);
            mod.stateSetter((prev: any[]) => prev.filter(q => (q.id || q.number) !== id));
        } else if (payload.new) {
            knownRecords.current.add(key);
            if (deferredVersion) versions.current.set(key, deferredVersion);
            mod.stateSetter((prev: any[]) => sortNewestFirst(
                prev.some(q => (q.id || q.number) === id)
                    ? prev.map(q => (q.id || q.number) === id ? payload.new.data : q)
                    : [payload.new.data, ...prev]));
        }
    };

    const notifyConflict = (collection: string, error: any) => {
        setSyncStatus('error');
        if (typeof window !== 'undefined' && typeof window.alert === 'function') {
            window.alert(error?.message || 'تعارض حفظ: عدّل مستخدم آخر هذا السجل أثناء عملك. حُدّثت البيانات لعرض أحدث نسخة.');
        }
        const mod = modulesRef.current.find(m => m.collection === collection);
        if (mod) void loadAllInternal([mod]);
    };

    // Serialise saves of the same record from this session: a second save
    // waits for the first and then uses its fresh version, instead of both
    // racing with the same expected version.
    const saveRecord = useCallback((collection: string, id: string, data: any, previousCustomer?: { status: string; notes: unknown[] }): Promise<boolean> =>
        saveQueue.current.run(versionKey(collection, id), async () => {
            const saved = await saveRecordInternal(collection, id, data, previousCustomer);
            applyDeferredRealtime(collection, id, saved);
            return saved;
        }), [cacheScope, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

    const saveRecordInternal = async (collection: string, id: string, data: any, previousCustomer?: { status: string; notes: unknown[] }): Promise<boolean> => {
        if (!cacheScope || currentScope.current !== cacheScope) return false;
        setSyncStatus('syncing');
        const recordKey = versionKey(collection, id);
        let expectedVersion: string | null | undefined = versions.current.get(recordKey)
            ?? (knownRecords.current.has(recordKey) ? undefined : null);
        const onVersion = (version: string) => {
            versions.current.set(recordKey, version);
            knownRecords.current.add(recordKey);
        };
        let rollbackOnThrow: (() => void) | null = null;
        try {
            if (expectedVersion === undefined) {
                // Known record whose version we never captured (e.g. its
                // insert returned no row): fetch the current version and
                // save against it instead of raising a phantom conflict.
                try {
                    expectedVersion = await cloudService.getRecordVersion(collection, id);
                } catch (fetchError) {
                    console.error(`Could not fetch current version for ${collection}/${id}:`, fetchError);
                    const conflict = new RecordConflictError(collection, id);
                    conflict.message = 'تعذر التحقق من نسخة السجل الحالية؛ حدّث الصفحة ثم أعد المحاولة.';
                    throw conflict;
                }
                if (currentScope.current !== cacheScope) return false;
                if (expectedVersion) onVersion(expectedVersion);
            }
            const mod = modulesRef.current.find(m => m.collection === collection);
            if (collection === 'jilco_projects' || collection === 'jilco_phases' || collection === 'jilco_customers' || collection === 'jilco_tax_notes' || collection.startsWith('jilco_hr_') || collection.startsWith('jilco_maintenance_') || collection === 'jilco_warranties_archive' || collection.startsWith('jilco_bank_') || collection.startsWith('jilco_approval')) {
                const saved = await cloudService.saveRecord(collection, id, data, previousCustomer, stored => { data = stored; }, expectedVersion, onVersion);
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
                knownRecords.current.add(recordKey);
                snapshots.current.get(collection)?.set(id, data);
                mod?.stateSetter(apply);
                try {
                    const key = getLocalCacheKey(collection, cacheScope);
                    if (key) {
                        const records = JSON.parse(localStorage.getItem(key) || '[]');
                        writeScopedCache(localStorage, key, apply(Array.isArray(records) ? records : []));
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
                    writeScopedCache(localStorage, key, apply(Array.isArray(cached) ? cached : []));
                } catch (error) {
                    console.error('Invoice saved, but its local cache could not be updated:', error);
                }
                setSyncStatus('synced');
                return true;
            }
            // Optimistic update with rollback: capture the previous record
            // and cache so a failed cloud save does not leave the document
            // looking saved (in the list or after a reload).
            const localKeyEarly = getLocalCacheKey(collection, cacheScope);
            const previousCacheRaw = localKeyEarly ? localStorage.getItem(localKeyEarly) : null;
            let previousRecord: any = undefined;
            let hadPreviousRecord = false;
            if (mod) {
                mod.stateSetter(prev => {
                    const existing = prev.find((q: any) => matchesRecordId(q, collection, id));
                    hadPreviousRecord = Boolean(existing);
                    previousRecord = existing;
                    const newArr = existing ? prev.map((q: any) => matchesRecordId(q, collection, id) ? data : q) : [data, ...prev];
                    return sortNewestFirst(newArr);
                });
            }
            const rollbackOptimistic = () => {
                if (mod) {
                    mod.stateSetter(prev => {
                        const current = prev.find((q: any) => matchesRecordId(q, collection, id));
                        // Only roll back our own optimistic value; a newer
                        // realtime value for the same record wins.
                        if (current !== data) return prev;
                        const restored = hadPreviousRecord
                            ? prev.map((q: any) => matchesRecordId(q, collection, id) ? previousRecord : q)
                            : prev.filter((q: any) => !matchesRecordId(q, collection, id));
                        return sortNewestFirst(restored);
                    });
                }
                try {
                    if (localKeyEarly) {
                        if (previousCacheRaw == null) localStorage.removeItem(localKeyEarly);
                        else localStorage.setItem(localKeyEarly, previousCacheRaw);
                    }
                } catch (error) {
                    console.error('Failed to roll back cached record after save failure:', error);
                }
            };

            rollbackOnThrow = rollbackOptimistic;
            const localKey = localKeyEarly;
            // Keep existing quote cache unchanged until cloud confirms a save.
            // The editor remains open on failure, but an unsaved record should
            // not reappear as a saved quote after a reload.
            if (localKey && collection !== 'jilco_quotes_archive') {
                const localArr = JSON.parse(localStorage.getItem(localKey) || '[]');
                const exists = localArr.find((q: any) => matchesRecordId(q, collection, id));
                const updated = exists
                    ? localArr.map((q: any) => matchesRecordId(q, collection, id) ? data : q)
                    : [data, ...localArr];
                writeScopedCache(localStorage, localKey, updated);
            }

            const result = collection === 'jilco_receipts_archive'
                ? await cloudService.saveReceiptWithInvoiceRecalculation(id, data)
                : { success: await cloudService.saveRecord(collection, id, data, undefined, undefined, expectedVersion, onVersion), invoices: [] };

            if (currentScope.current !== cacheScope) return result.success;
            if (!result.success) rollbackOptimistic();
            if (result.success && localKey && (collection === 'jilco_quotes_archive' || collection === 'jilco_warranties_archive')) {
                const localArr = JSON.parse(localStorage.getItem(localKey) || '[]');
                const exists = localArr.find((q: any) => matchesRecordId(q, collection, id));
                const updated = exists
                    ? localArr.map((q: any) => matchesRecordId(q, collection, id) ? data : q)
                    : [data, ...localArr];
                writeScopedCache(localStorage, localKey, updated);
            }

            if (result.success) {
                knownRecords.current.add(recordKey);
                applyInvoicePaymentUpdates(result.invoices);
            }

            setSyncStatus(result.success ? 'synced' : 'error');
            return result.success;
        } catch (e) {
            rollbackOnThrow?.();
            if (isRecordConflict(e)) {
                notifyConflict(collection, e);
                return false;
            }
            setSyncStatus('error');
            if (collection.startsWith('jilco_maintenance_')) {
                void loadAllInternal(modulesRef.current);
                throw e;
            }
            return false;
        }
    };

    const deleteRecord = useCallback((collection: string, id: string): Promise<boolean> =>
        saveQueue.current.run(versionKey(collection, id), () => deleteRecordInternal(collection, id)),
        [cacheScope, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

    const deleteRecordInternal = async (collection: string, id: string): Promise<boolean> => {
        if (!cacheScope || currentScope.current !== cacheScope) return false;
        setSyncStatus('syncing');
        try {
            const result = collection === 'jilco_receipts_archive'
                ? await cloudService.deleteReceiptWithInvoiceRecalculation(id)
                : { success: await cloudService.deleteRecord(collection, id, versions.current.get(versionKey(collection, id))), invoices: [] };
            if (currentScope.current !== cacheScope) return result.success;
            if (!result.success) {
                setSyncStatus('error');
                return false;
            }

            knownRecords.current.delete(versionKey(collection, id));
            versions.current.delete(versionKey(collection, id));
            const mod = modulesRef.current.find(m => m.collection === collection);
            if (mod) {
                mod.stateSetter(prev => prev.filter((q: any) => !matchesRecordId(q, collection, id)));
            }

            const localKey = getLocalCacheKey(collection, cacheScope);
            if (collection.startsWith('jilco_maintenance_')) {
                snapshots.current.get(collection)?.set(id, null);
            } else if (collection === 'jilco_receipts_archive') {
                try {
                    if (!localKey) return true;
                    const localArr = JSON.parse(localStorage.getItem(localKey) || '[]');
                    writeScopedCache(localStorage, localKey, localArr.filter((q: any) => !matchesRecordId(q, collection, id)));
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
                writeScopedCache(localStorage, localKey, localArr.filter((q: any) => !matchesRecordId(q, collection, id)));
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
        refreshMaintenance: async (ids: string[]) => {
            if (!cacheScope || currentScope.current !== cacheScope) return;
            const rows = await cloudService.maintenanceChanges(ids);
            if (currentScope.current !== cacheScope) return;
            for (const { collection, stateSetter } of modulesRef.current) {
                const changes = new Map<string, any>();
                for (const row of rows) if (row.collection === collection) {
                    changes.set(row.record_id, row.data);
                    snapshots.current.get(collection)?.set(row.record_id, row.data);
                }
                if (changes.size) stateSetter(prev => mergeChanges(prev, changes));
            }
        },
        loadAll: useCallback(() => loadAllInternal(modulesRef.current), [cacheScope, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
    };
};
