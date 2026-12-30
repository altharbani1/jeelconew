
import React, { useState, useEffect, useMemo } from 'react';
import { Wallet, Plus, Search, Edit, Trash2, Printer, Save, ArrowLeft, Upload, FileText, X, ImageIcon, Banknote, Calendar, Download, PieChart, Filter, Eye, Paperclip, Briefcase } from 'lucide-react';
import { Expense, ExpenseCategory, Attachment, CompanyConfig, Project, SupplierPayment, Supplier, EmployeePayment } from '../types';
import { useProject } from '../contexts/ProjectContext.tsx';
import { usePurchase } from '../contexts/PurchaseContext.tsx';
import { useHR } from '../contexts/HRContext.tsx';
import { useData } from '../contexts/DataContext.tsx';
import { amountInArabicWords } from '../lib/invoiceCalculations.mjs';
import { VoucherPrint, VoucherSaveNotice, voucherInputClass, voucherLabelClass, voucherSectionClass } from './VoucherPrint.tsx';
import { ShareButton } from './ShareButton.tsx';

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

export const ExpenseModule: React.FC<{ initialView?: 'list' | 'editor' | 'report' }> = ({ initialView = 'list' }) => {
    const {
        suppliers,
        supplierPayments
    } = usePurchase();
    const {
        expenses: rawExpenses,
        projects,
        saveProjectRecord, deleteProjectRecord
    } = useProject();
    const { hrEmployeePayments } = useHR();
    const { config: companyConfig } = useData();

    const [viewMode, setViewMode] = useState<'list' | 'editor' | 'report'>(initialView);
    const [expenses, setExpenses] = useState<Expense[]>([]);
    const [categories, setCategories] = useState<ExpenseCategory[]>(DEFAULT_CATEGORIES);
    const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
    const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    // Search & Filter State
    const [searchTerm, setSearchTerm] = useState('');
    const [startDate, setStartDate] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0]);
    const [endDate, setEndDate] = useState(new Date().toISOString().split('T')[0]);
    const [categoryFilter, setCategoryFilter] = useState('all');

    // Modal State
    const [viewAttachments, setViewAttachments] = useState<{ title: string, files: Attachment[] } | null>(null);

    const [currentExpense, setCurrentExpense] = useState<Expense>({
        id: '',
        number: '',
        date: new Date().toISOString().split('T')[0],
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
            date: p.date || new Date().toISOString().split('T')[0],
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

        if (companyConfig) setConfig({ ...INITIAL_CONFIG, ...companyConfig });
        const savedConfig = localStorage.getItem('jilco_quote_data');
        if (savedConfig) try {
            const parsed = JSON.parse(savedConfig);
            if (parsed.config) setConfig(prev => ({ ...prev, ...parsed.config }));
        } catch (e) { }
    }, [rawExpenses, supplierPayments, suppliers, hrEmployeePayments, companyConfig]);

    // Actions
    const handleCreateNew = () => {
        setCurrentExpense({
            id: Date.now().toString(),
            number: `PV-${new Date().getFullYear()}-${String(expenses.filter(e => !e.id.startsWith('SP-')).length + 1).padStart(3, '0')}`,
            date: new Date().toISOString().split('T')[0],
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
        if (window.confirm('هل أنت متأكد من حذف سند الصرف؟')) {
            await deleteProjectRecord('jilco_expenses_archive', id);
        }
    };

    const handleSave = async () => {
        if (currentExpense.id.startsWith('SUB-')) return alert('سند مقاول الباطن المصروف محفوظ للقراءة فقط.');
        if (!currentExpense.amount || !currentExpense.paidTo) return alert('الرجاء إدخال المبلغ واسم المستفيد');

        // Auto-set category name
        const cat = categories.find(c => c.id === currentExpense.categoryId);
        const proj = projects.find(p => p.id === currentExpense.projectId);

        const expenseToSave: Expense = {
            ...currentExpense,
            categoryName: cat ? cat.name : 'أخرى',
            projectName: proj ? proj.name : undefined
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
                        date: new Date().toISOString().split('T')[0]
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
    const filteredExpenses = useMemo(() => {
        return expenses.filter(e => {
            const matchesSearch = (e.number || '').includes(searchTerm) ||
                (e.paidTo || '').includes(searchTerm) ||
                (e.description || '').includes(searchTerm);
            const matchesDate = (e.date || '') >= startDate && (e.date || '') <= endDate;
            const matchesCategory = categoryFilter === 'all' || e.categoryId === categoryFilter;
            return matchesSearch && matchesDate && matchesCategory;
        });
    }, [expenses, searchTerm, startDate, endDate, categoryFilter]);

    const stats = useMemo(() => {
        const total = filteredExpenses.reduce((sum, e) => sum + e.amount, 0);
        const byCategory: Record<string, number> = {};
        filteredExpenses.forEach(e => {
            byCategory[e.categoryName || 'غير مصنف'] = (byCategory[e.categoryName || 'غير مصنف'] || 0) + e.amount;
        });
        return { total, byCategory };
    }, [filteredExpenses]);

    const renderReportView = () => (
        <div className="flex-1 bg-gray-200 p-8 overflow-auto flex justify-center items-start print:p-0 print:m-0 print:bg-white print:w-full print:h-full print:absolute print:top-0 print:left-0 print:z-[200]">
            <div className="print-document bg-white shadow-2xl w-[210mm] min-h-[297mm] p-0 relative flex flex-col print:shadow-none print:w-full">
                {/* Header */}
                <div className="px-10 py-6 border-b-2 border-[#1b2b5b] flex justify-between items-center">
                    <div className="w-1/3 text-right">
                        <h1 className="text-xl font-black text-[#1b2b5b]">{config.headerTitle}</h1>
                        <p className="text-xs font-bold text-gray-500">{config.headerSubtitle}</p>
                    </div>
                    <div className="w-1/3 text-center">
                        <h2 className="text-2xl font-black text-red-700 border-2 border-red-700 px-4 py-1 inline-block rounded-lg uppercase">كشف مصاريف</h2>
                    </div>
                    <div className="w-1/3 text-left">
                        <p className="text-xs font-bold text-gray-500">تاريخ الطباعة</p>
                        <p className="font-mono text-sm">{new Date().toLocaleDateString('en-GB')}</p>
                    </div>
                </div>

                {/* Table */}
                <div className="px-10 py-6 flex-1">
                    <table className="w-full text-xs text-right border-collapse">
                        <thead>
                            <tr className="bg-[#1b2b5b] text-white">
                                <th className="p-2 border border-[#1b2b5b] w-10">#</th>
                                <th className="p-2 border border-[#1b2b5b] w-24">التاريخ</th>
                                <th className="p-2 border border-[#1b2b5b]">المستفيد / البيان</th>
                                <th className="p-2 border border-[#1b2b5b] w-32">المشروع</th>
                                <th className="p-2 border border-[#1b2b5b] w-32">التصنيف</th>
                                <th className="p-2 border border-[#1b2b5b] w-24 text-center">المبلغ</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredExpenses.map((exp, idx) => (
                                <tr key={exp.id} className="border-b border-gray-200">
                                    <td className="p-2 border border-gray-200 text-center">{idx + 1}</td>
                                    <td className="p-2 border border-gray-200 font-mono">{exp.date}</td>
                                    <td className="p-2 border border-gray-200">
                                        <p className="font-bold text-gray-800">{exp.paidTo}</p>
                                        <p className="text-[10px] text-gray-500 font-bold">{exp.description}</p>
                                    </td>
                                    <td className="p-2 border border-gray-200">{exp.projectName || '-'}</td>
                                    <td className="p-2 border border-gray-200">{exp.categoryName}</td>
                                    <td className="p-2 border border-gray-200 text-center font-bold font-mono">{exp.amount.toLocaleString()}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            <div className="fixed bottom-8 left-1/2 -translate-x-1/2 flex gap-4 print:hidden">
                <button onClick={() => window.print()} className="bg-[#1b2b5b] text-white px-6 py-3 rounded-full font-bold shadow-lg hover:bg-black flex items-center gap-2">
                    <Printer size={18} /> طباعة التقرير
                </button>
                <button onClick={() => setViewMode('list')} className="bg-white text-gray-700 px-6 py-3 rounded-full font-bold shadow-lg hover:bg-gray-50 flex items-center gap-2">
                    <ArrowLeft size={18} /> رجوع
                </button>
            </div>
        </div>
    );

    // --- LIST VIEW ---
    if (viewMode === 'list') {
        return (
            <div className="flex-1 bg-slate-100 p-4 sm:p-8 overflow-auto h-full animate-fade-in relative">
                <div className="max-w-6xl mx-auto">
                    <div className="flex justify-between items-end mb-8">
                        <div>
                            <h1 className="text-2xl font-bold text-[#1b2b5b] flex items-center gap-2">
                                <Wallet className="text-[#087474]" /> المصروفات وسندات الصرف
                            </h1>
                            <p className="text-gray-500 text-sm mt-1">إدارة نفقات المؤسسة وأرشيف الفواتير</p>
                        </div>
                        <button onClick={handleCreateNew} className="bg-[#1b2b5b] text-white px-6 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-[#142146] shadow-md">
                            <Plus size={20} /> سند صرف جديد
                        </button>
                    </div>

                    {/* Filter Bar */}
                    <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm mb-6 flex flex-wrap items-end gap-4">
                        <div className="flex-1 min-w-[200px]">
                            <label className="text-xs font-bold text-gray-500 mb-1 block">بحث عام</label>
                            <div className="relative">
                                <Search className="absolute right-3 top-2.5 text-gray-400" size={16} />
                                <input
                                    type="text" placeholder="رقم السند، المستفيد..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
                                    className="w-full pr-9 pl-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-[#087474]/30 outline-none text-black bg-white font-bold"
                                />
                            </div>
                        </div>
                        <div>
                            <label className="text-xs font-bold text-gray-500 mb-1 block">من تاريخ</label>
                            <input title="من تاريخ" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="p-2 border border-gray-400 rounded-lg text-sm outline-none w-36 text-black bg-white font-bold" />
                        </div>
                        <div>
                            <label className="text-xs font-bold text-gray-500 mb-1 block">إلى تاريخ</label>
                            <input title="إلى تاريخ" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="p-2 border border-gray-400 rounded-lg text-sm outline-none w-36 text-black bg-white font-bold" />
                        </div>
                        <div className="w-48">
                            <label className="text-xs font-bold text-gray-500 mb-1 block">التصنيف</label>
                            <select title="تصفية بالتصنيف" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} className="w-full p-2 border border-gray-400 rounded-lg text-sm outline-none bg-white text-black font-bold">
                                <option value="all">الكل</option>
                                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                        </div>
                    </div>

                    {/* Stats Bar */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex justify-between items-center">
                            <div>
                                <p className="text-xs text-gray-500 font-bold">إجمالي الفترة</p>
                                <p className="text-xl font-black text-[#1b2b5b]">{stats.total.toLocaleString()}</p>
                            </div>
                            <div className="p-2 bg-gray-100 rounded-lg"><Banknote size={20} className="text-gray-600" /></div>
                        </div>
                        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex justify-between items-center">
                            <div>
                                <p className="text-xs text-gray-500 font-bold">عدد السندات</p>
                                <p className="text-xl font-black text-[#1b2b5b]">{filteredExpenses.length}</p>
                            </div>
                            <div className="p-2 bg-gray-100 rounded-lg"><FileText size={20} className="text-gray-600" /></div>
                        </div>
                    </div>

                    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden mb-6">
                        <table className="w-full text-sm text-right">
                            <thead className="bg-gray-50 text-gray-500 font-medium">
                                <tr>
                                    <th className="p-4">رقم السند</th>
                                    <th className="p-4">التاريخ</th>
                                    <th className="p-4">المستفيد (يصرف لـ)</th>
                                    <th className="p-4">التصنيف</th>
                                    <th className="p-4">المبلغ</th>
                                    <th className="p-4 text-center">مرفقات</th>
                                    <th className="p-4 text-center">إجراءات</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {filteredExpenses.map(exp => (
                                    <tr key={exp.id} className={`hover:bg-gray-50 ${exp.id.startsWith('SP-') ? 'bg-blue-50/30' : exp.id.startsWith('HR-') ? 'bg-green-50/30' : ''}`}>
                                        <td className="p-4 font-mono font-bold text-gray-800">{exp.number}</td>
                                        <td className="p-4 font-mono text-gray-500 text-xs font-bold">{exp.date}</td>
                                        <td className="p-4 font-bold text-[#1b2b5b]">
                                            {exp.paidTo}
                                            <p className="text-[10px] text-gray-400 font-bold truncate max-w-[150px]">{exp.description}</p>
                                            {exp.projectName && <p className="text-[10px] text-blue-500 mt-1 flex items-center gap-1 font-bold"><Briefcase size={10} /> {exp.projectName}</p>}
                                        </td>
                                        <td className="p-4"><span className="bg-gray-100 text-gray-700 px-2 py-1 rounded text-xs font-bold">{exp.categoryName}</span></td>
                                        <td className="p-4 font-bold text-[#087474] font-mono">{exp.amount.toLocaleString()}</td>
                                        <td className="p-4 text-center">
                                            {exp.attachments.length > 0 ? (
                                                <button
                                                    onClick={() => setViewAttachments({ title: `سند رقم ${exp.number}`, files: exp.attachments })}
                                                    className="flex items-center justify-center gap-1 text-blue-600 text-xs font-bold hover:bg-blue-50 px-2 py-1 rounded mx-auto transition-colors"
                                                >
                                                    <Paperclip size={14} /> {exp.attachments.length}
                                                </button>
                                            ) : <span className="text-gray-300 text-xs">-</span>}
                                        </td>
                                        <td className="p-4 flex justify-center gap-2">
                                            {(!exp.id.startsWith('SP-') && !exp.id.startsWith('HR-') && !exp.id.startsWith('SUB-')) && (
                                              <>
                                                <button title="تعديل" onClick={() => handleEdit(exp)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-full"><Edit size={16} /></button>
                                                <button title="حذف" onClick={() => handleDelete(exp.id)} className="p-2 text-[#087474] hover:bg-red-50 rounded-full"><Trash2 size={16} /></button>
                                              </>
                                            )}
                                            <button title="طباعة" onClick={() => { setCurrentExpense(exp); setSavedSnapshot(JSON.stringify(exp)); setViewMode('editor'); setTimeout(() => window.print(), 500); }} className="p-2 text-gray-600 hover:bg-gray-50 rounded-full"><Printer size={16} /></button>
                                        </td>
                                    </tr>
                                ))}
                                {filteredExpenses.length === 0 && <tr><td colSpan={7} className="p-12 text-center text-gray-400">لا توجد مصروفات تطابق البحث.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                </div>
                {renderAttachmentModal()}
            </div>
        );
    }

    if (viewMode === 'report') return renderReportView();

    // --- EDITOR VIEW ---
    return (
        <div className="flex h-full w-full flex-col overflow-hidden bg-slate-100 animate-fade-in print:block print:h-auto print:overflow-visible lg:flex-row">
            <div className="sidebar-container no-print z-10 w-full shrink-0 overflow-y-auto border-l border-slate-200 bg-slate-50 p-4 shadow-lg lg:h-full lg:w-[390px] lg:p-5">
                <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-4">
                    <div className="flex items-center gap-3 text-[#1b2b5b]">
                        <div className="rounded-lg bg-[#087474]/10 p-2 text-[#087474]"><Wallet size={24} /></div>
                        <div><h2 className="text-xl font-black">سند صرف</h2><p className="text-xs font-bold text-slate-500" dir="ltr">{currentExpense.number}</p></div>
                    </div>
                    <button title="رجوع" onClick={() => setViewMode('list')} className="min-h-11 min-w-11 rounded-full p-2 text-slate-600 hover:bg-slate-200"><ArrowLeft size={20} /></button>
                </div>

                <div className="sticky top-0 z-20 -mx-1 mb-4 space-y-2 bg-slate-50/95 px-1 py-2 backdrop-blur">
                    <div className="grid grid-cols-3 gap-2">
                        <button onClick={handleSave} disabled={saving || isGenerated} title={isGenerated ? 'سند مولّد تلقائيًا' : 'حفظ السند'} className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-[#087474] px-2 py-2 text-sm font-black text-white hover:bg-[#065f5f] disabled:cursor-not-allowed disabled:bg-slate-300"><Save size={16} /> {saving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
                        <button onClick={() => window.print()} disabled={isDirty || saving} title={isDirty ? 'احفظ السند أولًا' : 'طباعة السند'} className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-[#1b2b5b] px-2 py-2 text-sm font-black text-white hover:bg-[#142146] disabled:cursor-not-allowed disabled:bg-slate-300"><Printer size={16} /> طباعة</button>
                        <ShareButton disabled={isDirty || saving} disabledTitle="احفظ السند أولًا" elementId="printable-area" fileName={`سند_صرف_${currentExpense.number}`} documentTitle={`سند صرف رقم ${currentExpense.number}`} recipientName={currentExpense.paidTo || ''} documentType="receipt" className="[&>button]:min-h-11 [&>button]:w-full [&>button]:justify-center [&>button]:rounded-md" />
                    </div>
                    <VoucherSaveNotice dirty={isDirty} saving={saving} readOnly={isGenerated} />
                </div>

                <fieldset disabled={isGenerated} className="space-y-4 disabled:opacity-80">
                    <section className={voucherSectionClass}>
                        <h3 className="mb-3 text-sm font-black text-[#1b2b5b]">بيانات السند</h3>
                        <div className="grid grid-cols-2 gap-3">
                            <div><label className={voucherLabelClass}>رقم السند</label><input title="رقم السند" placeholder="رقم السند" type="text" value={currentExpense.number} onChange={e => setCurrentExpense({ ...currentExpense, number: e.target.value })} className={voucherInputClass} dir="ltr" /></div>
                            <div><label className={voucherLabelClass}>التاريخ</label><input title="التاريخ" type="date" value={currentExpense.date} onChange={e => setCurrentExpense({ ...currentExpense, date: e.target.value })} className={voucherInputClass} /></div>
                        </div>
                        <div className="mt-3"><label className={voucherLabelClass}>يصرف إلى السيد / السادة</label><input type="text" placeholder="اسم المستفيد" value={currentExpense.paidTo} onChange={e => setCurrentExpense({ ...currentExpense, paidTo: e.target.value })} className={voucherInputClass} /></div>
                        <div className="mt-3"><label className={voucherLabelClass}>تصنيف المصروف</label><select title="تصنيف المصروف" value={currentExpense.categoryId} onChange={e => setCurrentExpense({ ...currentExpense, categoryId: e.target.value })} className={voucherInputClass}><option value="">-- اختر تصنيفًا --</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
                        <div className="mt-3">
                            <label className={`${voucherLabelClass} flex items-center gap-1`}><Briefcase size={13} className="text-[#087474]" /> ربط بمشروع (اختياري)</label>
                            <select title="المشروع" value={currentExpense.projectId || ''} onChange={e => setCurrentExpense({ ...currentExpense, projectId: e.target.value })} className={voucherInputClass}>
                                <option value="">-- عام (بدون مشروع) --</option>
                                {projects.map(project => <option key={project.id} value={project.id}>{project.name} - {project.clientName}</option>)}
                            </select>
                        </div>
                    </section>

                    <section className={voucherSectionClass}>
                        <h3 className="mb-3 text-sm font-black text-[#1b2b5b]">المبلغ والدفع</h3>
                        <div><label className={voucherLabelClass}>المبلغ (ر.س)</label><input title="المبلغ" placeholder="0.00" type="number" min="0" step="0.01" value={Number.isFinite(currentExpense.amount) ? currentExpense.amount : ''} onChange={e => setCurrentExpense({ ...currentExpense, amount: parseFloat(e.target.value) })} className={`${voucherInputClass} text-lg font-black text-[#087474]`} dir="ltr" />
                        <p className="mt-1 text-xs font-bold leading-6 text-slate-500">{amountInArabicWords(Number.isFinite(currentExpense.amount) ? currentExpense.amount : 0)}</p></div>
                        <div className="mt-3"><label className={voucherLabelClass}>وذلك مقابل (البيان)</label><textarea placeholder="شرح المصروف" value={currentExpense.description} onChange={e => setCurrentExpense({ ...currentExpense, description: e.target.value })} className={`${voucherInputClass} h-24 resize-y leading-7`} /></div>
                        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                            <div><label className={voucherLabelClass}>طريقة الدفع</label><select title="طريقة الدفع" value={currentExpense.paymentMethod} onChange={e => setCurrentExpense({ ...currentExpense, paymentMethod: e.target.value as Expense['paymentMethod'] })} className={voucherInputClass}><option value="cash">نقدًا</option><option value="transfer">تحويل بنكي</option><option value="check">شيك</option></select></div>
                            {currentExpense.paymentMethod !== 'cash' && <div><label className={voucherLabelClass}>اسم البنك</label><select title="اسم البنك" value={currentExpense.bankName || ''} onChange={e => setCurrentExpense({ ...currentExpense, bankName: e.target.value })} className={voucherInputClass}><option value="">-- اختر البنك --</option>{EXPENSE_BANKS.map(bank => <option key={bank} value={bank}>{bank}</option>)}</select></div>}
                        </div>
                        {currentExpense.paymentMethod !== 'cash' && <div className="mt-3"><label className={voucherLabelClass}>{currentExpense.paymentMethod === 'check' ? 'رقم الشيك' : 'رقم مرجع التحويل'}</label><input title="رقم المرجع" placeholder="رقم المرجع" type="text" value={currentExpense.referenceNumber || ''} onChange={e => setCurrentExpense({ ...currentExpense, referenceNumber: e.target.value })} className={voucherInputClass} dir="ltr" /></div>}
                    </section>

                    <section className={voucherSectionClass}>
                        <h3 className="mb-3 text-sm font-black text-[#1b2b5b]">المرفقات</h3>
                        <label className="flex min-h-11 w-full cursor-pointer items-center justify-center rounded-md border-2 border-dashed border-[#087474]/40 bg-[#087474]/5 p-4 transition hover:bg-[#087474]/10">
                            <span className="flex items-center gap-2 text-xs font-black text-[#087474]"><Upload size={20} /> إرفاق فاتورة / مستند</span>
                            <input type="file" className="hidden" accept="image/*,.pdf" onChange={handleFileUpload} />
                        </label>
                        {currentExpense.attachments.length > 0 && (
                            <div className="mt-3 space-y-2">
                                {currentExpense.attachments.map(att => (
                                    <div key={att.id} className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 p-2 text-xs font-bold text-slate-800">
                                        <div className="flex min-w-0 flex-1 items-center gap-2">
                                            {att.type === 'image' ? <ImageIcon size={14} className="shrink-0 text-[#087474]" /> : <FileText size={14} className="shrink-0 text-[#087474]" />}
                                            <span className="truncate">{att.name}</span>
                                        </div>
                                        <button title="إزالة المرفق" onClick={() => removeAttachment(att.id)} className="min-h-11 min-w-11 p-2 text-[#087474] hover:text-red-700"><X size={14} /></button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                </fieldset>
            </div>

            <div className="min-w-0 flex-1 overflow-auto bg-slate-200 p-3 sm:p-8 print:overflow-visible print:bg-white print:p-0">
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
            </div>
        </div>
    );
};
