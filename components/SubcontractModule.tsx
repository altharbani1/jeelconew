import { roundMoney } from '../lib/money.mjs';
import { printDocument } from '../lib/pdfShareService';
import React, { useState, useMemo } from 'react';
import { Users, FileText, CheckCircle2, DollarSign, Plus, Search, Edit, Trash2, Printer, Wrench, Building2, X } from 'lucide-react';
import { Subcontractor, Subcontract, SubcontractPayment } from '../types';
import { useSubcontract } from '../contexts/SubcontractContext';
import { useProject } from '../contexts/ProjectContext';
import { useManager } from '../contexts/ManagerContext';
import { subcontractService } from '../services/subcontractService';
import { SubcontractDocumentsPanel } from './SubcontractDocumentsPanel';
import { SubcontractStatement } from './SubcontractStatement';
import { SubcontractRegister } from './SubcontractRegister';
import { riyadhDateString, subcontractAdvanceRecoveryCap, subcontractRemaining, subcontractStats } from '../lib/projectFinance.mjs';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { useConfirm } from './AppFeedback.tsx';
import { VoucherStats, VoucherBadge, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

export const SubcontractModule: React.FC = () => {
    const confirmAction = useConfirm();
    const {
        subcontractors,
        subcontracts,
        addSubcontractor,
        updateSubcontractor,
        deleteSubcontractor,
        addSubcontract,
        updateSubcontract,
        deleteSubcontract,
        uploadSubcontractAttachment, savePayment, deletePayment, approvePayment, payPayment,
        busy, error, canManage, canEngineer, canFinance, refresh, syncStatus, setArchive, workOrders, receipts, vouchers
    } = useSubcontract();

    const { projects } = useProject();
    const { bankAccounts: ledgerAccounts } = useManager();

    const [activeTab, setActiveTab] = useState<'dashboard' | 'subcontractors' | 'contracts' | 'documents'>('dashboard');
    const [expandedContractId, setExpandedContractId] = useState<string | null>(null);
    const [showArchivedContracts, setShowArchivedContracts] = useState(false);
    const [showArchivedPayments, setShowArchivedPayments] = useState(false);
    const [statementSubcontractor, setStatementSubcontractor] = useState<Subcontractor | null>(null);
    const [printingPayment, setPrintingPayment] = useState<{ contract: Subcontract, payment: SubcontractPayment } | null>(null);
    const [printingContract, setPrintingContract] = useState<Subcontract | null>(null);

    // --- SEARCH / FILTERS ---
    const [searchTerm, setSearchTerm] = useState('');
    const [contractStatusFilter, setContractStatusFilter] = useState<'all' | 'active' | 'completed' | 'draft' | 'cancelled'>('all');
    const [specialtyFilter, setSpecialtyFilter] = useState('all');
    const [contractorStatusFilter, setContractorStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
    const debouncedSearch = useDebouncedValue(searchTerm);
    const { page: listPage, setPage: setListPage } = useListPage([debouncedSearch, specialtyFilter, contractorStatusFilter]);

    // --- FORM STATES ---
    const [showSubcontractorForm, setShowSubcontractorForm] = useState(false);
    const [currentSubcontractor, setCurrentSubcontractor] = useState<Partial<Subcontractor>>({ status: 'active', rating: 3 });

    const [showSubcontractForm, setShowSubcontractForm] = useState(false);
    const [currentSubcontract, setCurrentSubcontract] = useState<Partial<Subcontract>>({
        status: 'draft',
        progressPercentage: 0,
        payments: [],
        date: riyadhDateString()
    });

    const [showPaymentForm, setShowPaymentForm] = useState(false);
    const [selectedContractId, setSelectedContractId] = useState<string>('');
    const [currentPayment, setCurrentPayment] = useState<Partial<SubcontractPayment>>({
        status: 'pending',
        dueDate: riyadhDateString()
    });

    // UI Mod: Add state for the specific payment currently being paid (converted to expense)
    const [payingPayment, setPayingPayment] = useState<{ contractId: string, paymentId: string, amount: number, paymentMethod: 'cash' | 'transfer' | 'check', referenceNumber: string, paymentDate: string, bankAccountId: string, chequeDueDate: string } | null>(null);


    // --- STATS ---
    const stats = useMemo(() => subcontractStats(subcontracts, riyadhDateString()), [subcontracts]);

    const filteredContracts = useMemo(() => subcontracts.filter(c =>
        Boolean(c.archived) === showArchivedContracts &&
        (contractStatusFilter === 'all' || c.status === contractStatusFilter) &&
        [c.number, c.subcontractorName, c.projectName, c.scopeOfWork].some(v => v?.toLowerCase().includes(debouncedSearch.trim().toLowerCase()))
    ), [subcontracts, contractStatusFilter, debouncedSearch, showArchivedContracts]);
    const filteredSubcontractors = useMemo(() => subcontractors.filter(s =>
        (specialtyFilter === 'all' || s.specialty === specialtyFilter) &&
        (contractorStatusFilter === 'all' || s.status === contractorStatusFilter) &&
        [s.name, s.specialty, s.contactPerson, s.phone].some(v => v?.toLowerCase().includes(debouncedSearch.trim().toLowerCase()))
    ), [subcontractors, debouncedSearch, specialtyFilter, contractorStatusFilter]);
    const specialties = useMemo(() => Array.from(new Set(subcontractors.map(s => s.specialty).filter(Boolean))), [subcontractors]);

    // --- SUBCONTRACTOR ACTIONS ---
    const handleSaveSubcontractor = async () => {
        if (!currentSubcontractor.name || !currentSubcontractor.specialty) {
            return alert('الاسم والتخصص مطلوبان');
        }

        if (currentSubcontractor.id) {
            if (!await updateSubcontractor(currentSubcontractor.id, currentSubcontractor as Partial<Subcontractor>)) return;
        } else {
            if (!await addSubcontractor(currentSubcontractor as Omit<Subcontractor, 'id' | 'createdAt'>)) return;
        }

        setShowSubcontractorForm(false);
        setCurrentSubcontractor({ status: 'active', rating: 3 });
    };

    // --- CONTRACT ACTIONS ---
    const handleSaveSubcontract = async () => {
        if (!currentSubcontract.subcontractorId || !currentSubcontract.projectId || !Number.isFinite(currentSubcontract.totalAmount) || currentSubcontract.totalAmount! <= 0) {
            return alert('يجب اختيار المقاول، المشروع، وإدخال القيمة الإجمالية');
        }

        if (!currentSubcontract.startDate || !currentSubcontract.endDate || currentSubcontract.endDate <= currentSubcontract.startDate) {
            alert('يجب أن يكون تاريخ الانتهاء بعد تاريخ البدء'); return;
        }
        if (!currentSubcontract.scopeOfWork?.trim()) {
            alert('يرجى إدخال نطاق العمل قبل حفظ العقد'); return;
        }
        if (currentSubcontract.status === 'completed' && Number(currentSubcontract.progressPercentage || 0) !== 100) {
            alert('لا يمكن وضع العقد كمكتمل قبل تسجيل نسبة إنجاز 100٪. استخدم حالة «نشط» أثناء التنفيذ.');
            return;
        }
        const subc = subcontractors.find(s => s.id === currentSubcontract.subcontractorId);
        const proj = projects.find(p => p.id === currentSubcontract.projectId);

        const isNewContract = !(currentSubcontract as any).id;
        const newContractData = {
            ...currentSubcontract,
            // New contracts always start as drafts; completion is a later
            // lifecycle transition that requires 100% progress.
            status: isNewContract ? 'draft' : currentSubcontract.status,
            progressPercentage: Number(currentSubcontract.progressPercentage || 0),
            subcontractorName: subc?.name || '',
            projectName: proj?.name || '',
            number: currentSubcontract.number || `SUB-${Date.now()}`
        } as Omit<Subcontract, 'id'> | Subcontract;

        if ((currentSubcontract as any).id) {
            if (!await updateSubcontract((currentSubcontract as Subcontract).id, newContractData)) return;
        } else {
            if (!await addSubcontract(newContractData as Omit<Subcontract, 'id'>)) return;
        }

        setShowSubcontractForm(false);
        setCurrentSubcontract({ status: 'draft', progressPercentage: 0, payments: [], date: riyadhDateString() });
    };

    // --- PAYMENT ACTIONS ---
    const handleSavePayment = async () => {
        if (!selectedContractId || !currentPayment.description?.trim()) {
            return alert('وصف المستخلص مطلوب');
        }

        const contract = subcontracts.find(c => c.id === selectedContractId);
        if (!contract) return;

        const gross = Number(currentPayment.grossWorkValue ?? currentPayment.amount ?? 0);
        const vat = Number(currentPayment.vatAmount || 0), retention = Number(currentPayment.retentionAmount || 0);
        const advance = Number(currentPayment.advanceRecoveryAmount || 0), deductions = Number(currentPayment.deductionsAmount || 0);
        const net = roundMoney(gross + vat - retention - advance - deductions);
        if (![gross, vat, retention, advance, deductions].every(v => Number.isFinite(v) && v >= 0 && Math.round(v * 100) / 100 === v) || gross <= 0 || net <= 0 || !currentPayment.dueDate) {
            alert('تحقق من المبالغ: يجب أن تكون موجبة أو صفرًا بدقة هللتين، وصافي المستحق أكبر من صفر.'); return;
        }
        const advanceCap = subcontractAdvanceRecoveryCap(contract, vouchers, currentPayment.id || '');
        if (advance > advanceCap + 0.005) {
            alert(`استرداد الدفعة المقدمة يتجاوز المقدم المدفوع فعليًا المتبقي (${advanceCap.toLocaleString('ar-SA', { minimumFractionDigits: 2 })} ر.س). سجّل سند صرف الدفعة المقدمة أولًا أو خفّض الاسترداد.`);
            return;
        }
        if (!await savePayment(selectedContractId, { ...currentPayment, amount: net, grossWorkValue: gross, vatAmount: vat, retentionAmount: retention, advanceRecoveryAmount: advance, deductionsAmount: deductions })) return;
        setShowPaymentForm(false);
        setCurrentPayment({ status: 'pending', dueDate: riyadhDateString() });
        setSelectedContractId('');
    };

    const handleDeletePayment = async (contractId: string, paymentId: string) => {
        const contract = subcontracts.find(c => c.id === contractId);
        if (!contract) return;

        const payment = contract.payments?.find(p => p.id === paymentId);
        if (!payment) return;

        if (payment.archived) { await setArchive('certificate', paymentId, false); return; }
        const protectedPayment = payment.status !== 'pending' || !!payment.engineerApprovedAt;
        if (!(await confirmAction(protectedPayment
            ? { title: 'أرشفة الدفعة', message: 'ستُزال الدفعة من القائمة وتُؤرشف. ستبقى الحركة المالية في كشف الحساب ويمكن استعادتها.', confirmLabel: 'أرشفة الدفعة', danger: true }
            : { title: 'حذف مسودة الدفعة', message: 'ستُحذف مسودة الدفعة نهائيًا.', confirmLabel: 'حذف المسودة', danger: true }))) return;
        if (protectedPayment) await setArchive('certificate', paymentId, true);
        else await deletePayment(paymentId);
    };

    const handleRemoveContract = async (contract: Subcontract) => {
        if (contract.archived) { await setArchive('contract', contract.id, false); return; }
        const linked = contract.status !== 'draft' || !!contract.payments?.length || !!contract.attachments?.length || [...workOrders, ...receipts, ...vouchers].some(d => d.subcontractId === contract.id);
        if (!(await confirmAction(linked
            ? { title: 'أرشفة العقد', message: 'سيُؤرشف العقد ويُزال من القائمة. ستبقى قيوده وكشف حسابه محفوظة ويمكن استعادته.', confirmLabel: 'أرشفة العقد', danger: true }
            : { title: 'حذف مسودة العقد', message: 'ستُحذف مسودة العقد غير المرتبطة نهائيًا.', confirmLabel: 'حذف المسودة', danger: true }))) return;
        const ok = linked ? await setArchive('contract', contract.id, true) : await deleteSubcontract(contract.id);
        if (ok) setExpandedContractId(null);
    };

    const updatePaymentStatus = async (contractId: string, paymentId: string, newStatus: SubcontractPayment['status'], extraData?: any) => {
        const payment = subcontracts.find(c => c.id === contractId)?.payments.find(p => p.id === paymentId);
        if (!payment) return false;
        return newStatus === 'paid' ? payPayment(payment, extraData) : approvePayment(payment);
    };

    // --- RENDER MODALS ---
    const renderSubcontractorForm = () => (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 print:hidden">
            <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-lg flex-col rounded-md border border-slate-300 bg-white">
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 className="flex items-center gap-2 text-[15px] font-black text-brand-navy"><Building2 size={17} className="break-words text-brand-teal-dark" /> {currentSubcontractor.id ? 'تعديل بيانات مقاول' : 'تسجيل مقاول جديد'}</h3>
                    <div className="flex gap-1.5">
                        <button disabled={busy || !canManage} onClick={handleSaveSubcontractor} className={voucherBtnPrimaryClass}>{busy ? 'جارٍ الحفظ…' : 'حفظ المقاول'}</button>
                        <button title="إغلاق" aria-label="إغلاق" onClick={() => setShowSubcontractorForm(false)} className={voucherBtnClass}><X size={16} /></button>
                    </div>
                </div>
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className={voucherLabelClass}>اسم المؤسسة / الفرد</label>
                            <input title="الاسم" type="text" className={voucherInputClass}
                                value={currentSubcontractor.name || ''}
                                onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, name: e.target.value })}
                            />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>التخصص</label>
                            <select title="التخصص" className={voucherInputClass}
                                value={currentSubcontractor.specialty || ''}
                                onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, specialty: e.target.value })}
                            >
                                <option value="">-- اختر --</option>
                                <option value="تركيب ميكانيكا">تركيب ميكانيكا</option>
                                <option value="تركيب كهرباء">تركيب كهرباء</option>
                                <option value="أعمال مدنية">أعمال مدنية</option>
                                <option value="صيانة">صيانة</option>
                                <option value="تطوير">تطوير</option>
                            </select>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className={voucherLabelClass}>اسم المسؤول</label>
                            <input title="المسؤول" type="text" className={voucherInputClass}
                                value={currentSubcontractor.contactPerson || ''}
                                onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, contactPerson: e.target.value })}
                            />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>الهاتف</label>
                            <input title="الهاتف" type="text" className={voucherInputClass}
                                value={currentSubcontractor.phone || ''}
                                onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, phone: e.target.value })}
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className={voucherLabelClass}>اسم البنك</label>
                            <input title="البنك" type="text" className={voucherInputClass}
                                value={currentSubcontractor.bankName || ''}
                                onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, bankName: e.target.value })}
                            />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>رقم الحساب / الآيبان</label>
                            <input title="الحساب" type="text" className={voucherInputClass}
                                value={currentSubcontractor.bankAccountNumber || ''}
                                onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, bankAccountNumber: e.target.value })}
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className={voucherLabelClass}>الرقم الضريبي / الهوية</label>
                            <input title="الرقم" type="text" className={voucherInputClass}
                                value={currentSubcontractor.vatNumber || ''}
                                onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, vatNumber: e.target.value })}
                            />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>التقييم</label>
                            <select title="التقييم" className={voucherInputClass}
                                value={currentSubcontractor.rating || 3}
                                onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, rating: parseInt(e.target.value) as any })}
                            >
                                <option value={5}>ممتاز (5)</option>
                                <option value={4}>جيد جدا (4)</option>
                                <option value={3}>جيد (3)</option>
                                <option value={2}>مقبول (2)</option>
                                <option value={1}>ضعيف (1)</option>
                            </select>
                        </div>
                    </div>
                    <div>
                        <label className={voucherLabelClass}>ملاحظات والتزامات</label>
                        <textarea title="ملاحظات" className={`${voucherInputClass} h-16 resize-none`}
                            value={currentSubcontractor.notes || ''}
                            onChange={e => setCurrentSubcontractor({ ...currentSubcontractor, notes: e.target.value })}
                        />
                    </div>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-300 bg-slate-50 px-3 py-2">
                    <button onClick={() => setShowSubcontractorForm(false)} className={voucherBtnClass}>إلغاء</button>
                    <button disabled={busy || !canManage} onClick={handleSaveSubcontractor} className={voucherBtnPrimaryClass}>{busy ? 'جارٍ الحفظ…' : 'حفظ المقاول'}</button>
                </div>
            </div>
        </div>
    );

    const renderSubcontractForm = () => (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 print:hidden">
            <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-2xl flex-col rounded-md border border-slate-300 bg-white">
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 className="flex items-center gap-2 text-[15px] font-black text-brand-navy"><FileText size={17} className="break-words text-brand-teal-dark" /> {(currentSubcontract as any).id ? 'تعديل عقد باطن' : 'إنشاء عقد باطن جديد'}</h3>
                    <div className="flex gap-1.5">
                        <button disabled={busy || !canManage} onClick={handleSaveSubcontract} className={voucherBtnPrimaryClass}>{busy ? 'جارٍ الحفظ…' : 'حفظ العقد'}</button>
                        <button title="إغلاق" aria-label="إغلاق" onClick={() => setShowSubcontractForm(false)} className={voucherBtnClass}><X size={16} /></button>
                    </div>
                </div>
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className={voucherLabelClass}>المقاول</label>
                            <select title="المقاول" className={voucherInputClass}
                                value={currentSubcontract.subcontractorId || ''}
                                onChange={e => setCurrentSubcontract({ ...currentSubcontract, subcontractorId: e.target.value })}
                            >
                                <option value="">-- اختر المقاول --</option>
                                {subcontractors.filter(s => s.status === 'active').map(s => (
                                    <option key={s.id} value={s.id}>{s.name} ({s.specialty})</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className={voucherLabelClass}>المشروع المرتبط</label>
                            <select title="المشروع" className={voucherInputClass}
                                value={currentSubcontract.projectId || ''}
                                onChange={e => setCurrentSubcontract({ ...currentSubcontract, projectId: e.target.value })}
                            >
                                <option value="">-- اختر المشروع --</option>
                                {projects.filter(p => p.status !== 'completed').map(p => (
                                    <option key={p.id} value={p.id}>{p.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div>
                            <label className={voucherLabelClass}>رقم العقد</label>
                            <input title="رقم العقد" type="text" className={voucherInputClass}
                                value={currentSubcontract.number || ''}
                                placeholder="يتم التوليد تلقائياً"
                                onChange={e => setCurrentSubcontract({ ...currentSubcontract, number: e.target.value })}
                            />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>تاريخ العقد</label>
                            <input title="التاريخ" type="date" className={voucherInputClass}
                                value={currentSubcontract.date || ''}
                                onChange={e => setCurrentSubcontract({ ...currentSubcontract, date: e.target.value })}
                            />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>القيمة الإجمالية (ر.س)</label>
                            <input title="القيمة" type="number" className={voucherInputClass}
                                value={currentSubcontract.totalAmount || ''}
                                onChange={e => setCurrentSubcontract({ ...currentSubcontract, totalAmount: parseFloat(e.target.value) })}
                            />
                            <label className="block text-xs font-bold mt-3 mb-1">حد الدفعة المقدمة المتفق عليها (ر.س)</label>
                            <input type="number" min="0" aria-label="حد الدفعة المقدمة" value={currentSubcontract.advancePaymentAmount || 0} onChange={e => setCurrentSubcontract({ ...currentSubcontract, advancePaymentAmount: Number(e.target.value) })} className={voucherInputClass} />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                            <label className={voucherLabelClass}>تاريخ البدء</label>
                            <input title="البدء" type="date" className={voucherInputClass}
                                value={currentSubcontract.startDate || ''}
                                onChange={e => setCurrentSubcontract({ ...currentSubcontract, startDate: e.target.value })}
                            />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>تاريخ الانتهاء المتوقع</label>
                            <input title="الانتهاء" type="date" className={voucherInputClass}
                                value={currentSubcontract.endDate || ''}
                                onChange={e => setCurrentSubcontract({ ...currentSubcontract, endDate: e.target.value })}
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label>حالة العقد
                            <select title="حالة العقد" className={voucherInputClass} value={currentSubcontract.status || 'draft'} onChange={e => { const status = e.target.value as Subcontract['status']; setCurrentSubcontract({ ...currentSubcontract, status, progressPercentage: status === 'completed' ? 100 : currentSubcontract.progressPercentage }); }}>
                                <option value="draft">مسودة</option><option value="active">نشط</option><option value="completed">مكتمل</option><option value="cancelled">ملغي</option>
                            </select>
                        </label>
                        <label>نسبة الإنجاز %
                            <input title="نسبة إنجاز العقد" className={voucherInputClass} type="number" min="0" max="100" value={currentSubcontract.progressPercentage ?? 0} onChange={e => setCurrentSubcontract({ ...currentSubcontract, progressPercentage: Number(e.target.value) })} />
                        </label>
                    </div>
                    <div>
                        <label className={voucherLabelClass}>نطاق العمل (Scope of Work)</label>
                        <textarea title="نطاق العمل" className={`${voucherInputClass} h-24 resize-none`}
                            placeholder="تفاصيل الأعمال المطلوبة من المقاول..."
                            value={currentSubcontract.scopeOfWork || ''}
                            onChange={e => setCurrentSubcontract({ ...currentSubcontract, scopeOfWork: e.target.value })}
                        />
                    </div>
                </div>

                <div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-300 bg-slate-50 px-3 py-2">
                    <button onClick={() => setShowSubcontractForm(false)} className={voucherBtnClass}>إلغاء</button>
                    <button disabled={busy || !canManage} onClick={handleSaveSubcontract} className={voucherBtnPrimaryClass}>{busy ? 'جارٍ الحفظ…' : 'حفظ العقد'}</button>
                </div>
            </div>
        </div>
    );

    const renderPaymentForm = () => {
        const linkedContract = subcontracts.find(contract => contract.id === selectedContractId);
        const value = (key: 'grossWorkValue' | 'vatAmount' | 'retentionAmount' | 'advanceRecoveryAmount' | 'deductionsAmount') => Number(currentPayment[key] || (key === 'grossWorkValue' ? currentPayment.amount : 0) || 0);
        const net = roundMoney(value('grossWorkValue') + value('vatAmount') - value('retentionAmount') - value('advanceRecoveryAmount') - value('deductionsAmount'));
        const money = (n: number) => n.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const amountField = (key: 'grossWorkValue' | 'vatAmount' | 'retentionAmount' | 'advanceRecoveryAmount' | 'deductionsAmount', label: string, hint?: string) => (
            <label className={voucherLabelClass}>{label}{hint && <span className="block text-[11px] font-medium text-slate-400">{hint}</span>}
                <div className="relative mt-1"><input aria-label={label} type="number" min="0" step="0.01" inputMode="decimal" className="w-full rounded border border-slate-300 bg-white p-3 pl-12 tabular-nums font-bold text-slate-900 outline-none focus:border-brand-teal focus:ring-2 focus:ring-brand-teal-soft" value={currentPayment[key] ?? (key === 'grossWorkValue' ? currentPayment.amount ?? '' : '')} onChange={e => setCurrentPayment({ ...currentPayment, [key]: e.target.value === '' ? 0 : Number(e.target.value) })} /><span className="absolute left-3 top-3 text-xs text-slate-400">ر.س</span></div>
            </label>
        );
        return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 print:hidden" onMouseDown={e => { if (e.target === e.currentTarget) setShowPaymentForm(false); }}>
            <div role="dialog" aria-modal="true" aria-labelledby="certificate-form-title" className="flex max-h-[calc(100dvh-1rem)] w-full max-w-3xl flex-col rounded-md border border-slate-300 bg-white">
                <div className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2"><div><span className="text-[11px] font-extrabold text-brand-teal">دورة مستخلص مقاول الباطن · {linkedContract?.number}</span><h3 id="certificate-form-title" className="mt-1 flex items-center gap-2 text-xl font-black text-brand-navy"><DollarSign size={17} className="break-words text-brand-teal-dark" /> {currentPayment.id ? 'تعديل مسودة مستخلص' : 'مستخلص جديد'}</h3><p className="mt-1 text-xs text-slate-500">{linkedContract?.subcontractorName} — {linkedContract?.projectName}</p><p className="mt-1 text-xs text-slate-500">أدخل قيمة الأعمال ثم الاستقطاعات؛ يحسب النظام صافي المستحق تلقائيًا.</p></div><div className="flex gap-1.5"><button disabled={busy || !canManage || net <= 0} onClick={handleSavePayment} className={voucherBtnPrimaryClass}>{busy ? 'جارٍ الحفظ…' : 'حفظ المستخلص كمسودة'}</button><button aria-label="إغلاق" title="إغلاق" onClick={() => setShowPaymentForm(false)} className={voucherBtnClass}><X size={16} /></button></div></div>
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                    <div className="grid gap-4 sm:grid-cols-2"><label className={voucherLabelClass}>بيان المستخلص<input className={voucherInputClass} placeholder="مثال: مستخلص أعمال تركيب — المرحلة الأولى" value={currentPayment.description || ''} onChange={e => setCurrentPayment({ ...currentPayment, description: e.target.value })} /></label><label className={voucherLabelClass}>تاريخ الاستحقاق<input type="date" className={voucherInputClass} value={currentPayment.dueDate || ''} onChange={e => setCurrentPayment({ ...currentPayment, dueDate: e.target.value })} /></label></div>
                    <div className="rounded border border-slate-300 p-3"><div className="mb-4 flex items-center justify-between"><div><h4 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">تفاصيل الاحتساب</h4><p className="text-xs text-slate-500">المبالغ بالريال السعودي، حتى منزلتين عشريتين</p></div><span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-black text-slate-700">قيمة الأعمال والضريبة</span></div><div className="grid gap-4 sm:grid-cols-2">{amountField('grossWorkValue','قيمة الأعمال المنفذة قبل الضريبة','تدخل في تكلفة المشروع وقيمة المستخلص')}{amountField('vatAmount','ضريبة القيمة المضافة','صفر إذا لا تنطبق')}</div></div>
                    <div className="rounded border border-amber-200 bg-amber-50 p-3"><div className="mb-4"><h4 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">الحسميات والاستقطاعات</h4><p className="text-xs text-slate-500">تظهر كحسابات مستقلة عند اعتماد وترحيل المستخلص</p></div><div className="grid gap-4 sm:grid-cols-2">{amountField('retentionAmount','استبقاء محتجز','يُسجل ضمن ذمم الاستبقاء')}{amountField('advanceRecoveryAmount','استرداد دفعة مقدمة', (() => { const c = subcontracts.find(x => x.id === selectedContractId); return c ? `سقف الاسترداد من المقدم المدفوع فعليًا: ${subcontractAdvanceRecoveryCap(c, vouchers, currentPayment.id || '').toLocaleString('ar-SA', { minimumFractionDigits: 2 })} ر.س` : 'يخفض رصيد الدفعات المقدمة'; })())}{amountField('deductionsAmount','خصومات وغرامات','تُسجل كتخفيض لقيمة المستخلص')}</div></div>
                    <div className="grid gap-4 sm:grid-cols-2"><label className={voucherLabelClass}>نسبة الإنجاز المرتبطة % <span className="font-medium text-slate-400">(اختياري)</span><input type="number" min="0" max="100" step="0.01" className={`${voucherInputClass} tabular-nums`} value={currentPayment.progressPercentage ?? ''} onChange={e => setCurrentPayment({ ...currentPayment, progressPercentage: e.target.value === '' ? undefined : Number(e.target.value) })} /></label><label className={voucherLabelClass}>ملاحظات<input className={voucherInputClass} value={currentPayment.notes || ''} onChange={e => setCurrentPayment({ ...currentPayment, notes: e.target.value })} placeholder="مرجع محضر الاستلام أو ملاحظات إضافية" /></label></div>
                    <div className="overflow-hidden rounded border border-slate-300"><div className="flex flex-wrap items-center justify-between gap-2 bg-brand-navy px-3 py-2.5 text-white"><div><div className="text-xs text-brand-teal-soft">صافي المستحق للمقاول</div><div className="mt-0.5 text-2xl font-black tabular-nums">{money(net)} <span className="text-xs font-semibold">ر.س</span></div></div><CheckCircle2 size={22} className="text-[#7fd1d1]" /></div><div className="grid grid-cols-1 gap-x-4 gap-y-1.5 bg-slate-50 p-3 text-xs font-bold sm:grid-cols-3"><div>قيمة الأعمال <b className="float-left">{money(value('grossWorkValue'))}</b></div><div>الضريبة <b className="float-left">+ {money(value('vatAmount'))}</b></div><div>الاستبقاء <b className="float-left">− {money(value('retentionAmount'))}</b></div><div>استرداد المقدّم <b className="float-left">− {money(value('advanceRecoveryAmount'))}</b></div><div>الخصومات <b className="float-left">− {money(value('deductionsAmount'))}</b></div></div></div>
                    {net <= 0 && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">يجب أن يكون صافي المستحق أكبر من صفر.</p>}
                </div>
                <div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-300 bg-slate-50 px-3 py-2"><button onClick={() => setShowPaymentForm(false)} className={voucherBtnClass}>إلغاء</button><button disabled={busy || !canManage || net <= 0} onClick={handleSavePayment} className={voucherBtnPrimaryClass}>{busy ? 'جارٍ الحفظ…' : 'حفظ المستخلص كمسودة'}</button></div>
            </div>
        </div>;
    };

    const renderPayPaymentForm = () => {
        if (!payingPayment) return null;
        return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 print:hidden">
                <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-md flex-col rounded-md border border-slate-300 bg-white">
                    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2">
                        <h3 className="flex items-center gap-2 text-[15px] font-black text-brand-navy"><CheckCircle2 size={17} className="break-words text-brand-teal-dark" /> تحويل كمنصرف وإصدار سند</h3>
                        <button title="إغلاق" aria-label="إغلاق" onClick={() => setPayingPayment(null)} className={voucherBtnClass}><X size={16} /></button>
                    </div>
                    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                    <p className="rounded border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">
                        سيتم إنشاء سند صرف آلياً في قسم المصروفات وإدراجها ضمن تكاليف المشروع.
                    </p>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                                <label className={voucherLabelClass}>المبلغ</label>
                                <input title="المبلغ" type="number" disabled className={`${voucherInputClass} tabular-nums`}
                                    value={payingPayment.amount} />
                            </div>
                            <div>
                                <label className={voucherLabelClass}>تاريخ الصرف</label>
                                <input title="تاريخ الصرف" type="date" className={voucherInputClass}
                                    value={payingPayment.paymentDate}
                                    onChange={e => setPayingPayment({ ...payingPayment, paymentDate: e.target.value , bankAccountId: '', chequeDueDate: ''})}
                                />
                            </div>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                                <label className={voucherLabelClass}>طريقة الدفع</label>
                                <select title="طريقة الدفع" className={voucherInputClass}
                                    value={payingPayment.paymentMethod}
                                    onChange={e => setPayingPayment({ ...payingPayment, paymentMethod: e.target.value as any })}
                                >
                                    <option value="transfer">حوالة بنكية</option>
                                    <option value="cash">نقدي</option>
                                    <option value="check">شيك</option>
                                </select>
                            </div>
                            <div>
                                <label className={voucherLabelClass}>حساب الصرف (دفتر البنك والصندوق)</label>
                                <select title="حساب صرف مقاول الباطن" className={voucherInputClass} value={payingPayment.bankAccountId}
                                    onChange={e => setPayingPayment({ ...payingPayment, bankAccountId: e.target.value })}>
                                    <option value="">غير مرتبط — لن يدخل رصيد حساب</option>
                                    {ledgerAccounts.filter((a: any) => a.status !== 'archived').map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
                                </select>
                                {!payingPayment.bankAccountId && <p className="mt-1 text-[11px] font-bold text-amber-700">تنبيه: بلا حساب سيظهر السداد في «حركات غير مرتبطة» بدفتر السيولة.</p>}
                            </div>
                            <div>
                                <label className={voucherLabelClass}>رقم المرجع (اختياري)</label>
                                <input title="رقم المرجع" type="text" className={voucherInputClass}
                                    placeholder="رقم الحوالة أو الشيك"
                                    value={payingPayment.referenceNumber}
                                    onChange={e => setPayingPayment({ ...payingPayment, referenceNumber: e.target.value })}
                                />
                            </div>
                            {payingPayment.paymentMethod === 'check' && <div>
                                <label className={voucherLabelClass}>تاريخ استحقاق الشيك</label>
                                <input title="تاريخ استحقاق شيك مقاول الباطن" type="date" className={voucherInputClass}
                                    value={payingPayment.chequeDueDate || payingPayment.paymentDate}
                                    onChange={e => setPayingPayment({ ...payingPayment, chequeDueDate: e.target.value })} />
                                <p className="mt-1 text-[11px] font-bold text-slate-500">الشيك الصادر لا يخفض السيولة حتى يُصرف/يستحق.</p>
                            </div>}
                        </div>
                    </div>
                    <div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-300 bg-slate-50 px-3 py-2">
                        <button onClick={() => setPayingPayment(null)} className={voucherBtnClass}>إلغاء</button>
                        <button disabled={busy || !canFinance} onClick={async () => {
                            const saved = await updatePaymentStatus(payingPayment.contractId, payingPayment.paymentId, 'paid', {
                                paymentMethod: payingPayment.paymentMethod,
                                referenceNumber: payingPayment.referenceNumber,
                                paymentDate: payingPayment.paymentDate,
                                bankAccountId: payingPayment.bankAccountId || undefined,
                                chequeStatus: payingPayment.paymentMethod === 'check' ? 'issued' : undefined,
                                chequeDueDate: payingPayment.paymentMethod === 'check' ? (payingPayment.chequeDueDate || payingPayment.paymentDate) : undefined
                            });
                            if (saved) setPayingPayment(null);
                        }} className={voucherBtnPrimaryClass}>
                            تأكيد الدفع وإصدار السند
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    return (
        <div style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-right text-[13px] text-brand-ink print:overflow-visible print:bg-white" dir="rtl">
            <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><Users size={17} className="break-words text-brand-teal-dark" /> مقاولو الباطن</h1>
                {activeTab !== 'documents' && (
                    <div className="relative order-first w-full sm:order-none sm:max-w-[420px] sm:flex-1">
                        <Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="search" aria-label="بحث في عقود الباطن" placeholder="بحث بالاسم أو رقم العقد أو المشروع…" className={`${voucherInputClass} pe-8`} value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
                    </div>
                )}
                <div className="ms-auto flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-extrabold text-slate-500" role="status">{busy ? 'جارٍ الحفظ…' : syncStatus === 'syncing' ? 'جارٍ تحديث البيانات…' : syncStatus === 'error' ? 'تعذر تحديث البيانات' : 'البيانات محدثة'}</span>
                    <button onClick={() => void refresh().catch(() => {})} disabled={busy} className={voucherBtnClass}>تحديث</button>
                    {(activeTab === 'subcontractors' || activeTab === 'dashboard') && (
                        <button disabled={!canManage || busy} onClick={() => { setCurrentSubcontractor({ status: 'active', rating: 3 }); setShowSubcontractorForm(true); }} className={voucherBtnPrimaryClass}><Plus size={15} /> مقاول جديد</button>
                    )}
                    {(activeTab === 'contracts' || activeTab === 'dashboard') && (
                        <button disabled={!canManage || busy} onClick={() => { setCurrentSubcontract({ status: 'draft', progressPercentage: 0, payments: [], date: riyadhDateString() }); setShowSubcontractForm(true); }} className={voucherBtnPrimaryClass}><Plus size={15} /> عقد جديد</button>
                    )}
                </div>
            </header>
            {error && <div role="alert" className="no-print fixed inset-x-3 top-3 z-[10000] mx-auto max-w-lg rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">{error}</div>}

            <div className={`mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3 ${statementSubcontractor || printingPayment || printingContract ? 'print:hidden' : ''}`}>

                {/* Dashboard Stats */}
                <VoucherStats items={[
                    { label: 'عقود باطن نشطة', value: String(stats.activeContracts), tone: 'navy' },
                    { label: 'إجمالي الالتزامات (ر.س)', value: stats.totalCommitted.toLocaleString('ar-SA'), tone: 'red' },
                    { label: 'إجمالي المستخلص المنصرف (ر.س)', value: stats.totalPaid.toLocaleString('ar-SA'), tone: 'teal' },
                    { label: 'مستخلصات بانتظار الاعتماد (ر.س)', value: stats.totalPending.toLocaleString('ar-SA') },
                    { label: 'معتمدة بانتظار الصرف (ر.س)', value: (stats.totalApproved || 0).toLocaleString('ar-SA') },
                ]} />
                <VoucherStats items={[
                    { label: 'بانتظار الاعتماد الهندسي', value: String(stats.pendingEngineering) },
                    { label: 'بانتظار الاعتماد المالي', value: String(stats.pendingFinance) },
                    { label: 'مستحقات متأخرة', value: String(stats.overduePending), tone: 'red' },
                    { label: 'المقاولون المسجلون', value: String(subcontractors.length), tone: 'navy' },
                ]} />

                {/* Navigation Tabs */}
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="أقسام مقاولي الباطن">
                    <button onClick={() => setActiveTab('dashboard')} className={`inline-flex min-h-10 items-center gap-1.5 rounded border px-3.5 py-1.5 text-[13px] font-extrabold transition sm:min-h-8 ${activeTab === 'dashboard' ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}><FileText size={15} /> نظرة عامة</button>
                    <button onClick={() => setActiveTab('subcontractors')} className={`inline-flex min-h-10 items-center gap-1.5 rounded border px-3.5 py-1.5 text-[13px] font-extrabold transition sm:min-h-8 ${activeTab === 'subcontractors' ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}><Building2 size={15} /> قائمة المقاولين</button>
                    <button onClick={() => setActiveTab('contracts')} className={`inline-flex min-h-10 items-center gap-1.5 rounded border px-3.5 py-1.5 text-[13px] font-extrabold transition sm:min-h-8 ${activeTab === 'contracts' ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}><Wrench size={15} /> سجل العقود</button>
                    <button onClick={() => setActiveTab('documents')} className={`inline-flex min-h-10 items-center gap-1.5 rounded border px-3.5 py-1.5 text-[13px] font-extrabold transition sm:min-h-8 ${activeTab === 'documents' ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}><Printer size={15} /> مستندات التنفيذ</button>
                </div>

                {activeTab === 'documents' && <SubcontractDocumentsPanel subcontracts={subcontracts} subcontractors={subcontractors} canManage={canManage} />}

                {activeTab === 'contracts' && <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-3 py-2">
                        <div><div><h2 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">سجل عقود مقاولي الباطن</h2><p className="mt-1 text-xs font-extrabold text-slate-500">متابعة العقود والإنجاز والمستخلصات</p></div></div>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-black text-slate-700">{filteredContracts.length} عقد ظاهر</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 border-b border-slate-300 p-3 md:grid-cols-4">
                        {[['all','كل العقود',subcontracts.length,'text-slate-700'],['active','قيد التنفيذ',subcontracts.filter(c => c.status === 'active').length,'text-blue-700'],['draft','مسودات',subcontracts.filter(c => c.status === 'draft').length,'text-amber-700'],['completed','مكتملة',subcontracts.filter(c => c.status === 'completed').length,'text-emerald-700']].map(([value,label,count,color]) => <button key={value} onClick={() => setContractStatusFilter(value as any)} className={`text-right p-3 rounded-md border transition ${contractStatusFilter === value ? 'border-brand-teal ring-2 ring-brand-teal-soft bg-brand-teal-soft' : 'border-slate-200 hover:bg-slate-50'}`}><span className="block text-xs font-bold text-slate-500">{label}</span><strong className={`text-xl font-black ${color}`}>{count}</strong></button>)}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-3">
                        <div className="relative min-w-[220px] flex-1"><Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" /><input type="search" aria-label="بحث متقدم في سجل العقود" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="ابحث برقم العقد أو المقاول أو المشروع…" className={`${voucherInputClass} pe-8`} /></div>
                        <button onClick={() => { setSearchTerm(''); setContractStatusFilter('all'); }} className={voucherBtnClass}>إعادة ضبط</button>
                        <select aria-label="حالة العقد في السجل" value={contractStatusFilter} onChange={e => setContractStatusFilter(e.target.value as typeof contractStatusFilter)} className={`${voucherInputClass} w-auto`}><option value="all">كل الحالات</option><option value="draft">مسودة</option><option value="active">قيد التنفيذ</option><option value="completed">مكتمل</option><option value="cancelled">ملغي</option></select>
                    </div>
                </div>}

                {/* Dashboard Tab Content */}
                {activeTab === 'dashboard' && (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        {/* In-body actions: the header buttons can sit off-screen
                            (wrapped header / scrolled tab), so the dashboard
                            body carries the same create actions. Header
                            buttons stay as they are. */}
                        {canManage && (
                            <div className="no-print flex flex-wrap items-center gap-1.5 lg:col-span-2">
                                <button data-action="dashboard-new-contract" disabled={busy} onClick={() => { setCurrentSubcontract({ status: 'draft', progressPercentage: 0, payments: [], date: riyadhDateString() }); setShowSubcontractForm(true); }} className={voucherBtnPrimaryClass}><Plus size={15} /> عقد جديد</button>
                                <button data-action="dashboard-new-subcontractor" disabled={busy} onClick={() => { setCurrentSubcontractor({ status: 'active', rating: 3 }); setShowSubcontractorForm(true); }} className={voucherBtnPrimaryClass}><Plus size={15} /> مقاول جديد</button>
                            </div>
                        )}
                        {/* Recent Contracts Content */}
                        <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                            <div className="border-b border-slate-300 bg-slate-100 px-3 py-2">
                                <h3 className="flex items-center gap-2 text-sm font-black text-brand-navy"><FileText size={18} /> أحدث العقود النشطة</h3>
                            </div>
                            <div className="space-y-2 p-3">
                                {subcontracts.filter(c => !c.archived && c.status === 'active').slice(0, 5).map(contract => (
                                    <div key={contract.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-300 px-3 py-2 hover:bg-slate-50">
                                        <div>
                                            <p className="break-words font-black text-brand-navy">{contract.projectName}</p>
                                            <p className="text-xs font-bold text-slate-500">{contract.subcontractorName}</p>
                                        </div>
                                        <div className="text-left">
                                            <p className="text-sm font-black tabular-nums text-red-700">{contract.totalAmount.toLocaleString()} ر.س</p>
                                            <p className="text-xs font-extrabold tabular-nums text-brand-teal">{contract.progressPercentage || 0}% إنجاز</p>
                                        </div>
                                    </div>
                                ))}
                                {subcontracts.filter(c => !c.archived && c.status === 'active').length === 0 && (
                                    <div className="px-3 py-8 text-center">
                                        <p className="font-black text-slate-500">لا توجد عقود نشطة حالياً</p>
                                        <button disabled={!canManage || busy} onClick={() => { setCurrentSubcontract({ status: 'draft', progressPercentage: 0, payments: [], date: riyadhDateString() }); setShowSubcontractForm(true); }} className={`${voucherBtnPrimaryClass} mt-3`}><Plus size={15} /> عقد جديد</button>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Recent Payments Content */}
                        <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                            <div className="border-b border-slate-300 bg-slate-100 px-3 py-2">
                                <h3 className="flex items-center gap-2 text-sm font-black text-brand-navy"><DollarSign size={18} /> آخر الدفعات</h3>
                            </div>
                            <div className="space-y-2 p-3">
                                {subcontracts.filter(c => !c.archived).flatMap(c => (c.payments || []).filter(p => !p.archived).map(p => ({ ...p, subcontractorName: c.subcontractorName, projectName: c.projectName }))).sort((a, b) => new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime()).slice(0, 5).map(payment => (
                                    <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-300 px-3 py-2 hover:bg-slate-50">
                                        <div>
                                            <p className="break-words font-black text-brand-navy">{payment.subcontractorName}</p>
                                            <p className="text-xs font-bold text-slate-500">{payment.description}</p>
                                        </div>
                                        <div className="text-left">
                                            <p className="text-sm font-black tabular-nums text-brand-teal-dark">{payment.amount.toLocaleString()} ر.س</p>
                                            <span className={`px-2 py-0.5 rounded text-[10px] ${payment.status === 'paid' ? 'bg-green-100 text-green-700' : payment.status === 'approved' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>
                                                {payment.status === 'paid' ? 'تم الصرف' : payment.status === 'approved' ? 'معتمد للصرف' : 'قيد الانتظار'}
                                            </span>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                )}

                {/* Subcontractors Tab */}
                {activeTab === 'subcontractors' && (
                    <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-3 py-2">
                            <div><h2 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">دليل المقاولين</h2>
                            <p className="mt-1 text-xs font-extrabold text-slate-500">بيانات التواصل والتخصص والتقييم والحالة</p></div>
                            <span aria-live="polite" className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-black text-slate-700">{filteredSubcontractors.length} من {subcontractors.length} مقاول</span>
                        </div>
                        <div className="grid gap-2 border-b border-slate-300 p-3 sm:grid-cols-3">
                            <div><label className={voucherLabelClass}>التخصص</label>
                                <select aria-label="تصفية بالتخصص" value={specialtyFilter} onChange={e => setSpecialtyFilter(e.target.value)} className={voucherInputClass}>
                                    <option value="all">كل التخصصات</option>{specialties.map(sp => <option key={sp} value={sp}>{sp}</option>)}
                                </select></div>
                            <div><label className={voucherLabelClass}>الحالة</label>
                                <select aria-label="تصفية بحالة المقاول" value={contractorStatusFilter} onChange={e => setContractorStatusFilter(e.target.value as any)} className={voucherInputClass}>
                                    <option value="all">كل الحالات</option><option value="active">نشط</option><option value="inactive">غير نشط</option>
                                </select></div>
                            <div className="flex items-end"><button type="button" onClick={() => { setSearchTerm(''); setSpecialtyFilter('all'); setContractorStatusFilter('all'); }} className={voucherBtnClass}>إعادة ضبط التصفية</button></div>
                        </div>
                        <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[820px] border-collapse">
                            <thead><tr><th className={voucherThClass}>اسم المقاول</th><th className={voucherThClass}>التخصص</th><th className={voucherThClass}>التواصل</th><th className={voucherThClass}>العقود</th><th className={voucherThClass}>التقييم</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراءات</th></tr></thead>
                            <tbody>
                                {pageSlice(filteredSubcontractors, listPage).map(sub => (
                                    <tr key={sub.id} className="hover:bg-slate-50">
                                        <td className={voucherTdClass + ' whitespace-normal'}>
                                            <div className="flex items-center gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-teal font-black text-white">{sub.name?.trim().charAt(0) || 'م'}</span><p className="break-words font-black text-brand-navy">{sub.name}</p></div>
                                        </td>
                                        <td className={voucherTdClass + ' whitespace-normal'}>{sub.specialty}</td>
                                        <td className={voucherTdClass + ' whitespace-normal'}>
                                            <p className="text-xs">{sub.contactPerson}</p>
                                            <p className="tabular-nums text-xs mt-1" dir="ltr">{sub.phone}</p>
                                        </td>
                                        <td className={voucherTdClass}><span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-black text-slate-700">{subcontracts.filter(c => c.subcontractorId === sub.id).length}</span></td>
                                        <td className={voucherTdClass}>
                                            <div className="flex justify-center text-amber-500">
                                                {[...Array(5)].map((_, i) => (
                                                    <span key={i} className={i < (sub.rating || 0) ? 'text-amber-500' : 'text-gray-300'}>★</span>
                                                ))}
                                            </div>
                                        </td>
                                        <td className={voucherTdClass}>
                                            <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ${sub.status === 'active' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                                                {sub.status === 'active' ? 'نشط' : 'غير نشط'}
                                            </span>
                                        </td>
                                        <td className={voucherTdClass}>
                                            <div className="flex flex-wrap gap-1.5">
                                                <button title="تعديل المقاول" onClick={() => { setCurrentSubcontractor(sub); setShowSubcontractorForm(true); }} className={voucherBtnClass}><Edit size={16} /></button>
                                                <button title="كشف حساب" onClick={() => setStatementSubcontractor(sub)} className={voucherBtnNavyClass}><FileText size={16} /></button>
                                                <button disabled={busy || !canManage} title="حذف المقاول" onClick={async () => { const linked = subcontracts.some(c => c.subcontractorId === sub.id); if (linked) { window.alert('لا يمكن حذف مقاول مرتبط بعقود؛ عطّله من تعديل بياناته بدل الحذف.'); return; } if (await confirmAction({ title: `حذف المقاول «${sub.name}»`, message: 'سيُحذف المقاول نهائيًا.', confirmLabel: 'حذف المقاول', danger: true })) void deleteSubcontractor(sub.id); }} className="inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-2.5 py-1.5 text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8"><Trash2 size={16} /></button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                {filteredSubcontractors.length === 0 && (
                                    <tr><td colSpan={7} className="px-3 py-10 text-center font-black text-slate-500">لا توجد نتائج مطابقة. جرّب تغيير البحث أو أضف مقاولًا جديدًا.</td></tr>
                                )}
                            </tbody>
                        </table></div>
                        <div className="divide-y divide-slate-200 md:hidden">
                            {pageSlice(filteredSubcontractors, listPage).map(sub => (
                                <article key={sub.id} className="space-y-2 p-3">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <b className="min-w-0 break-words text-brand-navy">{sub.name}</b>
                                        <VoucherBadge tone={sub.status === 'active' ? 'ok' : 'out'}>{sub.status === 'active' ? 'نشط' : 'غير نشط'}</VoucherBadge>
                                    </div>
                                    <p className="text-xs font-bold text-slate-500">{sub.specialty || '—'}{sub.contactPerson ? ` · ${sub.contactPerson}` : ''}{sub.phone ? ` · ${sub.phone}` : ''} · {subcontracts.filter(c => c.subcontractorId === sub.id).length} عقد</p>
                                    <div className="flex flex-wrap gap-1.5">
                                        <button title="تعديل المقاول" onClick={() => { setCurrentSubcontractor(sub); setShowSubcontractorForm(true); }} className={voucherBtnClass}><Edit size={15} /> تعديل</button>
                                        <button title="كشف حساب" onClick={() => setStatementSubcontractor(sub)} className={voucherBtnNavyClass}><FileText size={15} /> كشف حساب</button>
                                    </div>
                                </article>
                            ))}
                            {filteredSubcontractors.length === 0 && <p className="px-3 py-10 text-center font-black text-slate-500">لا توجد نتائج مطابقة. جرّب تغيير البحث أو التصفية.</p>}
                        </div>
                        <ListPager total={filteredSubcontractors.length} page={listPage} onPage={setListPage} />
                    </div>
                )}

                {/* Contracts Tab */}
                {activeTab === 'contracts' && (
                    <div className="grid gap-3">
                        <div className="flex flex-wrap items-center gap-2"><label className="inline-flex min-h-10 items-center gap-2 text-[13px] font-extrabold text-slate-600"><input type="checkbox" className="h-4 w-4 accent-brand-teal" checked={showArchivedContracts} onChange={e => { setShowArchivedContracts(e.target.checked); setExpandedContractId(null); }} /> العقود المؤرشفة ({subcontracts.filter(c => c.archived).length})</label><span className="text-xs font-extrabold text-slate-500">الأرشفة تخفي السجل وتحافظ على بياناته المالية.</span></div>
                        <SubcontractRegister contracts={filteredContracts} selectedId={expandedContractId} onSelect={setExpandedContractId} onRemove={c => void handleRemoveContract(c)} canManage={canManage} busy={busy} />
                        {filteredContracts.filter(c => c.id === expandedContractId).map(contract => (
                            <div id="subcontract-detail" key={contract.id} className="overflow-hidden rounded-md border border-slate-300 bg-white">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-slate-100 px-3 py-2">
                                    <div className="flex items-center gap-4">
                                        <h3 className="break-all border-r-4 border-brand-teal pr-2 text-[15px] font-black text-brand-navy">{contract.number}</h3>
                                        <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ${contract.status === 'active' ? 'bg-[#e0f2f1] text-brand-teal-dark' :
                                            contract.status === 'completed' ? 'bg-green-100 text-green-800' :
                                                contract.status === 'draft' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-800'
                                            }`}>
                                            {contract.status === 'active' ? 'قيد التنفيذ' : contract.status === 'completed' ? 'مكتمل' : contract.status === 'cancelled' ? 'ملغي' : 'مسودة'}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        <button aria-label="إغلاق تفاصيل العقد" onClick={() => setExpandedContractId(null)} className={voucherBtnClass}><X size={16} /></button>
                                        {contract.status === 'draft' && <button disabled={busy || !canManage} onClick={() => void updateSubcontract(contract.id, { status: 'active' })} className={voucherBtnPrimaryClass}><CheckCircle2 size={14} /> تفعيل العقد</button>}
                                        <button onClick={() => setPrintingContract(contract)} className={voucherBtnNavyClass}><Printer size={14} /> طباعة العقد</button>
                                        <button onClick={() => { setCurrentSubcontract(contract); setShowSubcontractForm(true); }} className={voucherBtnClass}><Edit size={14} /> تعديل</button>
                                        <button disabled={busy || !canManage} onClick={() => void handleRemoveContract(contract)} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8"><Trash2 size={14} /> {contract.archived ? 'استعادة العقد' : 'حذف / أرشفة'}</button>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 gap-3 p-3 md:grid-cols-3">
                                    <div className="space-y-2 font-bold">
                                        <div className="flex flex-wrap justify-between gap-2 border-b border-slate-200 pb-1">
                                            <span className="text-slate-500">المقاول المنفذ:</span>
                                            <span className="break-words text-slate-900">{contract.subcontractorName}</span>
                                        </div>
                                        <div className="flex flex-wrap justify-between gap-2 border-b border-slate-200 pb-1">
                                            <span className="text-slate-500">مرتبط بمشروع:</span>
                                            <span className="break-words text-brand-teal-dark">{contract.projectName}</span>
                                        </div>
                                        <div className="flex flex-wrap justify-between gap-2 border-b border-slate-200 pb-1">
                                            <span className="text-slate-500">تاريخ العقد:</span>
                                            <span className="tabular-nums text-slate-900">{contract.date}</span>
                                        </div>
                                        <div className="flex justify-between">
                                            <span className="text-slate-500">نسبة الإنجاز:</span>
                                            <span className="tabular-nums text-brand-teal">{contract.progressPercentage || 0}%</span>
                                        </div>
                                    </div>

                                    <div className="space-y-2 rounded border border-slate-300 bg-slate-50 p-3 font-bold">
                                        <div className="flex justify-between mb-2">
                                            <span className="text-slate-500">إجمالي العقد:</span>
                                            <span className="text-lg font-black tabular-nums text-brand-navy">{contract.totalAmount.toLocaleString()} ر.س</span>
                                        </div>
                                        <div className="flex justify-between text-xs">
                                            <span className="text-slate-500">المنصرف:</span>
                                            <span className="font-black tabular-nums text-brand-teal-dark">{(contract.payments || []).filter(p => p.status === 'paid').reduce((acc, p) => acc + p.amount, 0).toLocaleString()} ر.س</span>
                                        </div>
                                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                                            <div className="h-1.5 rounded-full bg-brand-teal transition-all" style={{ width: `${Math.min(100, ((contract.payments || []).filter(p => p.status === 'paid').reduce((acc, p) => acc + p.amount, 0) / contract.totalAmount) * 100)}%` }}></div>
                                        </div>
                                    </div>

                                    <div>
                                        <p className={voucherLabelClass}>ملخص النطاق:</p>
                                        <p className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded border border-slate-300 bg-slate-50 p-2.5 font-bold leading-6">
                                            {contract.scopeOfWork || 'لا يوجد وصف'}
                                        </p>
                                    </div>
                                </div>

                                <div className="no-print border-t border-slate-300 p-3">
                                    <label className="flex flex-wrap items-center gap-2 font-extrabold">مرفقات العقد
                                        <input type="file" disabled={busy || !canManage} accept="application/pdf,image/png,image/jpeg,image/webp" onChange={async e => {
                                            const file = e.target.files?.[0]; if (file) await uploadSubcontractAttachment(contract.id, file, file.type === 'application/pdf' ? 'pdf' : 'image'); e.target.value = '';
                                        }} />
                                    </label>
                                    {contract.attachments?.map(a => <button key={a.id} className="m-1 inline-flex min-h-10 items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-extrabold text-brand-teal-dark transition hover:bg-brand-teal-soft sm:min-h-8" onClick={async () => {
                                        try { if (a.storagePath) window.open(await subcontractService.attachmentUrl(a.storagePath), '_blank', 'noopener,noreferrer'); }
                                        catch (e: any) { alert(e.message); }
                                    }}>{a.name}</button>)}
                                </div>
                                {/* Payments / المستخلصات */}
                                <div className="border-t border-slate-300 bg-white p-3">
                                    <div className="flex justify-between items-center mb-3">
                                        <h4 className="flex items-center gap-2 text-sm font-black text-brand-navy"><DollarSign size={15} className="text-brand-teal" /> سجل المستخلصات</h4>
                                        <button disabled={!canManage || busy || contract.status !== 'active'} title={contract.status !== 'active' ? 'فعّل العقد أولاً' : 'إضافة دفعة مستحقة'} onClick={() => { setSelectedContractId(contract.id); setCurrentPayment({ status: 'pending', dueDate: riyadhDateString() }); setShowPaymentForm(true); }} className={voucherBtnPrimaryClass}>
                                            <Plus size={14} /> إضافة دفعة مستحقة
                                        </button>
                                    </div>
                                    <label className="mb-2 inline-flex min-h-10 items-center gap-2 text-[13px] font-extrabold text-slate-600"><input type="checkbox" className="h-4 w-4 accent-brand-teal" checked={showArchivedPayments} onChange={e => setShowArchivedPayments(e.target.checked)} /> عرض الدفعات المؤرشفة</label>
                                    {(!contract.payments || contract.payments.filter(p => Boolean(p.archived) === showArchivedPayments).length === 0) ? (
                                        <p className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-8 text-center font-black text-slate-500">لا توجد دفعات مسجلة</p>
                                    ) : (
                                        <div className="overflow-x-auto">
                                            <table className="w-full min-w-[860px] border-collapse">
                                                <thead><tr><th className={voucherThClass}>الوصف</th><th className={voucherThClass}>تاريخ الاستحقاق</th><th className={voucherThClass}>نسبة معتمدة</th><th className={voucherThClass}>الأعمال</th><th className={voucherThClass}>الاستقطاعات</th><th className={voucherThClass}>صافي المستحق</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراءات</th></tr></thead>
                                                <tbody>
                                                    {contract.payments.filter(p => Boolean(p.archived) === showArchivedPayments).map(payment => (
                                                        <tr key={payment.id}>
                                                            <td className={voucherTdClass + ' whitespace-normal font-bold'}>{payment.description}</td>
                                                            <td className={voucherTdClass + ' tabular-nums'}>{payment.dueDate}</td>
                                                            <td className={voucherTdClass + ' tabular-nums text-brand-teal-dark'}>{payment.progressPercentage ? `${payment.progressPercentage}%` : '-'}</td>
                                                            <td className={voucherTdClass + ' tabular-nums'}>{Number(payment.grossWorkValue ?? payment.amount).toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                            <td className={voucherTdClass + ' tabular-nums text-amber-800'}>{(Number(payment.retentionAmount || 0) + Number(payment.advanceRecoveryAmount || 0) + Number(payment.deductionsAmount || 0)).toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                            <td className={voucherTdClass + ' font-black tabular-nums text-brand-navy'}>{payment.amount.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                            <td className={voucherTdClass}>
                                                                <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ${payment.status === 'paid' ? 'bg-green-100 text-green-800' :
                                                                    payment.status === 'approved' ? 'bg-[#e0f2f1] text-brand-teal-dark' :
                                                                        'bg-amber-100 text-amber-800'
                                                                    }`}>
                                                                    {payment.status === 'paid' ? 'تم الصرف' : payment.status === 'approved' ? 'معتمد للصرف' : 'قيد الانتظار'}
                                                                </span>
                                                            </td>
                                                            <td className={voucherTdClass + ' whitespace-normal'}><div className="flex flex-wrap gap-1.5">
                                                                <button title="معاينة وطباعة المستخلص" onClick={() => setPrintingPayment({ contract, payment })} className={voucherBtnNavyClass}><Printer size={15} /> طباعة</button>
                                                                {!payment.archived && payment.status === 'pending' && (payment.engineerApprovedAt ? canFinance : canEngineer) && (
                                                                    <button title="اعتماد" onClick={() => updatePaymentStatus(contract.id, payment.id, 'approved')} className={voucherBtnClass}>{payment.engineerApprovedAt ? 'اعتماد مالي' : 'اعتماد هندسي'}</button>
                                                                )}
                                                                {!payment.archived && payment.status === 'pending' && !payment.engineerApprovedAt && canManage && <button title="تعديل المسودة" onClick={() => { setSelectedContractId(contract.id); setCurrentPayment(payment); setShowPaymentForm(true); }} className={voucherBtnClass}><Edit size={15} /></button>}
                                                                {!payment.archived && payment.status === 'approved' && canFinance && (
                                                                    <button title="تحويل كمنصرف" onClick={() => setPayingPayment({
                                                                        contractId: contract.id,
                                                                        paymentId: payment.id,
                                                                        amount: payment.amount,
                                                                        paymentMethod: 'transfer',
                                                                        referenceNumber: '',
                                                                        paymentDate: riyadhDateString()
                                                                    , bankAccountId: '', chequeDueDate: ''})} className={voucherBtnPrimaryClass}>تحويل كمنصرف</button>
                                                                )}
                                                                <button disabled={busy || !canManage} title={payment.archived ? 'استعادة الدفعة' : 'حذف / أرشفة الدفعة'} onClick={() => handleDeletePayment(contract.id, payment.id)} className="inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-2.5 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8">{payment.archived ? 'استعادة' : <Trash2 size={15} />}</button>
                                                            </div></td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                        {subcontracts.length === 0 && (
                            <div className="rounded-md border border-slate-300 bg-white px-3 py-10 text-center">
                                <FileText size={48} className="mx-auto text-gray-300 mb-4" />
                                <p className="font-black text-slate-500">لا توجد عقود باطن مسجلة حالياً</p>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {showSubcontractorForm && renderSubcontractorForm()}
            {showSubcontractForm && renderSubcontractForm()}
            {showPaymentForm && renderPaymentForm()}
            {payingPayment && renderPayPaymentForm()}

            {statementSubcontractor && <SubcontractStatement contractor={statementSubcontractor} contracts={subcontracts} onClose={() => setStatementSubcontractor(null)} />}

            {/* تنقّل سفلي للجوال */}
            <nav className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-[#142146] bg-brand-navy pb-[env(safe-area-inset-bottom)] sm:hidden" aria-label="تنقّل مقاولي الباطن">
                {([
                    ['dashboard', 'نظرة عامة', FileText],
                    ['subcontractors', 'المقاولون', Building2],
                    ['contracts', 'العقود', Wrench],
                    ['documents', 'المستندات', Printer],
                ] as const).map(([tab, label, Icon]) => (
                    <button key={tab} type="button" onClick={() => setActiveTab(tab)} aria-current={activeTab === tab ? 'page' : undefined}
                        className={`flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-extrabold ${activeTab === tab ? 'bg-brand-teal text-white' : 'text-slate-200'}`}>
                        <Icon size={17} />{label}
                    </button>
                ))}
            </nav>


            {printingContract && (() => {
                const contract = printingContract;
                const contractor = subcontractors.find(x => x.id === contract.subcontractorId);
                const money = (v: number) => `${Number(v || 0).toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
                const payments = (contract.payments || []).filter(x => !x.archived);
                const paidTotal = payments.filter(x => x.status === 'paid').reduce((sum, x) => sum + Number(x.amount || 0), 0);
                const pendingTotal = payments.filter(x => x.status !== 'paid').reduce((sum, x) => sum + Number(x.amount || 0), 0);
                const statusLabel = contract.status === 'active' ? 'قيد التنفيذ' : contract.status === 'completed' ? 'مكتمل' : contract.status === 'cancelled' ? 'ملغي' : 'مسودة';
                const partyRows: Array<[string, string]> = [
                    ['الطرف الأول', 'جيلكو للمصاعد — JEELCO Elevators'],
                    ['الطرف الثاني (مقاول الباطن)', contractor?.name || contract.subcontractorName || '—'],
                    ['مسؤول المقاول', contractor?.contactPerson || '—'],
                    ['هاتف المقاول', contractor?.phone || '—'],
                    ['السجل / الهوية', contractor?.nationalId || '—'],
                    ['الرقم الضريبي للمقاول', contractor?.vatNumber || '—'],
                    ['عنوان المقاول', contractor?.address || '—'],
                    ['بنك المقاول', [contractor?.bankName, contractor?.bankAccountNumber].filter(Boolean).join(' — ') || '—'],
                ];
                const contractRows: Array<[string, string]> = [
                    ['رقم العقد', contract.number], ['تاريخ العقد', contract.date || '—'],
                    ['المشروع', contract.projectName || '—'], ['حالة العقد', statusLabel],
                    ['قيمة العقد الإجمالية', money(contract.totalAmount)],
                    ['حد الدفعة المقدمة المتفق عليها', money(Number(contract.advancePaymentAmount || 0))],
                    ['تاريخ البدء', contract.startDate || '—'], ['تاريخ الانتهاء المتوقع', contract.endDate || '—'],
                    ['نسبة الإنجاز المسجلة', `${Math.min(100, Math.max(0, Number(contract.progressPercentage || 0)))}%`],
                    ['المسدد حتى تاريخه', money(paidTotal)],
                    ['مستخلصات قيد الاعتماد/الصرف', money(pendingTotal)],
                    ['المتبقي من قيمة العقد (بعد الأعمال المعتمدة)', money(subcontractRemaining(contract))],
                ];
                const dl = (rows: Array<[string, string]>) => (
                    <dl className="jf-contract-dl overflow-hidden rounded border border-slate-300">
                        {rows.map(([label, value]) => (
                            <div key={label} className="grid grid-cols-[150px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[210px_1fr]">
                                <dt className="bg-slate-100 px-3 py-1.5 font-black text-slate-600">{label}</dt>
                                <dd className="m-0 break-words px-3 py-1.5 font-bold">{value}</dd>
                            </div>
                        ))}
                    </dl>
                );
                return (
                <div className="fixed inset-0 z-[9999] overflow-y-auto bg-brand-surface p-2 print:static print:overflow-visible print:bg-white print:p-0 sm:p-4" dir="rtl">
                    <style>{`@media print {
                      body:has(.jf-subcontract-contract) #root *:not(:has(.jf-subcontract-contract)):not(.jf-subcontract-contract):not(.jf-subcontract-contract *) { display: none !important; }
                      body #root .jf-subcontract-contract table { table-layout: fixed !important; }
                      body #root .jf-subcontract-contract th, body #root .jf-subcontract-contract td { white-space: normal !important; overflow-wrap: anywhere !important; }
                      body #root .jf-subcontract-contract tr { break-inside: auto !important; page-break-inside: auto !important; }
                      body #root .jf-subcontract-contract .jf-contract-dl { display: grid !important; grid-template-columns: 1fr 1fr !important; }
                      body #root .jf-subcontract-contract .jf-contract-dl > div { grid-template-columns: 118px 1fr !important; }
                    }`}</style>
                    <div className="no-print sticky top-0 z-10 mx-auto mb-3 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-2">
                        <b className="text-sm font-black text-brand-navy">معاينة عقد مقاول باطن — {contract.number}</b>
                        <div className="flex gap-1.5">
                            <button type="button" onClick={() => { void printDocument(); }} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة / PDF</button>
                            <button type="button" title="إغلاق" aria-label="إغلاق" onClick={() => setPrintingContract(null)} className={voucherBtnClass}><X size={16} /> إغلاق</button>
                        </div>
                    </div>
                    <div id="printable-area" className="jf-print-doc jf-subcontract-contract mx-auto w-full max-w-[210mm] rounded-md border border-slate-300 bg-white print:border-0">
                        <header className="flex flex-wrap items-center justify-between gap-3 rounded-t border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:rounded-none">
                            <div><b className="text-[17px] font-black">جيلكو للمصاعد</b><div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — إدارة عقود ومقاولي الباطن</div></div>
                            <div className="text-left text-[11px] font-bold text-brand-navy-soft">عقد مقاول باطن<br /><b dir="ltr" className="break-all text-[13px] text-white">{contract.number}</b></div>
                        </header>
                        {contract.status !== 'active' && contract.status !== 'completed' && (
                            <div className="jf-draft-banner border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm font-black text-amber-900">
                                حالة العقد: {statusLabel} — لا يُعتمد للتنفيذ أو الصرف قبل الاعتماد النهائي
                            </div>
                        )}
                        <div className="grid gap-3 p-3.5 print:p-0 print:pt-3">
                            <div className="text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">عقد مقاول باطن</h2></div>
                            <div><h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">أطراف العقد</h3>{dl(partyRows)}</div>
                            <div><h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">بيانات العقد والقيمة</h3>{dl(contractRows)}</div>
                            <div>
                                <h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">نطاق العمل</h3>
                                <div className="whitespace-pre-wrap break-words rounded border border-slate-300 p-3 font-bold leading-7">{contract.scopeOfWork || 'لا يوجد وصف لنطاق العمل'}</div>
                            </div>
                            <div>
                                <h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">بنود عامة</h3>
                                <ol className="list-decimal space-y-1 pe-5 font-bold leading-6">
                                    <li>ينفذ مقاول الباطن الأعمال الواردة في نطاق العمل أعلاه وفق المواصفات والمخططات المعتمدة وتعليمات الطرف الأول.</li>
                                    <li>مدة التنفيذ من تاريخ البدء إلى تاريخ الانتهاء المتوقع المبينين في بيانات العقد، وأي تعديل على المدة أو النطاق أو القيمة يكون كتابيًا ومعتمدًا من الطرفين.</li>
                                    <li>قيمة العقد الإجمالية هي المبينة أعلاه، وتصرف المستحقات بمستخلصات معتمدة بعد حسم الاستبقاء واسترداد الدفعة المقدمة والخصومات المستحقة إن وجدت.</li>
                                    <li>يلتزم مقاول الباطن بسلامة العاملين والموقع والمعدات، وتسليم الأعمال خالية من العيوب الظاهرة والخفية.</li>
                                </ol>
                            </div>
                            {payments.length > 0 && <div>
                                <h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">المستخلصات المسجلة</h3>
                                <table className="w-full border-collapse">
                                    <colgroup><col style={{ width: '46%' }} /><col style={{ width: '16%' }} /><col style={{ width: '18%' }} /><col style={{ width: '20%' }} /></colgroup>
                                    <thead><tr><th className={voucherThClass}>البيان</th><th className={voucherThClass}>تاريخ الاستحقاق</th><th className={voucherThClass}>صافي المستحق</th><th className={voucherThClass}>الحالة</th></tr></thead>
                                    <tbody>{payments.map(x => <tr key={x.id}>
                                        <td className={voucherTdClass + ' whitespace-normal break-words font-bold'}>{x.description}</td>
                                        <td className={voucherTdClass + ' tabular-nums'}>{x.dueDate || '—'}</td>
                                        <td className={voucherTdClass + ' font-black tabular-nums'}>{money(x.amount)}</td>
                                        <td className={voucherTdClass + ' whitespace-normal'}>{x.status === 'paid' ? 'تم الصرف' : x.status === 'approved' ? 'معتمد للصرف' : 'قيد الاعتماد'}</td>
                                    </tr>)}</tbody>
                                </table>
                            </div>}
                            {contract.notes && <div className="rounded border border-slate-300 p-3"><b className="font-black text-brand-navy">ملاحظات:</b><p className="mt-1 whitespace-pre-wrap break-words font-bold">{contract.notes}</p></div>}
                            <div className="jf-keep grid grid-cols-1 gap-6 pt-6 text-center sm:grid-cols-2">
                                {['الطرف الأول — جيلكو للمصاعد (الاسم والتوقيع والختم)', 'الطرف الثاني — مقاول الباطن (الاسم والتوقيع والختم)'].map(label => (
                                    <div key={label}><p className="mb-12 text-[11px] font-extrabold text-slate-500">{label}</p><div className="mx-auto w-40 max-w-full border-b-2 border-slate-700" /></div>
                                ))}
                            </div>
                            <p className="text-center text-[11px] font-bold text-slate-500">قالب عقد مستخرج آليًا من نظام جيلكو للمصاعد · القيم بالريال السعودي</p>
                        </div>
                    </div>
                </div>
                );
            })()}

            {printingPayment && (() => {
                const { contract, payment } = printingPayment;
                const paid = payment.status === 'paid';
                const money = (v: number) => `${v.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
                const rows: Array<[string, string]> = [
                    ['قيمة الأعمال', money(Number(payment.grossWorkValue ?? payment.amount))],
                    ['ضريبة القيمة المضافة', money(Number(payment.vatAmount || 0))],
                    ['الاستبقاء', money(Number(payment.retentionAmount || 0))],
                    ['استرداد المقدّم', money(Number(payment.advanceRecoveryAmount || 0))],
                    ['خصومات وغرامات', money(Number(payment.deductionsAmount || 0))],
                ];
                const paidOthers = (contract.payments || []).filter(x => !x.archived && x.id !== payment.id && x.status === 'paid').reduce((sum, x) => sum + Number(x.amount || 0), 0);
                const remainingAfter = Math.max(0, subcontractRemaining(contract, payment.id) - Number(payment.grossWorkValue ?? payment.amount ?? 0));
                const methodLabel = payment.paymentMethod === 'cash' ? 'نقدًا' : payment.paymentMethod === 'check' ? 'شيك' : payment.paymentMethod === 'transfer' ? 'تحويل بنكي' : '—';
                return (
                <div className="fixed inset-0 z-[9999] overflow-y-auto bg-brand-surface p-2 print:static print:overflow-visible print:bg-white print:p-0 sm:p-4" dir="rtl">
                    <style>{`@media print {
                      body:has(.jf-payment-certificate) #root *:not(:has(.jf-payment-certificate)):not(.jf-payment-certificate):not(.jf-payment-certificate *) { display: none !important; }
                      body #root .jf-payment-certificate { display: flex !important; flex-direction: column !important; min-height: 242mm !important; }
                      body #root .jf-payment-certificate table { table-layout: fixed !important; }
                      body #root .jf-payment-certificate th, body #root .jf-payment-certificate td { white-space: normal !important; overflow-wrap: anywhere !important; }
                      body #root .jf-payment-certificate .jf-cert-end { margin-top: auto !important; }
                      body #root .jf-payment-certificate tr { break-inside: auto !important; page-break-inside: auto !important; }
                      body #root .jf-subcontract-contract tr { break-inside: auto !important; page-break-inside: auto !important; }
                    }`}</style>
                    <div className="no-print sticky top-0 z-10 mx-auto mb-3 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-2">
                        <b className="text-sm font-black text-brand-navy">معاينة شهادة الدفع — عقد {contract.number}</b>
                        <div className="flex gap-1.5">
                            <button type="button" onClick={() => { void printDocument(); }} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة / PDF</button>
                            <button type="button" title="إغلاق" aria-label="إغلاق" onClick={() => setPrintingPayment(null)} className={voucherBtnClass}><X size={16} /> إغلاق</button>
                        </div>
                    </div>
                    <div id="printable-area" className="jf-print-doc jf-payment-certificate mx-auto w-full max-w-[210mm] rounded-md border border-slate-300 bg-white print:border-0">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-brand-teal px-4 py-3">
                            <div>
                                <div className="text-lg font-black text-brand-navy">جيلكو للمصاعد</div>
                                <div className="text-[11px] font-extrabold text-slate-500">قسم عقود الباطن</div>
                            </div>
                            <div className="text-left">
                                <h2 className="text-base font-black text-brand-navy">شهادة دفع / مستخلص مقاول</h2>
                                <p className="text-[11px] font-extrabold text-slate-500" dir="ltr">Payment Certificate</p>
                            </div>
                        </div>
                        {!paid && (
                            <div className="jf-draft-banner border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm font-black text-amber-900">
                                حالة المستخلص: {payment.status === 'approved' ? 'معتمد — لم يُصرف بعد' : 'قيد الاعتماد — غير مصروف'} — هذه الشهادة لا تثبت الصرف
                            </div>
                        )}
                        <div className="grid gap-3 p-4">
                            <table className="w-full border-collapse">
                                <colgroup><col style={{ width: '18%' }} /><col style={{ width: '32%' }} /><col style={{ width: '18%' }} /><col style={{ width: '32%' }} /></colgroup>
                                <tbody>
                                    <tr><th className={voucherThClass}>رقم العقد</th><td className={voucherTdClass + ' whitespace-normal break-all font-black tabular-nums'}>{contract.number}</td>
                                        <th className={voucherThClass}>المقاول</th><td className={voucherTdClass + ' whitespace-normal break-words font-black'}>{contract.subcontractorName}</td></tr>
                                    <tr><th className={voucherThClass}>المشروع</th><td className={voucherTdClass + ' whitespace-normal'}>{contract.projectName || '—'}</td>
                                        <th className={voucherThClass}>نسبة الإنجاز</th><td className={voucherTdClass + ' tabular-nums'}>{payment.progressPercentage ? `${payment.progressPercentage}%` : '—'}</td></tr>
                                    <tr><th className={voucherThClass}>تاريخ الاستحقاق</th><td className={voucherTdClass + ' tabular-nums'}>{payment.dueDate || '—'}</td>
                                        <th className={voucherThClass}>تاريخ الصرف</th><td className={voucherTdClass + ' tabular-nums'}>{paid ? (payment.paymentDate || '—') : 'لم يُصرف'}</td></tr>
                                    <tr><th className={voucherThClass}>قيمة العقد</th><td className={voucherTdClass + ' tabular-nums'}>{money(contract.totalAmount)}</td>
                                        <th className={voucherThClass}>مسدد سابقًا</th><td className={voucherTdClass + ' tabular-nums'}>{money(paidOthers)}</td></tr>
                                    <tr><th className={voucherThClass}>المتبقي بعد هذا المستخلص</th><td className={voucherTdClass + ' tabular-nums'}>{money(remainingAfter)}</td>
                                        <th className={voucherThClass}>طريقة / مرجع الصرف</th><td className={voucherTdClass + ' whitespace-normal break-all'}>{paid ? [methodLabel, payment.referenceNumber].filter(Boolean).join(' — ') : 'لم يُصرف'}</td></tr>
                                    <tr><th className={voucherThClass}>الاعتماد الهندسي</th><td className={voucherTdClass + ' whitespace-normal'}>{payment.engineerApprovedAt ? 'معتمد' : 'قيد الاعتماد'}</td>
                                        <th className={voucherThClass}>الاعتماد المالي</th><td className={voucherTdClass + ' whitespace-normal'}>{payment.financeApprovedAt ? 'معتمد' : payment.status === 'paid' ? 'مصروف' : 'قيد الاعتماد'}</td></tr>
                                    <tr><th className={voucherThClass}>الوصف</th><td colSpan={3} className={voucherTdClass + ' whitespace-pre-wrap break-words'}>مقاولات باطن لمشروع ({contract.projectName || '—'}) — {payment.description || '—'}</td></tr>
                                    {payment.notes && <tr><th className={voucherThClass}>ملاحظات</th><td colSpan={3} className={voucherTdClass + ' whitespace-pre-wrap break-words'}>{payment.notes}</td></tr>}
                                </tbody>
                            </table>
                            <div className="overflow-hidden rounded border border-slate-300">
                                <table className="w-full border-collapse">
                                    <colgroup><col style={{ width: '65%' }} /><col style={{ width: '35%' }} /></colgroup>
                                    <thead><tr><th className={voucherThClass}>البند</th><th className={voucherThClass}>المبلغ</th></tr></thead>
                                    <tbody>{rows.map(([label, value]) => (
                                        <tr key={label}><td className={voucherTdClass + ' whitespace-normal font-bold'}>{label}</td><td className={voucherTdClass + ' tabular-nums'}>{value}</td></tr>
                                    ))}</tbody>
                                </table>
                                <div className="jf-keep flex flex-wrap items-center justify-between gap-2 bg-brand-navy px-3 py-2.5 font-black text-white">
                                    <span>صافي المستحق</span><span className="tabular-nums">{money(payment.amount)}</span>
                                </div>
                            </div>
                            <div className="jf-keep jf-cert-end grid grid-cols-1 gap-6 pt-8 text-center sm:grid-cols-3">
                                {['مهندس المشروع / الاعتماد', 'المالية / الصندوق', 'توقيع المستلم (المقاول)'].map(label => (
                                    <div key={label}>
                                        <p className="mb-10 text-[11px] font-extrabold text-slate-500">{label}</p>
                                        <div className="mx-auto w-40 max-w-full border-b-2 border-slate-700" />
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
                );
            })()}
        </div>
    );
};
