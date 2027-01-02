import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Subcontractor, Subcontract, SubcontractPayment, SubcontractWorkOrder, SubcontractReceipt, SubcontractVoucher } from '../types';
import { useSupabaseAuth } from './SupabaseAuthContext';
import { subcontractService } from '../services/subcontractService';
import { canLoad } from '../lib/permissionGate';

function useSubcontractState(enabled = true) {
    const { user } = useSupabaseAuth();
    const company = user?.company_id;
    const [subcontractors, setSubcontractors] = useState<Subcontractor[]>([]);
    const [subcontracts, setSubcontracts] = useState<Subcontract[]>([]);
    const [workOrders, setWorkOrders] = useState<SubcontractWorkOrder[]>([]);
    const [receipts, setReceipts] = useState<SubcontractReceipt[]>([]);
    const [vouchers, setVouchers] = useState<SubcontractVoucher[]>([]);
    const [syncStatus, setSyncStatus] = useState<'synced' | 'syncing' | 'error'>('syncing');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const locked = useRef(false), generation = useRef(0);
    const lastCompany = useRef(company);
    if (lastCompany.current !== company) {
        lastCompany.current = company;
        // Identity switch: never paint the previous company's records.
        setTimeout(() => { setSubcontractors([]); setSubcontracts([]); setWorkOrders([]); setReceipts([]); setVouchers([]); }, 0);
    }
    // Mirror the database rule (has_app_permission('view_subcontracts',
    // array['manager','accountant'])): admin always; otherwise a stored
    // custom_permissions list decides when present, else the role default
    // (manager/accountant). The old admin/manager-only check hid the create
    // buttons from users the database would have allowed.
    const canManage = user?.role === 'admin'
        || (Array.isArray(user?.custom_permissions)
            ? user.custom_permissions.includes('view_subcontracts' as never)
            : ['manager', 'accountant'].includes(user?.role || ''));
    const canEngineer = ['admin', 'manager', 'technician'].includes(user?.role || '');
    const canFinance = ['admin', 'manager', 'accountant'].includes(user?.role || '');
    const canView = canLoad(user, ['view_subcontracts', 'view_reports', 'view_manager_dashboard', 'view_approvals', 'view_projects']);
    const refresh = useCallback(async () => {
        const version = ++generation.current;
        if (!company || !canView) { setSubcontractors([]); setSubcontracts([]); setWorkOrders([]); setReceipts([]); setVouchers([]); setSyncStatus('synced'); return; }
        setSyncStatus('syncing');
        try {
            const data = await subcontractService.load(company);
            if (version !== generation.current) return;
            setSubcontractors(data.subcontractors); setSubcontracts(data.subcontracts);
            try {
                const documents = await subcontractService.loadDocuments(company);
                if (version !== generation.current) return;
                setWorkOrders(documents.workOrders); setReceipts(documents.receipts); setVouchers(documents.vouchers);
            } catch (e) { throw e; }
            setSyncStatus('synced'); setError(null);
        } catch (e: any) {
            if (version !== generation.current) return;
            setSyncStatus('error'); setError(e.message || 'تعذر تحميل عقود الباطن'); throw e;
        }
    }, [company, canView]);
    useEffect(() => {
        if (!enabled) return; // lazy activation (C-02): no load/poll until opened
        const reload = () => { if (!document.hidden) void refresh().catch(() => {}); };
        reload(); window.addEventListener('focus', reload);
        // Pause polling while the tab is hidden; focus reloads on return (C-14).
        const timer = window.setInterval(reload, 30000);
        return () => { ++generation.current; clearInterval(timer); window.removeEventListener('focus', reload); };
    }, [refresh, enabled]);
    const run = async (action: () => Promise<unknown>) => {
        if (locked.current) return false;
        locked.current = true; setBusy(true); setError(null);
        try {
            if (!company) throw new Error('سجّل الدخول بحساب سحابي مرتبط بشركة.');
            await action();
            try { await refresh(); } catch { setError('تم الحفظ، لكن تعذر تحديث العرض. اضغط تحديث.'); }
            window.dispatchEvent(new Event('subcontract-data-changed')); return true;
        } catch (e: any) {
            const rawMessage = e?.message || '';
            const message = /completion requires 100 percent progress/i.test(rawMessage)
                ? 'لا يمكن اعتماد العقد كمكتمل قبل تسجيل نسبة إنجاز 100٪.'
                : /activate the contract first/i.test(rawMessage)
                    ? 'يجب تفعيل العقد أولاً قبل إضافة المستخلص أو اعتماد الدفعات.'
                : /no open accounting period/i.test(rawMessage)
                    ? 'لا توجد فترة محاسبية مفتوحة لتاريخ العملية. لم يتم إتمام العملية المالية.'
                : /posted.*immutable/i.test(rawMessage)
                    ? 'المستند أو القيد مرحّل ومقفل؛ لا يمكن تعديله أو حذفه.'
                : /voucher must be approved/i.test(rawMessage)
                    ? 'اعتمد السند ثم سجّل السداد لترحيله محاسبيًا.'
                : /null value in column "subcontract_id" of relation "subcontract_vouchers"/i.test(rawMessage)
                    ? 'يجب اختيار عقد مقاول الباطن قبل حفظ سند الصرف.'
                : (rawMessage || 'تعذر تنفيذ العملية');
            setError(message); return false;
        }
        finally { locked.current = false; setBusy(false); }
    };
    const manage = () => { if (!canManage) throw new Error('هذه العملية تتطلب صلاحية إدارة عقود الباطن.'); };
    return {
        subcontractors, subcontracts, workOrders, receipts, vouchers, syncStatus, busy, error, canManage, canEngineer, canFinance, refresh,
        addSubcontractor: (data: Omit<Subcontractor, 'id' | 'createdAt'>) => run(async () => {
            manage(); await subcontractService.save('subcontractors', company!, { ...data, id: crypto.randomUUID() });
        }),
        updateSubcontractor: (id: string, data: Partial<Subcontractor>) => run(async () => {
            manage(); const old = subcontractors.find(s => s.id === id); if (!old) throw new Error('المقاول غير موجود');
            await subcontractService.save('subcontractors', company!, data, old);
        }),
        deleteSubcontractor: (id: string) => run(async () => { manage(); await subcontractService.remove('subcontractors', company!, id); }),
        addSubcontract: (data: Omit<Subcontract, 'id'>) => run(async () => {
            manage(); await subcontractService.save('subcontracts', company!, { ...data, id: crypto.randomUUID() });
        }),
        updateSubcontract: (id: string, data: Partial<Subcontract>) => run(async () => {
            manage(); const old = subcontracts.find(s => s.id === id); if (!old) throw new Error('العقد غير موجود');
            await subcontractService.save('subcontracts', company!, data, old);
        }),
        deleteSubcontract: (id: string) => run(async () => { manage(); await subcontractService.remove('subcontracts', company!, id); }),
        setArchive: (type: 'contract' | 'certificate' | 'voucher', id: string, archived: boolean) => run(async () => { manage(); await subcontractService.setArchive(type, id, archived); }),
        savePayment: (contractId: string, payment: Partial<SubcontractPayment>) => run(() =>
            subcontractService.certificate(payment.id ? 'update' : 'create', payment.id || crypto.randomUUID(), { ...payment, subcontractId: contractId })),
        deletePayment: (id: string) => run(() => subcontractService.certificate('delete', id)),
        approvePayment: (payment: SubcontractPayment) => run(async () => {
            const financeApproval = Boolean(payment.engineerApprovedAt);
            await subcontractService.certificate(financeApproval ? 'finance' : 'engineer', payment.id);
        }),
        payPayment: (payment: SubcontractPayment, details: any) => run(() => subcontractService.pay(payment.id, details)),
        saveWorkOrder: (data: Partial<SubcontractWorkOrder>, existing?: SubcontractWorkOrder) => run(async () => {
            if (!canEngineer) throw new Error('هذه العملية تتطلب صلاحية فني أو مدير.');
            await subcontractService.saveDocument('subcontract_work_orders', company!, { ...data, id: data.id || crypto.randomUUID(), companyId: company }, existing);
        }),
        saveReceipt: (data: Partial<SubcontractReceipt>, existing?: SubcontractReceipt) => run(async () => {
            if (!canEngineer) throw new Error('هذه العملية تتطلب صلاحية فني أو مدير.');
            await subcontractService.saveDocument('subcontract_receipts', company!, { ...data, id: data.id || crypto.randomUUID(), companyId: company }, existing);
        }),
        saveVoucher: (data: Partial<SubcontractVoucher>, existing?: SubcontractVoucher) => run(async () => {
            if (!canFinance) throw new Error('هذه العملية تتطلب صلاحية محاسب أو مدير.');
            await subcontractService.saveDocument('subcontract_vouchers', company!, { ...data, id: data.id || crypto.randomUUID(), companyId: company }, existing);
        }),
        postVoucher: (id: string) => run(async () => {
            if (!canFinance) throw new Error('ترحيل السند يتطلب صلاحية محاسب أو مدير.');
            await subcontractService.postVoucher(id);
        }),
        voucherAction: (id: string, action: 'approve' | 'pay', method?: string, bankAccountId?: string) => run(async () => {
            if (!canFinance) throw new Error('هذه العملية تتطلب صلاحية محاسب أو مدير.');
            await subcontractService.voucherAction(id, action, method, bankAccountId);
        }),
        deleteWorkOrder: (id: string) => run(() => subcontractService.removeDocument('subcontract_work_orders', company!, id)),
        deleteReceipt: (id: string) => run(() => subcontractService.removeDocument('subcontract_receipts', company!, id)),
        deleteVoucher: (id: string) => run(async () => { if (!canManage) throw new Error('هذه العملية تتطلب صلاحية إدارة عقود الباطن.'); await subcontractService.removeDocument('subcontract_vouchers', company!, id); }),
        getAccountStatement: (subcontractId: string) => subcontractService.accountStatement(company!, subcontractId),
        uploadSubcontractAttachment: (id: string, file: File, _type: 'image' | 'pdf') => run(async () => {
            manage(); await subcontractService.upload(company!, id, file, user!.id);
        })
    };
}
const SubcontractContext = createContext<ReturnType<typeof useSubcontractState> | null>(null);
export const useSubcontract = () => {
    const context = useContext(SubcontractContext);
    if (!context) throw new Error('useSubcontract must be used within a SubcontractProvider'); return context;
};
export const SubcontractProvider: React.FC<{ children: React.ReactNode; enabled?: boolean }> = ({ children, enabled }) => (
    <SubcontractContext.Provider value={useSubcontractState(enabled)}>{children}</SubcontractContext.Provider>
);
