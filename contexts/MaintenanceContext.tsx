import { useSupabaseAuth } from './SupabaseAuthContext';
import React, { createContext, useContext, useRef, useState, ReactNode } from 'react';
import { MaintenanceContract, MaintenanceTicket, MaintenanceTicketEvent, MaintenanceVisit, MaintenancePartUsage, TicketEventType } from '../types';
import { maintenanceVisitDates, canReplaceMaintenanceVisit } from '../lib/maintenanceSchedule';
import { cloudService } from '../services/cloudService';
import { useCloudSync } from '../lib/useCloudSync';
import { gateModules } from '../lib/permissionGate';
import { cacheScope } from '../lib/cachePolicy.mjs';
import type { MaintenanceAsset } from '../types';

type RegisterAssets = () => Promise<string | undefined>;

interface MaintenanceContextType {
    assets: MaintenanceAsset[];
    saveAsset: (asset: MaintenanceAsset, savedContract?: MaintenanceContract) => Promise<void>;
    contracts: MaintenanceContract[];
    tickets: MaintenanceTicket[];
    ticketEvents: MaintenanceTicketEvent[];
    partUsages: MaintenancePartUsage[];
    visits: MaintenanceVisit[];
    addContract: (contract: MaintenanceContract, register?: RegisterAssets) => Promise<void>;
    updateContract: (id: string, contract: Partial<MaintenanceContract>, register?: RegisterAssets) => Promise<void>;
    deleteContract: (id: string) => Promise<void>;
    addTicket: (ticket: MaintenanceTicket) => Promise<void>;
    saveLinkedTicket: (ticket: MaintenanceTicket) => Promise<void>;
    saveLinkedVisit: (visit: MaintenanceVisit) => Promise<void>;
    updateTicket: (id: string, ticket: Partial<MaintenanceTicket>) => Promise<void>;
    deleteTicket: (id: string) => Promise<void>;
    getTicketEvents: (ticketId: string) => MaintenanceTicketEvent[];
    addPartUsage: (usage: MaintenancePartUsage, target: { ticketId?: string; visitId?: string }) => Promise<void>;
    updateVisit: (id: string, visit: Partial<MaintenanceVisit>) => Promise<void>;
    addVisit: (visit: MaintenanceVisit) => Promise<void>;
    syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
}

const MaintenanceContext = createContext<MaintenanceContextType | undefined>(undefined);

const overlaps = (a: MaintenanceVisit, b: MaintenanceVisit) => {
    if (a.scheduledDate !== b.scheduledDate || !a.technicianId || a.technicianId !== b.technicianId) return false;
    // Date-only legacy visits remain compatible because their duration is unknown.
    if (!a.startTime || !a.endTime || !b.startTime || !b.endTime) return false;
    return a.startTime < b.endTime && b.startTime < a.endTime;
};

const assertNoTechnicianConflict = (candidate: MaintenanceVisit, visits: MaintenanceVisit[]) => {
    if ((candidate.startTime && !candidate.endTime) || (!candidate.startTime && candidate.endTime)) {
        throw new Error('يجب إدخال وقت البداية والنهاية معًا أو تركهما فارغين');
    }
    if (candidate.startTime && candidate.endTime && candidate.startTime >= candidate.endTime) {
        throw new Error('وقت نهاية الموعد يجب أن يكون بعد وقت البداية');
    }
    const conflict = visits.find(existing => existing.id !== candidate.id
        && !['completed', 'missed', 'cancelled'].includes(existing.status)
        && existing.workOrderStatus !== 'cancelled'
        && overlaps(candidate, existing));
    if (conflict) throw new Error(`الفني مرتبط بموعد متعارض في ${conflict.scheduledDate} من ${conflict.startTime} إلى ${conflict.endTime}`);
};

