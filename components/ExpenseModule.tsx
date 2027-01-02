
import React, { useState, useEffect, useMemo } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { Wallet, Plus, Search, Edit, Trash2, Printer, Save, ArrowLeft, Upload, FileText, X, ImageIcon, Banknote, Calendar, Download, PieChart, Filter, Eye, Paperclip, Briefcase } from 'lucide-react';
import { Expense, ExpenseCategory, Attachment, CompanyConfig, Project, SupplierPayment, Supplier, EmployeePayment } from '../types';
import { useProject } from '../contexts/ProjectContext.tsx';
import { usePurchase } from '../contexts/PurchaseContext.tsx';
import { useHR } from '../contexts/HRContext.tsx';
import { useData } from '../contexts/DataContext.tsx';
import { amountInArabicWords } from '../lib/invoiceCalculations.mjs';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { VoucherPrint, VoucherSaveNotice, VoucherPage, VoucherTabs, VoucherStats, VoucherBadge, paymentMethodLabels, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass, voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherIconBtnClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { riyadhDateString } from '../lib/projectFinance.mjs';
import { useManager } from '../contexts/ManagerContext.tsx';
import { cloudService } from '../services/cloudService.ts';
import { ShareButton } from './ShareButton.tsx';
import { useConfirm } from './AppFeedback.tsx';
import {
    expenseVatSplit, isDerivedExpenseCategory, nextDocumentNumber, validateDocumentDate,
} from '../lib/governance.mjs';

const INITIAL_CONFIG: CompanyConfig = {
  taxNumber: '',
    logo: null,
    stamp: null,
    headerTitle: 'جيلكو للمصاعد',
    headerSubtitle: 'JEELCO Elevators',
    footerText: '',
    contactPhone: '',
    contactEmail: '',
    bankAccounts: []
};

const EXPENSE_BANKS = [
    "مصرف الراجحي",
    "البنك الأهلي التجاري (SNB)",
    "بنك الرياض",
    "بنك الإنماء",
    "بنك البلاد",
    "البنك السعودي الفرنسي",
    "STC Pay",
    "أخرى"
];

const DEFAULT_CATEGORIES: ExpenseCategory[] = [
    { id: 'rent', name: 'إيجارات' },
    { id: 'salary', name: 'رواتب وأجور' },
    { id: 'fuel', name: 'وقود وصيانة سيارات' },
    { id: 'office', name: 'ضيافة ولوازم مكتبية' },
    { id: 'gov', name: 'رسوم حكومية' },
    { id: 'marketing', name: 'تسويق وإعلان' },
    { id: 'material', name: 'مشتريات مواد' },
    { id: 'supplier_payment', name: 'مشتريات / موردين' },
    { id: 'other', name: 'نثريات ومصروفات أخرى' }
];

export const ExpenseModule: React.FC<{ initialView?: 'list' | 'editor' | 'report'; onSwitchVoucher?: (kind: 'receipt' | 'payment') => void }> = ({ initialView = 'list', onSwitchVoucher }) => {
    const confirmAction = useConfirm();
    const { currentUser } = useAuth();
    const {
        suppliers,
        supplierPayments,
        syncStatus: purchaseSync
    } = usePurchase();
    const {
        expenses: rawExpenses,
        projects,
        saveProjectRecord, deleteProjectRecord,
        syncStatus: projectSync
    } = useProject();
    const { hrEmployeePayments, syncStatus: hrSync } = useHR();
    const { bankAccounts: ledgerAccounts, accountingPeriods } = useManager();
    const { config: companyConfig } = useData();

    const [viewMode, setViewMode] = useState<'list' | 'editor' | 'report'>(initialView);
    const [expenses, setExpenses] = useState<Expense[]>([]);
    const [categories, setCategories] = useState<ExpenseCategory[]>(DEFAULT_CATEGORIES);
    const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
    const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    // Search & Filter State
    const [searchTerm, setSearchTerm] = useState('');
    const debouncedSearch = useDebouncedValue(searchTerm);
    const { page: listPage, setPage: setListPage } = useListPage([debouncedSearch]);
    const [startDate, setStartDate] = useState(riyadhDateString().slice(0, 8) + '01');
    const [endDate, setEndDate] = useState(riyadhDateString());
    const [categoryFilter, setCategoryFilter] = useState('all');
    const [methodFilter, setMethodFilter] = useState('all');

    // Modal State
    const [viewAttachments, setViewAttachments] = useState<{ title: string, files: Attachment[] } | null>(null);

    const [currentExpense, setCurrentExpense] = useState<Expense>({
        id: '',
        number: '',
        date: riyadhDateString(),
        categoryId: '',
        categoryName: '',
        paidTo: '',
        description: '',
        amount: 0,
        paymentMethod: 'cash',
        bankName: '',
        attachments: []
    });

    const isGenerated = /^(SP|HR|SUB)-/.test(currentExpense.id);
    const isDirty = !isGenerated && (savedSnapshot === null || JSON.stringify(currentExpense) !== savedSnapshot);

    // Load Data
    useEffect(() => {
        // Generate derived expenses from supplier payments
        const convertedPayments: Expense[] = supplierPayments.map(p => {
            const supplier = suppliers.find(s => s.id === p.supplierId);
            return {
                id: `SP-${p.id}`,
                number: `SPV-${p.id.slice(-6)}`,
                date: p.date,
                categoryId: 'supplier_payment',
                categoryName: 'مشتريات / موردين',
                paidTo: supplier ? supplier.name : 'مورد غير معروف',
                description: `دفعة مورد - ${p.notes || ''}`,
                amount: p.amount,
                paymentMethod: p.method,
                attachments: [],
            };
        });

        // Generate derived expenses from employee payments
        const convertedHR: Expense[] = hrEmployeePayments
          // Payroll vouchers are stored by the HR module and are projected here
          // as read-only expenses. Normalize legacy/cloud JSON values so a
          // string amount or a missing date cannot hide the voucher or break
          // filtering/report totals.
          .filter(p => p && p.id)
          .map(p => ({
            id: `HR-${p.id}`,
            number: `HRV-${p.id.slice(-6)}`,
            date: p.date || '', // undated stays undated — never silently today
            categoryId: 'salary',
            categoryName: 'رواتب وأجور',
            paidTo: p.employeeName,
            description: p.description,
            amount: Number(p.amount) || 0,
            paymentMethod: p.paymentMethod,
            referenceNumber: p.referenceNumber,
            attachments: []
          }));

        setExpenses([...rawExpenses, ...convertedPayments, ...convertedHR]);

        // DataContext config only: resolved logo/stamp. Merging the
        // legacy cache over it reintroduced expired signed URLs.
        if (companyConfig) setConfig({ ...INITIAL_CONFIG, ...companyConfig });
    }, [rawExpenses, supplierPayments, suppliers, hrEmployeePayments, companyConfig]);

    // Actions
    const handleCreateNew = async () => {
        const draftId = Date.now().toString();
        const reserved = await cloudService.reserveDocumentNumber(
            'expense_voucher', Number(riyadhDateString().slice(0, 4)), draftId).catch(() => null);
        setCurrentExpense({
            id: draftId,
            number: reserved || nextDocumentNumber(rawExpenses, 'PV', riyadhDateString().slice(0, 4)),
            date: riyadhDateString(),
            categoryId: '',
            categoryName: '',
            paidTo: '',
            description: '',
            amount: 0,
            paymentMethod: 'cash',
            bankName: '',
            attachments: []
        });
        setSavedSnapshot(null);
        setViewMode('editor');
    };

    useEffect(() => {
        if (sessionStorage.getItem('jeelco-voucher-create') === 'payment') {
            sessionStorage.removeItem('jeelco-voucher-create');
            handleCreateNew();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleEdit = (expense: Expense) => {
        if (expense.id.startsWith('SP-') || expense.id.startsWith('HR-') || expense.id.startsWith('SUB-')) {
            alert('هذا السند تم إنشاؤه تلقائياً من نظام المشتريات أو الموارد البشرية. لا يمكن تعديله من هنا.');
            return;
        }
        setCurrentExpense(expense);
        setSavedSnapshot(JSON.stringify(expense));
        setViewMode('editor');
    };

    const handleDelete = async (id: string) => {
        if (id.startsWith('SP-') || id.startsWith('HR-') || id.startsWith('SUB-')) {
            alert('لا يمكن حذف هذا السند المولد تلقائياً.');
            return;
        }
        if (await confirmAction({ title: 'حذف سند الصرف', message: 'سيُحذف سند الصرف هذا نهائيًا.', confirmLabel: 'حذف السند', danger: true })) {
            const deleted = await deleteProjectRecord('jilco_expenses_archive', id);
            if (!deleted) alert('تعذر حذف سند الصرف في السحابة؛ لم يُحذف. تحقق من الاتصال ثم أعد المحاولة.');
        }
    };

    const handleSave = async () => {
        if (currentExpense.id.startsWith('SUB-')) return alert('سند مقاول الباطن المصروف محفوظ للقراءة فقط.');
        if (!(currentExpense.amount > 0) || !currentExpense.paidTo) return alert('الرجاء إدخال مبلغ موجب واسم المستفيد');
        const periodError = validateDocumentDate(accountingPeriods, currentExpense.date);
        if (periodError) return alert(periodError);
        if (isDerivedExpenseCategory(currentExpense.categoryId)
            && !(await confirmAction({ title: 'حفظ سند بتصنيف مشتق آليًا', message: 'هذا التصنيف مشتق آليًا من الرواتب/الموردين/المواد؛ الإدخال اليدوي قد يكرر التكلفة في التقارير.', confirmLabel: 'حفظ السند يدويًا', danger: true }))) return;

        // Auto-set category name
        const cat = categories.find(c => c.id === currentExpense.categoryId);
        const proj = projects.find(p => p.id === currentExpense.projectId);
        const vat = expenseVatSplit(currentExpense.amount, {
            hasTaxInvoice: Boolean((currentExpense as any).hasTaxInvoice),
        });

        const expenseToSave: Expense = {
            ...currentExpense,
            categoryName: cat ? cat.name : 'أخرى',
            projectName: proj ? proj.name : undefined,
            baseAmount: vat.baseAmount,
            taxAmount: vat.taxAmount,
            recoverableTaxAmount: vat.recoverableTax,
            status: (currentExpense as any).status || 'paid',
            chequeStatus: currentExpense.paymentMethod === 'check'
                ? ((currentExpense as any).chequeStatus || 'issued') : undefined,
            createdBy: (currentExpense as any).createdBy || currentUser?.id || '',
        };

        setSaving(true);
        const saved = await saveProjectRecord('jilco_expenses_archive', expenseToSave.id, expenseToSave);
        setSaving(false);
        if (!saved) return alert('تعذر حفظ سند الصرف في السحابة. لم تُعتمد العملية؛ تحقق من الاتصال ثم أعد المحاولة.');
        setCurrentExpense(expenseToSave);
        setSavedSnapshot(JSON.stringify(expenseToSave));
    };

    // Attachments Handling
    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const reader = new FileReader();
            reader.onload = (ev) => {
                if (ev.target?.result) {
                    const newAttachment: Attachment = {
                        id: Date.now().toString(),
                        name: file.name,
                        url: ev.target.result as string,
                        type: file.type.includes('image') ? 'image' : 'pdf',
                        date: riyadhDateString()
                    };
                    setCurrentExpense(prev => ({
                        ...prev,
                        attachments: [...prev.attachments, newAttachment]
                    }));
                }
            };
            reader.readAsDataURL(file);
        }
    };

    const removeAttachment = (id: string) => {
        setCurrentExpense(prev => ({
            ...prev,
            attachments: prev.attachments.filter(a => a.id !== id)
        }));
    };

    // --- Renderers ---

    const renderAttachmentModal = () => {
        if (!viewAttachments) return null;
        return (
            <div className="fixed inset-0 bg-black/80 z-[100] flex items-center justify-center p-4">
                <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
                    <div className="p-4 border-b flex justify-between items-center bg-gray-50">
                        <h3 className="font-bold text-gray-800 flex items-center gap-2"><Paperclip size={18} /> مرفقات: {viewAttachments.title}</h3>
                        <button title="إغلاق" onClick={() => setViewAttachments(null)} className="p-1 hover:bg-gray-200 rounded-full"><X size={20} /></button>
                    </div>
                    <div className="flex-1 overflow-y-auto p-4 bg-gray-100">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {viewAttachments.files.map(att => (
                                <div key={att.id} className="bg-white p-2 rounded-lg shadow-sm border border-gray-200">
                                    <div className="flex justify-between items-center mb-2 px-1">
                                        <span className="text-xs font-bold text-gray-500 truncate max-w-[200px]">{att.name}</span>
                                        <a href={att.url} download={att.name} title="تحميل" aria-label="تحميل المرفق" className="text-blue-500 hover:text-blue-700"><Download size={16} /></a>
                                    </div>
                                    <div className="h-64 bg-gray-50 rounded flex items-center justify-center overflow-hidden border border-gray-100">
                                        {att.type === 'image' ? (
                                            <img src={att.url} alt={att.name} className="w-full h-full object-contain" />
                                        ) : (
                                            <iframe src={att.url} className="w-full h-full" title={att.name}></iframe>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    // --- Filtered Data for Report ---
    const matchesNonDateFilters = (e: Expense) => {
        const matchesSearch = (e.number || '').includes(debouncedSearch) ||
            (e.paidTo || '').includes(debouncedSearch) ||
            (e.description || '').includes(debouncedSearch);
        const matchesCategory = categoryFilter === 'all' || e.categoryId === categoryFilter;
        const matchesMethod = methodFilter === 'all' || e.paymentMethod === methodFilter;
        return matchesSearch && matchesCategory && matchesMethod;
    };
    const filteredExpenses = useMemo(() => expenses.filter(e =>
        matchesNonDateFilters(e) && (e.date || '') >= startDate && (e.date || '') <= endDate
    ), [expenses, debouncedSearch, startDate, endDate, categoryFilter, methodFilter]);

    const stats = useMemo(() => {
        const total = filteredExpenses.reduce((sum, e) => sum + e.amount, 0);
        const byCategory: Record<string, number> = {};
        filteredExpenses.forEach(e => {
            byCategory[e.categoryName || 'غير مصنف'] = (byCategory[e.categoryName || 'غير مصنف'] || 0) + e.amount;
        });
        return { total, byCategory };
    }, [filteredExpenses]);

    const renderReportView = () => {
        const money = (value: number) => `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
        const categoryLabel = categoryFilter === 'all' ? 'كل التصنيفات' : categories.find(c => c.id === categoryFilter)?.name || categoryFilter;
        const methodLabel = methodFilter === 'all' ? 'الكل' : paymentMethodLabels[methodFilter] || methodFilter;
        return (
        <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface p-3 text-[13px] text-brand-ink print:overflow-visible print:bg-white print:p-0">
            <div className="no-print mx-auto mb-3 flex max-w-[900px] flex-wrap gap-2">
                <button onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة التقرير</button>
                <button onClick={() => setViewMode('list')} className={voucherBtnClass}><ArrowLeft size={15} /> رجوع</button>
            </div>
            <div className="print-document jf-print-doc mx-auto w-full max-w-[900px] overflow-hidden rounded-md border border-slate-300 bg-white print:max-w-none print:border-0 print:[&_td]:py-1 print:[&_th]:py-1 print:[&_dt]:py-1 print:[&_dd]:py-1">
                <header className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
                    <div className="flex min-w-0 items-center gap-3">
                        {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1 print:h-8" />}
                        <div className="min-w-0"><b className="break-words text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
                        <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div></div>
                    </div>
                    <div className="shrink-0 text-left text-[11px] font-bold text-brand-navy-soft">تاريخ الطباعة<br /><b dir="ltr" className="text-[13px] tabular-nums text-white">{new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Riyadh' })}</b></div>
                </header>
                <div className="p-3.5 print:p-0 print:pt-3">
                    <h2 className="m-0 text-center text-[22px] font-black text-brand-navy print:text-[19px]">كشف مصاريف</h2>
                    <div className="mb-3.5 flex flex-wrap justify-center gap-x-6 gap-y-1 font-extrabold text-slate-600">
                        <span>الفترة: <b dir="ltr" className="tabular-nums text-brand-navy">{startDate} — {endDate}</b></span>
                        <span>التصنيف: <b className="text-brand-navy">{categoryLabel}</b></span>
                        <span>طريقة الدفع: <b className="text-brand-navy">{methodLabel}</b></span>
                        {searchTerm && <span>بحث: <b className="break-words text-brand-navy">{searchTerm}</b></span>}
                        <span>عدد السندات: <b dir="ltr" className="tabular-nums text-brand-navy">{filteredExpenses.length}</b></span>
                    </div>
                    <p className="mb-3 text-center text-xs font-bold text-slate-500">يشمل سندات الصرف التشغيلية ودفعات الموردين والرواتب المولّدة تلقائيًا الظاهرة في قائمة السندات.</p>
                    <div className="overflow-x-auto print:overflow-visible">
                    <table className="w-full min-w-[760px] border-collapse print:min-w-0 print:table-fixed print:[&_th]:whitespace-normal print:[&_td]:whitespace-normal print:[&_td]:break-words">
                        <colgroup><col style={{ width: '4%' }} /><col style={{ width: '11%' }} /><col style={{ width: '13%' }} /><col style={{ width: '30%' }} /><col style={{ width: '15%' }} /><col style={{ width: '14%' }} /><col style={{ width: '13%' }} /></colgroup>
                        <thead><tr>
                            <th className={voucherThClass}>#</th><th className={voucherThClass}>التاريخ</th>
                            <th className={voucherThClass}>رقم السند</th><th className={voucherThClass}>المستفيد / البيان</th>
                            <th className={voucherThClass}>المشروع</th><th className={voucherThClass}>التصنيف</th>
                            <th className={voucherThClass}>المبلغ</th>
                        </tr></thead>
                        <tbody>
                            {filteredExpenses.map((exp, idx) => (
                                <tr key={exp.id}>
                                    <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{idx + 1}</td>
                                    <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{exp.date || 'بلا تاريخ'}</td>
                                    <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{exp.number}</td>
                                    <td className={voucherTdClass}><b>{exp.paidTo}</b>{exp.description ? <span className="block text-xs font-bold text-slate-500">{exp.description}</span> : null}</td>
                                    <td className={voucherTdClass}>{exp.projectName || '—'}</td>
                                    <td className={voucherTdClass}>{exp.categoryName || 'غير مصنف'}</td>
                                    <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums text-red-700`}>{money(exp.amount)}</td>
                                </tr>
                            ))}
                            {filteredExpenses.length === 0 && <tr><td colSpan={7} className="border-b border-slate-200 px-2 py-8 text-center font-bold text-slate-400">لا توجد مصاريف في الفترة المحددة</td></tr>}
                            <tr className="bg-slate-100 font-black">
                                <td colSpan={6} className={voucherTdClass}>إجمالي المصاريف في الفترة</td>
                                <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(stats.total)}</td>
                            </tr>
                        </tbody>
                    </table>
                    </div>
                    {Object.keys(stats.byCategory).length > 0 && (
                        <div className="jf-keep mt-4">
                            <h3 className={voucherSectionTitleClass}>ملخص حسب التصنيف</h3>
                            <div className="grid gap-2 sm:grid-cols-3 print:grid-cols-3">
                                {(Object.entries(stats.byCategory) as Array<[string, number]>).sort((a, b) => b[1] - a[1]).map(([name, value]) => (
                                    <div key={name} className="rounded border border-slate-300 bg-slate-50 px-3 py-2 text-center">
                                        <small className="block break-words text-[11px] font-extrabold text-slate-500">{name}</small>
                                        <b dir="ltr" className="tabular-nums">{money(value)}</b>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    <div className="jf-keep">
                        {config.stamp && <img src={config.stamp} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-[64px] print:w-[64px]" />}
                        <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 print:mt-6">
                            {['المحاسب', 'الختم', 'المدير المالي'].map(x => <div key={x} className="border-t border-slate-400 pt-1.5">{x}</div>)}
                        </div>
                        {(config.contactPhone || config.contactEmail || config.website || config.footerText) && (
                            <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500 print:mt-4">
                                <span className="break-words">{config.footerText}</span>
                                <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
                            </footer>
                        )}
                    </div>
                </div>
            </div>
        </div>
        );
    };

    // --- LIST VIEW ---
    if (viewMode === 'list') {
        const monthPrefix = riyadhDateString().slice(0, 7);
        const monthTotal = expenses.filter(e => (e.date || '').startsWith(monthPrefix)).reduce((sum, e) => sum + e.amount, 0);
        // Outside-period count respects the search/category/method filters
        // and separates manual vouchers from generated ones; undated
        // generated payments are named, not dated today.
        const outsideMatches = expenses.filter(e => matchesNonDateFilters(e) && e.date && (e.date < startDate || e.date > endDate));
        const outsideManual = outsideMatches.filter(e => !/^(SP|HR|SUB)-/.test(e.id)).length;
        const outsideGenerated = outsideMatches.length - outsideManual;
        const undatedCount = expenses.filter(e => matchesNonDateFilters(e) && !e.date).length;
        const outsidePeriod = outsideMatches.length;
        const money = (value: number) => `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
        return (
            <VoucherPage title="السندات" searchTerm={searchTerm} onSearch={setSearchTerm} userName={currentUser?.name || currentUser?.username} activeKind="payment" onSwitchKind={onSwitchVoucher}>
                <div className="flex flex-wrap items-center gap-2">
                    <VoucherTabs activeKind="payment" onSwitchKind={onSwitchVoucher} />
                    <span className="flex-1" />
                    {onSwitchVoucher && <button title="إنشاء سند قبض جديد" onClick={() => { sessionStorage.setItem('jeelco-voucher-create', 'receipt'); onSwitchVoucher('receipt'); }} className={voucherBtnPrimaryClass}><Plus size={16} /> سند قبض جديد</button>}
                    <button title="إنشاء سند صرف جديد" onClick={handleCreateNew} className={voucherBtnNavyClass}><Plus size={16} /> سند صرف جديد</button>
                </div>
                <VoucherStats items={[
                    { label: 'صرف هذا الشهر', value: money(monthTotal), tone: 'red' },
                    { label: 'إجمالي الفترة', value: money(stats.total) },
                    { label: 'عدد السندات', value: String(filteredExpenses.length) },
                    { label: 'متوسط السند', value: money(filteredExpenses.length ? stats.total / filteredExpenses.length : 0) },
                ]} />
                <div className={voucherSectionClass}>
                    <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
                        <div className="col-span-2 lg:col-span-1"><label className={voucherLabelClass}>بحث</label><input title="بحث السندات" type="text" placeholder="رقم السند، المستفيد، المرجع…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={voucherInputClass} /></div>
                        <div><label className={voucherLabelClass}>طريقة الدفع</label><select title="تصفية بطريقة الدفع" value={methodFilter} onChange={e => setMethodFilter(e.target.value)} className={voucherInputClass}><option value="all">الكل</option><option value="transfer">تحويل بنكي</option><option value="cash">نقدًا</option><option value="check">شيك</option></select></div>
                        <div><label className={voucherLabelClass}>التصنيف</label><select title="تصفية بالتصنيف" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} className={voucherInputClass}><option value="all">الكل</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
                        <div><label className={voucherLabelClass}>من تاريخ</label><input title="من تاريخ" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className={voucherInputClass} /></div>
                        <div><label className={voucherLabelClass}>إلى تاريخ</label><input title="إلى تاريخ" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className={voucherInputClass} /></div>
                    </div>
                </div>
                {(projectSync === 'syncing' || purchaseSync === 'syncing' || hrSync === 'syncing') && (
                    <p role="status" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-600">
                        جارٍ تحميل السندات من الخادم… الأعداد المعروضة الآن جزئية حتى اكتمال المزامنة.
                    </p>
                )}
                {(projectSync === 'error' || purchaseSync === 'error' || hrSync === 'error') && (
                    <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-800">
                        تعذر تحميل بعض السندات من الخادم؛ الأعداد قد تكون ناقصة. حدّث الصفحة للمحاولة مجددًا.
                    </p>
                )}
                {(outsidePeriod > 0 || undatedCount > 0) && (
                    <p role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
                        المعروض سندات الفترة <b dir="ltr" className="tabular-nums">{startDate} — {endDate}</b> المطابقة للتصفية الحالية فقط؛
                        {outsidePeriod > 0 && <>خارجها {outsidePeriod} سند ({outsideManual} يدوي، {outsideGenerated} مولّد تلقائيًا) وبياناتك محفوظة وليست ضائعة.</>}
                        {undatedCount > 0 && <>ويوجد {undatedCount} دفعة مولّدة <b>بلا تاريخ</b> لا تظهر في أي فترة — صحّح تاريخها من مصدرها (الموارد البشرية).</>}
                        {outsidePeriod > 0 && <button type="button" className={voucherBtnClass} onClick={() => { setStartDate(`${riyadhDateString().slice(0, 4)}-01-01`); setEndDate(`${riyadhDateString().slice(0, 4)}-12-31`); }}>عرض كل السنة</button>}
                    </p>
                )}
                <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[860px] border-collapse text-right">
                            <thead><tr>
                                <th className={voucherThClass}>رقم السند</th><th className={voucherThClass}>النوع</th><th className={voucherThClass}>التاريخ</th><th className={voucherThClass}>الطرف</th><th className={voucherThClass}>البيان</th><th className={voucherThClass}>طريقة الدفع</th><th className={voucherThClass}>المبلغ</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراءات</th>
                            </tr></thead>
                            <tbody>
                                {pageSlice(filteredExpenses, listPage).map(exp => {
                                    const generated = /^(SP|HR|SUB)-/.test(exp.id);
                                    return (
                                    <tr key={exp.id} className="hover:bg-[#f4f8f8]">
                                        <td className={`${voucherTdClass} font-black text-slate-800`} dir="ltr">{exp.number}</td>
                                        <td className={voucherTdClass}><VoucherBadge tone="out">صرف</VoucherBadge></td>
                                        <td className={`${voucherTdClass} tabular-nums text-slate-500`} dir="ltr">{exp.date || 'بلا تاريخ'}</td>
                                        <td className={`${voucherTdClass} font-black`}>{exp.paidTo}</td>
                                        <td className={`${voucherTdClass} max-w-[220px] truncate`} title={exp.description}>{exp.description || '—'}{exp.categoryName ? <span className="mr-1"><VoucherBadge tone="neutral">{exp.categoryName}</VoucherBadge></span> : null}</td>
                                        <td className={voucherTdClass}>{paymentMethodLabels[exp.paymentMethod] || exp.paymentMethod}</td>
                                        <td className={`${voucherTdClass} font-black tabular-nums text-red-700`} dir="ltr">{money(exp.amount)}</td>
                                        <td className={voucherTdClass}><VoucherBadge tone={generated ? 'draft' : 'ok'}>{generated ? 'مولّد تلقائيًا' : 'محفوظ'}</VoucherBadge></td>
                                        <td className={voucherTdClass}>
                                            <div className="flex gap-1">
                                                <button title="طباعة السند" onClick={() => { setCurrentExpense(exp); setSavedSnapshot(JSON.stringify(exp)); setViewMode('editor'); setTimeout(() => { void printDocument(); }, 500); }} className={voucherIconBtnClass}><Printer size={15} /></button>
                                                {!generated && <button title="تعديل السند" onClick={() => handleEdit(exp)} className={voucherIconBtnClass}><Edit size={15} /></button>}
                                                {exp.attachments.length > 0 && <button title="مرفقات السند" onClick={() => setViewAttachments({ title: `سند رقم ${exp.number}`, files: exp.attachments })} className={voucherIconBtnClass}><Paperclip size={15} /></button>}
                                                {!generated && <button title="حذف السند" onClick={() => handleDelete(exp.id)} className={`${voucherIconBtnClass} text-red-700`}><Trash2 size={15} /></button>}
                                            </div>
                                        </td>
                                    </tr>
                                    );
                                })}
                                {filteredExpenses.length === 0 && <tr><td colSpan={9} className="p-10 text-center font-bold text-slate-400">لا توجد سندات صرف تطابق البحث.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                    <ListPager total={filteredExpenses.length} page={listPage} onPage={setListPage} />
                </div>
                {renderAttachmentModal()}
            </VoucherPage>
        );
    }

    if (viewMode === 'report') return renderReportView();

    // --- EDITOR VIEW ---
    return (
        <VoucherPage title="سند صرف جديد" userName={currentUser?.name || currentUser?.username} activeKind="payment" onSwitchKind={onSwitchVoucher}>
            <div className="no-print flex flex-wrap items-center gap-2">
                <button title="رجوع للسندات" onClick={() => setViewMode('list')} className={voucherBtnClass}><ArrowLeft size={15} /> رجوع للسندات</button>
                <span className="flex-1" />
                <button title={isDirty ? 'احفظ السند أولًا' : 'طباعة السند'} onClick={() => { void printDocument(); }} disabled={isDirty || saving} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
                <ShareButton disabled={isDirty || saving} disabledTitle="احفظ السند أولًا" elementId="printable-area" fileName={`سند_صرف_${currentExpense.number}`} documentTitle={`سند صرف رقم ${currentExpense.number}`} recipientName={currentExpense.paidTo || ''} documentType="receipt" documentLabel="سند الصرف" documentNumber={currentExpense.number} className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
                <button title={isGenerated ? 'سند مولّد تلقائيًا' : 'حفظ السند'} onClick={handleSave} disabled={saving || isGenerated} className={voucherBtnNavyClass}><Save size={15} /> {saving ? 'جارٍ الحفظ…' : 'حفظ سند الصرف'}</button>
            </div>
            <div className="no-print"><VoucherSaveNotice dirty={isDirty} saving={saving} readOnly={isGenerated} /></div>
            <fieldset disabled={isGenerated} className="no-print grid gap-3 disabled:opacity-80">

                    <section className={voucherSectionClass}>
                        <h3 className={voucherSectionTitleClass}>بيانات السند</h3>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                            <div><label className={voucherLabelClass}>رقم السند</label><input title="رقم السند" placeholder="رقم السند" type="text" value={currentExpense.number} onChange={e => setCurrentExpense({ ...currentExpense, number: e.target.value })} className={voucherInputClass} dir="ltr" /></div>
                            <div><label className={voucherLabelClass}>التاريخ</label><input title="التاريخ" type="date" value={currentExpense.date} onChange={e => setCurrentExpense({ ...currentExpense, date: e.target.value })} className={voucherInputClass} /></div>
                        </div>
                        <div className="mt-3"><label className={voucherLabelClass}>يصرف إلى السيد / السادة</label><input type="text" placeholder="اسم المستفيد" value={currentExpense.paidTo} onChange={e => setCurrentExpense({ ...currentExpense, paidTo: e.target.value })} className={voucherInputClass} /></div>
                        <div className="mt-3"><label className={voucherLabelClass}>تصنيف المصروف</label><select title="تصنيف المصروف" value={currentExpense.categoryId} onChange={e => setCurrentExpense({ ...currentExpense, categoryId: e.target.value })} className={voucherInputClass}><option value="">-- اختر تصنيفًا --</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
                        <div className="mt-3">
                            <label className={`${voucherLabelClass} flex items-center gap-1`}><Briefcase size={13} className="text-brand-teal" /> ربط بمشروع (اختياري)</label>
                            <select title="المشروع" value={currentExpense.projectId || ''} onChange={e => setCurrentExpense({ ...currentExpense, projectId: e.target.value })} className={voucherInputClass}>
                                <option value="">-- عام (بدون مشروع) --</option>
                                {projects.map(project => <option key={project.id} value={project.id}>{project.name} - {project.clientName}</option>)}
                            </select>
                        </div>
                    </section>

                    <section className={voucherSectionClass}>
                        <h3 className={voucherSectionTitleClass}>المبلغ والدفع</h3>
                        <div><label className={voucherLabelClass}>المبلغ (ر.س)</label><input title="المبلغ" placeholder="0.00" type="number" min="0" step="0.01" value={Number.isFinite(currentExpense.amount) ? currentExpense.amount : ''} onChange={e => setCurrentExpense({ ...currentExpense, amount: parseFloat(e.target.value) })} className={`${voucherInputClass} !min-h-11 bg-brand-teal-soft text-center text-[22px] font-black text-brand-navy print:text-[19px]`} dir="ltr" />
                        <p className="mt-2 rounded border border-dashed border-slate-400 bg-slate-50 px-2.5 py-2 text-[13px] font-extrabold leading-6 text-slate-700">{amountInArabicWords(Number.isFinite(currentExpense.amount) ? currentExpense.amount : 0)}</p></div>
                        <div className="mt-3"><label className={voucherLabelClass}>وذلك مقابل (البيان)</label><textarea placeholder="شرح المصروف" value={currentExpense.description} onChange={e => setCurrentExpense({ ...currentExpense, description: e.target.value })} className={`${voucherInputClass} h-24 resize-y leading-7`} /></div>
                        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                            <div><label className={voucherLabelClass}>طريقة الدفع</label><select title="طريقة الدفع" value={currentExpense.paymentMethod} onChange={e => setCurrentExpense({ ...currentExpense, paymentMethod: e.target.value as Expense['paymentMethod'] })} className={voucherInputClass}><option value="cash">نقدًا</option><option value="transfer">تحويل بنكي</option><option value="check">شيك</option></select></div>
                            {currentExpense.paymentMethod !== 'cash' && <div><label className={voucherLabelClass}>اسم البنك</label><select title="اسم البنك" value={currentExpense.bankName || ''} onChange={e => setCurrentExpense({ ...currentExpense, bankName: e.target.value })} className={voucherInputClass}><option value="">-- اختر البنك --</option>{EXPENSE_BANKS.map(bank => <option key={bank} value={bank}>{bank}</option>)}</select></div>}
                        </div>
                        <div className="mt-3"><label className={voucherLabelClass}>حساب الصرف (دفتر البنك والصندوق)</label><select title="حساب الصرف" value={currentExpense.bankAccountId || ''} onChange={e => { const account = ledgerAccounts.find((a: any) => a.id === e.target.value); setCurrentExpense({ ...currentExpense, bankAccountId: e.target.value || undefined, bankName: account?.bankName || currentExpense.bankName }); }} className={voucherInputClass}><option value="">غير مرتبط بحساب</option>{ledgerAccounts.filter((a: any) => a.status !== 'archived').map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>{ledgerAccounts.length === 0 && <p className="mt-1 text-[11px] font-bold text-amber-700">لا حسابات بعد؛ أضفها من لوحة المدير قسم البنك والصندوق.</p>}</div>
                        {currentExpense.paymentMethod !== 'cash' && <div className="mt-3"><label className={voucherLabelClass}>{currentExpense.paymentMethod === 'check' ? 'رقم الشيك' : 'رقم مرجع التحويل'}</label><input title="رقم المرجع" placeholder="رقم المرجع" type="text" value={currentExpense.referenceNumber || ''} onChange={e => setCurrentExpense({ ...currentExpense, referenceNumber: e.target.value })} className={voucherInputClass} dir="ltr" /></div>}
                        {currentExpense.paymentMethod === 'check' && <div className="mt-3 grid grid-cols-2 gap-3">
                            <div><label className={voucherLabelClass}>حالة الشيك</label><select title="حالة الشيك" value={(currentExpense as any).chequeStatus || 'issued'} onChange={e => setCurrentExpense({ ...currentExpense, chequeStatus: e.target.value } as any)} className={voucherInputClass}><option value="issued">صادر (لم يُصرف)</option><option value="cleared">مصروف من البنك</option><option value="returned">مرتجع</option></select></div>
                            <div><label className={voucherLabelClass}>تاريخ استحقاق الشيك</label><input title="تاريخ استحقاق الشيك" type="date" value={(currentExpense as any).chequeDueDate || ''} onChange={e => setCurrentExpense({ ...currentExpense, chequeDueDate: e.target.value } as any)} className={voucherInputClass} /></div>
                        </div>}
                        <div className="mt-3 grid grid-cols-2 gap-3">
                            <label className="flex items-center gap-2 font-bold"><input type="checkbox" checked={Boolean((currentExpense as any).hasTaxInvoice)} onChange={e => setCurrentExpense({ ...currentExpense, hasTaxInvoice: e.target.checked } as any)} /> فاتورة ضريبية (ضريبة مدخلات قابلة للخصم)</label>
                            <div><label className={voucherLabelClass}>حالة المصروف</label><select title="حالة المصروف" value={(currentExpense as any).status || 'paid'} onChange={e => setCurrentExpense({ ...currentExpense, status: e.target.value } as any)} className={voucherInputClass}><option value="paid">مدفوع</option><option value="accrued">مستحق غير مدفوع</option></select></div>
                        </div>
                    </section>

                    <section className={voucherSectionClass}>
                        <h3 className={voucherSectionTitleClass}>المرفقات</h3>
                        <label className="flex min-h-11 w-full cursor-pointer items-center justify-center rounded-md border-2 border-dashed border-brand-teal/40 bg-brand-teal/5 p-4 transition hover:bg-brand-teal/10">
                            <span className="flex items-center gap-2 text-xs font-black text-brand-teal"><Upload size={20} /> إرفاق فاتورة / مستند</span>
                            <input type="file" className="hidden" accept="image/*,.pdf" onChange={handleFileUpload} />
                        </label>
                        {currentExpense.attachments.length > 0 && (
                            <div className="mt-3 space-y-2">
                                {currentExpense.attachments.map(att => (
                                    <div key={att.id} className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 p-2 text-xs font-bold text-slate-800">
                                        <div className="flex min-w-0 flex-1 items-center gap-2">
                                            {att.type === 'image' ? <ImageIcon size={14} className="shrink-0 text-brand-teal" /> : <FileText size={14} className="shrink-0 text-brand-teal" />}
                                            <span className="truncate">{att.name}</span>
                                        </div>
                                        <button title="إزالة المرفق" onClick={() => removeAttachment(att.id)} className="min-h-11 min-w-11 p-2 text-brand-teal hover:text-red-700"><X size={14} /></button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
            </fieldset>

            <section aria-label="معاينة الطباعة">
                <VoucherPrint
                    config={config}
                    kind="payment"
                    number={currentExpense.number}
                    date={currentExpense.date}
                    party={currentExpense.paidTo}
                    amount={Number.isFinite(currentExpense.amount) ? currentExpense.amount : 0}
                    amountInWords={amountInArabicWords(Number.isFinite(currentExpense.amount) ? currentExpense.amount : 0)}
                    reason={currentExpense.description}
                    paymentMethod={currentExpense.paymentMethod}
                    bankName={currentExpense.bankName}
                    reference={currentExpense.referenceNumber}
                    referenceLabel={currentExpense.paymentMethod === 'check' ? 'رقم الشيك' : 'رقم مرجع التحويل'}
                    details={[
                        { label: 'تصنيف المصروف', value: categories.find(category => category.id === currentExpense.categoryId)?.name || currentExpense.categoryName },
                        { label: 'المشروع', value: projects.find(project => project.id === currentExpense.projectId)?.name || currentExpense.projectName },
                    ]}
                    signatures={['المحاسب', 'الاعتماد (المدير العام)', 'المستلم']}
                    showStamp={!isDirty}
                    draft={isDirty}
                />
            </section>
        </VoucherPage>
    );
};