export const MaintenanceProvider: React.FC<{ children: ReactNode; enabled?: boolean }> = ({ children, enabled }) => {
    const [assets, setAssets] = useState<MaintenanceAsset[]>([]);
    const [contracts, setContracts] = useState<MaintenanceContract[]>([]);
    const [tickets, setTickets] = useState<MaintenanceTicket[]>([]);
    const [ticketEvents, setTicketEvents] = useState<MaintenanceTicketEvent[]>([]);
    const [partUsages, setPartUsages] = useState<MaintenancePartUsage[]>([]);
    const [visits, setVisits] = useState<MaintenanceVisit[]>([]);

    // Keep the existing localStorage keys as a fast offline cache while syncing
    // the same records through the shared Supabase-backed cloud store.
    const normalizeVisit = (visit: MaintenanceVisit): MaintenanceVisit => ({
        ...visit,
        // These defaults make old date-only rows participate in the new ERP model
        // without changing their historical status or scheduled date.
        visitType: visit.visitType || (visit.ticketId ? 'corrective' : 'preventive'),
        workOrderStatus: visit.workOrderStatus || (visit.status === 'completed' ? 'completed' : 'not_started'),
        plannedDurationMinutes: visit.plannedDurationMinutes || 60,
        priority: visit.priority || (visit.ticketId ? 'high' : 'medium')
    });
    const setNormalizedVisits: React.Dispatch<React.SetStateAction<any[]>> = action => {
        setVisits(previous => {
            const next = typeof action === 'function' ? action(previous) : action;
            return next.map(row => row.visitType && row.workOrderStatus && row.plannedDurationMinutes && row.priority ? row : normalizeVisit(row));
        });
    };
    const { user: cloudUser } = useSupabaseAuth();
    const maintPermissions = ['view_maintenance', 'view_maintenance_reports', 'view_reports', 'view_manager_dashboard'];
    const modules = gateModules(cloudUser, [
        { collection: 'jilco_maintenance_assets', stateSetter: setAssets as React.Dispatch<React.SetStateAction<any[]>>, permissions: maintPermissions },
        { collection: 'jilco_maintenance_contracts', stateSetter: setContracts as React.Dispatch<React.SetStateAction<any[]>>, permissions: maintPermissions },
        { collection: 'jilco_maintenance_tickets', stateSetter: setTickets as React.Dispatch<React.SetStateAction<any[]>>, permissions: maintPermissions },
        { collection: 'jilco_maintenance_ticket_events', stateSetter: setTicketEvents as React.Dispatch<React.SetStateAction<any[]>>, permissions: maintPermissions },
        { collection: 'jilco_maintenance_part_usages', stateSetter: setPartUsages as React.Dispatch<React.SetStateAction<any[]>>, permissions: maintPermissions },
        { collection: 'jilco_maintenance_visits', stateSetter: setNormalizedVisits, permissions: maintPermissions }
    ]);
    const { syncStatus, saveRecord, deleteRecord, loadAll, refreshMaintenance } = useCloudSync(modules, cacheScope(cloudUser?.company_id, cloudUser?.id), { enabled });
    const workRequests = useRef(new Map<string, { fingerprint: string; id: string }>());

    const saveLinkedWork = async (kind: 'ticket' | 'visit', record: MaintenanceTicket | MaintenanceVisit, expectedLink?: string) => {
        const key = [cloudUser?.id, kind, record.id].join(':');
        const fingerprint = JSON.stringify(record, (field, value) =>
            ['lastUpdatedAt', 'resolvedAt', 'closedAt'].includes(field) ? undefined : value);
        const previous = workRequests.current.get(key);
        const request = previous?.fingerprint === fingerprint ? previous : { fingerprint, id: crypto.randomUUID() };
        workRequests.current.set(key, request);
        await cloudService.saveMaintenanceWorkLink(kind, record, expectedLink || null, request.id);
        workRequests.current.delete(key);
        const link = kind === 'ticket' ? (record as MaintenanceTicket).visitId : (record as MaintenanceVisit).ticketId;
        try {
            await refreshMaintenance([record.id, expectedLink, link, 'TKE-LINK-' + request.id].filter((v): v is string => Boolean(v)));
        } catch {
            // The transaction committed. A failed refresh must not trigger a duplicate write.
            await loadAll();
        }
    };

    const saveLinkedTicket = (ticket: MaintenanceTicket) => saveLinkedWork(
        'ticket', ticket, tickets.find(current => current.id === ticket.id)?.visitId,
    );

    const saveLinkedVisit = (visit: MaintenanceVisit) => {
        const current = visits.find(candidate => candidate.id === visit.id);
        const normalized = normalizeVisit({ ...current, ...visit });
        assertNoTechnicianConflict(normalized, visits);
        return saveLinkedWork('visit', normalized, current?.ticketId);
    };

    const saveAsset = async (asset: MaintenanceAsset, savedContract?: MaintenanceContract) => {
        const contract = savedContract?.id === asset.contractId ? savedContract : contracts.find(item => item.id === asset.contractId);
        const previous = assets.find(item => item.id === asset.id);
        if (previous && previous.customerId !== asset.customerId &&
            (tickets.some(ticket => (ticket.assetId || ticket.elevatorId) === asset.id) ||
                visits.some(visit => visit.assetId === asset.id))) {
            throw new Error('لا يمكن تغيير عميل مصعد مرتبط بتذاكر أو زيارات.');
        }
        if (!asset.customerId || !asset.name.trim() || !asset.location.trim()
            || (asset.contractId && contract?.customerId !== asset.customerId)) {
            throw new Error('تحقق من العميل والموقع والعقد المرتبط بالمصعد.');
        }
        if (!await saveRecord('jilco_maintenance_assets', asset.id, asset)) {
            throw new Error('تعذر حفظ سجل المصعد.');
        }
    };

    const reconcileVisitsForContract = async (contract: MaintenanceContract, register?: RegisterAssets) => {
        const registered = await register?.();
        const linked = assets.filter(asset => asset.contractId === contract.id && asset.customerId === contract.customerId);
        const assetId = registered || ((contract.elevatorCount ?? 1) === 1 && linked.length === 1 ? linked[0].id : undefined);
        const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        const existing = visits.filter(visit => visit.contractId === contract.id);
        const targets = contract.status === 'cancelled' ? [] : maintenanceVisitDates(contract);
        const retained = new Set<string>();
        for (const [index, scheduledDate] of targets.entries()) {
            const id = 'VISIT-' + contract.id + '-' + (index + 1);
            const current = existing.find(visit => visit.id === id || visit.sequenceNumber === index + 1);
            if (current) retained.add(current.id);
            if (current && !canReplaceMaintenanceVisit(current, today)) continue;
            if (current?.scheduledDate === scheduledDate) continue;
            const next: MaintenanceVisit = current
                ? { ...current, scheduledDate }
                : { id, contractId: contract.id, assetId, scheduledDate, sequenceNumber: index + 1,
                    recurrenceKey: contract.id + ':' + (index + 1), visitType: 'preventive',
                    plannedDurationMinutes: 60, priority: 'medium', status: 'pending', workOrderStatus: 'not_started' };
            await cloudService.reconcileMaintenanceVisit(next.id, current || null, next);
        }
        for (const visit of existing) {
            if (!retained.has(visit.id) && canReplaceMaintenanceVisit(visit, today)) {
                await cloudService.reconcileMaintenanceVisit(visit.id, visit, null);
            }
        }
        void loadAll().catch(error => console.error('Maintenance refresh failed', error));
    };

    const validateContract = (contract: MaintenanceContract) => {
        maintenanceVisitDates(contract);
        if (!contract.customerId || !contract.number.trim() || !Number.isFinite(contract.amount) || contract.amount <= 0) {
            throw new Error('تحقق من العميل ورقم العقد وقيمته');
        }
        if (!Number.isInteger(contract.elevatorCount ?? 1) || (contract.elevatorCount ?? 1) < 1) {
            throw new Error('عدد المصاعد يجب أن يكون عددًا صحيحًا موجبًا');
        }
    };

    const addContract = async (contract: MaintenanceContract, register?: RegisterAssets) => {
        validateContract(contract);
        try {
            if (!await saveRecord('jilco_maintenance_contracts', contract.id, contract)) throw new Error('تعذر حفظ عقد الصيانة');
            await reconcileVisitsForContract(contract, register);
        } catch (error) {
            void loadAll().catch(error => console.error('Maintenance refresh failed', error));
            throw error;
        }
    };

    const updateContract = async (id: string, updatedFields: Partial<MaintenanceContract>, register?: RegisterAssets) => {
        const current = contracts.find(contract => contract.id === id);
        if (!current) throw new Error('العقد غير موجود. حدّث البيانات ثم أعد المحاولة.');
        const updated = { ...current, ...updatedFields };
        validateContract(updated);
        try {
            if (!await saveRecord('jilco_maintenance_contracts', id, updated)) throw new Error('تعذر تحديث عقد الصيانة');
            // Reconciliation is repeatable even after a previously interrupted save.
            await reconcileVisitsForContract(updated, register);
        } catch (error) {
            void loadAll().catch(error => console.error('Maintenance refresh failed', error));
            throw error;
        }
    };

    const deleteContract = async (id: string) => {
        const current = contracts.find(contract => contract.id === id);
        if (!current) throw new Error('العقد غير موجود');
        const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        const linkedVisits = visits.filter(visit => visit.contractId === id);
        const hasHistory = linkedVisits.some(visit => !canReplaceMaintenanceVisit(visit, today))
            || tickets.some(ticket => ticket.contractId === id)
            || assets.some(asset => asset.contractId === id);
        try {
            // Keep the contract available as the parent of historical work.
            if (hasHistory && !await saveRecord('jilco_maintenance_contracts', id, { ...current, status: 'cancelled' })) {
                throw new Error('تعذر أرشفة عقد الصيانة');
            }
            for (const visit of linkedVisits.filter(visit => canReplaceMaintenanceVisit(visit, today))) {
                await cloudService.reconcileMaintenanceVisit(visit.id, visit, null);
            }
            if (!hasHistory && !await deleteRecord('jilco_maintenance_contracts', id)) throw new Error('تعذر حذف عقد الصيانة');
        } catch (error) {
            void loadAll().catch(error => console.error('Maintenance refresh failed', error));
            throw error;
        }
    };

    const saveTicketEvent = async (ticketId: string, type: TicketEventType, description: string, details: Partial<MaintenanceTicketEvent> = {}) => {
        const event: MaintenanceTicketEvent = {
            id: `TKE-${ticketId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            ticketId,
            type,
            description,
            createdAt: new Date().toISOString(),
            ...details
        };
        await saveRecord('jilco_maintenance_ticket_events', event.id, event);
    };

    const addTicket = async (ticket: MaintenanceTicket) => {
        const normalized: MaintenanceTicket = {
            ...ticket,
            lastUpdatedAt: ticket.lastUpdatedAt || new Date().toISOString(),
            slaResolutionDueDate: ticket.slaResolutionDueDate || ticket.slaDueDate
        };
        const saved = await saveRecord('jilco_maintenance_tickets', normalized.id, normalized);
        if (!saved) throw new Error('تعذر حفظ تذكرة الصيانة');
        await saveTicketEvent(normalized.id, 'created', 'تم إنشاء التذكرة', { toStatus: normalized.status });
    };

    const updateTicket = async (id: string, updatedFields: Partial<MaintenanceTicket>) => {
        const current = tickets.find(ticket => ticket.id === id);
        if (!current) throw new Error('التذكرة غير موجودة. حدّث البيانات ثم أعد المحاولة.');
        const updated: MaintenanceTicket = {
            ...current,
            ...updatedFields,
            lastUpdatedAt: new Date().toISOString(),
            slaResolutionDueDate: updatedFields.slaResolutionDueDate || current.slaResolutionDueDate || updatedFields.slaDueDate || current.slaDueDate
        };
        const saved = await saveRecord('jilco_maintenance_tickets', id, updated);
        if (!saved) throw new Error('تعذر تحديث تذكرة الصيانة');
        const changedStatus = updated.status !== current.status;
        await saveTicketEvent(id, changedStatus ? 'status_changed' : 'updated', changedStatus ? `تغيرت حالة التذكرة إلى ${updated.status}` : 'تم تحديث بيانات التذكرة', {
            fromStatus: current.status,
            toStatus: updated.status,
            metadata: { changedFields: Object.keys(updatedFields) }
        });
    };

    const deleteTicket = async (id: string) => {
        const current = tickets.find(t => t.id === id);
        if (!current) throw new Error('التذكرة غير موجودة.');
        if (current.visitId || visits.some(visit => visit.ticketId === id)) {
            throw new Error('افصل التذكرة عن أمر العمل قبل حذفها.');
        }
        if (!await deleteRecord('jilco_maintenance_tickets', id)) throw new Error('تعذر حذف التذكرة.');
        await saveTicketEvent(id, 'deleted', 'تم حذف التذكرة', { fromStatus: current.status });
    };

    const getTicketEvents = (ticketId: string) => ticketEvents
        .filter(event => event.ticketId === ticketId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const addPartUsage = async (usage: MaintenancePartUsage, target: { ticketId?: string; visitId?: string }) => {
        const record = { ...usage, ...target } as MaintenancePartUsage;
        const saved = await saveRecord('jilco_maintenance_part_usages', usage.id, record);
        if (!saved) throw new Error('تعذر حفظ صرف قطعة الغيار');
    };

    const updateVisit = async (id: string, updatedFields: Partial<MaintenanceVisit>) => {
        const current = visits.find(visit => visit.id === id);
        if (!current) throw new Error('الزيارة غير موجودة. حدّث البيانات ثم أعد المحاولة.');
        const nextStatus = updatedFields.status ?? current.status;
        const updated: MaintenanceVisit = {
            ...current,
            ...updatedFields,
            ...normalizeVisit({ ...current, ...updatedFields }),
            completedDate: nextStatus === 'completed'
                ? (updatedFields.completedDate || current.completedDate || new Date().toISOString().split('T')[0])
                : updatedFields.status ? undefined : (updatedFields.completedDate ?? current.completedDate)
        };
        assertNoTechnicianConflict(updated, visits);
        const saved = await saveRecord('jilco_maintenance_visits', id, updated);
        if (!saved) throw new Error('تعذر تحديث موعد الصيانة');
    };

    const addVisit = async (visit: MaintenanceVisit) => {
        const normalized = normalizeVisit(visit);
        assertNoTechnicianConflict(normalized, visits);
        const saved = await saveRecord('jilco_maintenance_visits', normalized.id, normalized);
        if (!saved) throw new Error('تعذر حفظ موعد الصيانة');
    };

    return (
        <MaintenanceContext.Provider value={{
            assets, saveAsset,
            contracts, tickets, ticketEvents, partUsages, visits,
            addContract, updateContract, deleteContract,
            addTicket, updateTicket, deleteTicket, saveLinkedTicket, saveLinkedVisit, getTicketEvents, addPartUsage,
            updateVisit, addVisit,
            syncStatus
        }}>
            {children}
        </MaintenanceContext.Provider>
    );
};

export const useMaintenance = () => {
    const context = useContext(MaintenanceContext);
    if (context === undefined) {
        throw new Error('useMaintenance must be used within a MaintenanceProvider');
    }
    return context;
};
