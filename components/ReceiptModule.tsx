
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { Printer, Banknote, Building, AlertCircle, Search, Plus, Edit, Trash2, ArrowLeft, Save, Send, Download, User, Phone, Mail, MapPin, Globe, Upload, ImageIcon, FileText, X, Paperclip, PieChart, Filter, Users, Wrench } from 'lucide-react';
import { ReceiptData, CompanyConfig, Customer, Attachment } from '../types';
import { ShareButton } from './ShareButton';
import { loggerService } from '../services/loggerService.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useData } from '../contexts/DataContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { useMaintenance } from '../contexts/MaintenanceContext.tsx';
import { useManager } from '../contexts/ManagerContext.tsx';
import { adjustedInvoiceAmounts as adjustedInvoiceAmountsRaw } from '../lib/taxNotes.mjs';
import { amountInArabicWords } from '../lib/invoiceCalculations.mjs';
import { validateReceiptAllocations } from '../lib/governance.mjs';
import { cloudService } from '../services/cloudService.ts';
import { useConfirm } from './AppFeedback.tsx';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { VoucherPrint, VoucherSaveNotice, VoucherPage, VoucherTabs, VoucherStats, VoucherBadge, paymentMethodLabels, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass, voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherIconBtnClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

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

// Business dates follow Asia/Riyadh regardless of the device timezone.
const riyadhToday = () => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
// paidAmount already includes openingPaidAmount in the database.
const adjustedInvoiceAmounts = (invoice: any, notes: any[]) =>
    adjustedInvoiceAmountsRaw({ ...invoice, openingPaidAmount: 0 }, notes);

export const ReceiptModule: React.FC<{ initialView?: 'list' | 'editor' | 'statement'; onSwitchVoucher?: (kind: 'receipt' | 'payment') => void }> = ({ initialView = 'list', onSwitchVoucher }) => {
    const confirmAction = useConfirm();
    const { config: companyConfig } = useData();
    const { currentUser } = useAuth();
    const {
        receipts, customers, invoices, taxNotes, setReceipts,
        saveSalesRecord, deleteSalesRecord
    } = useSales();
    const { contracts, tickets } = useMaintenance();
    const { bankAccounts: ledgerAccounts } = useManager();

    const [viewMode, setViewMode] = useState<'list' | 'editor' | 'statement'>(initialView);
    const [searchTerm, setSearchTerm] = useState('');
    const debouncedSearch = useDebouncedValue(searchTerm);
    const { page: listPage, setPage: setListPage } = useListPage([debouncedSearch]);
    const [startDate, setStartDate] = useState(`${riyadhToday().slice(0, 7)}-01`);
    const [endDate, setEndDate] = useState(riyadhToday());
    const [statementCustomer, setStatementCustomer] = useState<string>('');
    const [methodFilter, setMethodFilter] = useState('all');

    const [currentReceipt, setCurrentReceipt] = useState<ReceiptData>({
        number: `RV-${riyadhToday().slice(0, 4)}-001`,
        date: riyadhToday(),
        receivedFrom: '',
        amount: 0,
        amountInWords: '',
        paymentMethod: 'transfer',
        forReason: '',
        bankName: '',
        checkNumber: '',
        attachments: []
    });

    const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
    const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    // Stable identity of the saved receipt being edited: renaming its number
    // updates the same record instead of creating a second receipt.
    const [originalReceiptId, setOriginalReceiptId] = useState<string | null>(null);
    const linkedInvoice = invoices.find(invoice => invoice.number === currentReceipt.invoiceId);
    // amountInWords is recomputed by an effect on open; a stored receipt
    // whose saved wording differs (or is empty) must not look like an
    // unsaved draft. Compare with the wording normalised on both sides.
    const snapshotOf = (receipt: any) => JSON.stringify({
        ...receipt,
        amountInWords: receipt?.amount > 0 ? amountInArabicWords(receipt.amount) : '',
    });
    const isDirty = savedSnapshot === null || snapshotOf(currentReceipt) !== savedSnapshot;
    useEffect(() => {
        if (companyConfig) setConfig({ ...INITIAL_CONFIG, ...companyConfig });
    }, [companyConfig]);

    // Company config comes only from DataContext (cloud, logo/stamp
    // resolved to fresh signed URLs). The legacy localStorage cache may
    // hold expired signed URLs and must never override it in prints.


    useEffect(() => {
        if (currentReceipt.amount > 0) {
            setCurrentReceipt(prev => ({ ...prev, amountInWords: amountInArabicWords(prev.amount) }));
        } else {
            setCurrentReceipt(prev => ({ ...prev, amountInWords: '' }));
        }
    }, [currentReceipt.amount]);

    const handleCreateNew = async () => {
        const currentYear = Number(riyadhToday().slice(0, 4));
        const reserved = await cloudService.reserveDocumentNumber(
            'receipt', currentYear, `receipt-${Date.now()}`).catch(() => null);
        const nextSequence = receipts.reduce((max, receipt) => {
            const match = new RegExp(`^RV-${currentYear}-(\\d+)$`).exec(receipt.number);
            return match ? Math.max(max, Number(match[1]) || 0) : max;
        }, 0) + 1;
        setCurrentReceipt({
            number: reserved || `RV-${currentYear}-${String(nextSequence).padStart(3, '0')}`,
            date: riyadhToday(),
            receivedFrom: '',
            amount: 0,
            amountInWords: '',
            paymentMethod: 'transfer',
            forReason: '',
            bankName: '',
            checkNumber: '',
            attachments: []
        });
        setSavedSnapshot(null);
        setOriginalReceiptId(null);
        setViewMode('editor');
    };

    const openReceipt = (receipt: any, print = false) => {
        setCurrentReceipt(receipt);
        setOriginalReceiptId(receipt.id || receipt.number);
        setSavedSnapshot(snapshotOf(receipt));
        setViewMode('editor');
        if (print) setTimeout(() => { void printDocument(); }, 500);
    };

    // Ctrl+P must not print an unsaved draft voucher.
    useEffect(() => {
        const blockDraftPrint = (event: KeyboardEvent) => {
            if (viewMode === 'editor' && isDirty
                && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
                event.preventDefault();
                alert('احفظ السند أولًا؛ لا تُطبع المسودة.');
            }
        };
        window.addEventListener('keydown', blockDraftPrint);
        return () => window.removeEventListener('keydown', blockDraftPrint);
    });

    useEffect(() => {
        if (sessionStorage.getItem('jeelco-voucher-create') === 'receipt') {
            sessionStorage.removeItem('jeelco-voucher-create');
            handleCreateNew();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleSaveReceipt = async () => {
        if (savingRef.current) return;
        if (!(linkedInvoice?.customerName ?? currentReceipt.receivedFrom).trim() || !Number.isFinite(currentReceipt.amount) || currentReceipt.amount < 0.01) return alert('الرجاء تعبئة بيانات العميل والمبلغ');
        if (!currentReceipt.number.trim()) return alert('رقم السند مطلوب.');
        const duplicate = receipts.find(r =>
            String(r.number || '').trim().toLowerCase() === currentReceipt.number.trim().toLowerCase()
            && (r.id || r.number) !== originalReceiptId);
        if (duplicate) return alert(`رقم السند ${currentReceipt.number} مستخدم في سند آخر؛ اختر رقمًا مختلفًا.`);

        const previousReceipt = receipts.find(r => (r.id || r.number) === originalReceiptId);
        if (currentReceipt.invoiceId && !linkedInvoice) return alert('الفاتورة المرتبطة غير متاحة. اختر فاتورة أخرى أو أزل الربط.');
        if (linkedInvoice?.status === 'cancelled') return alert('لا يمكن تسجيل قبض على فاتورة ملغاة.');
        // A-14: allocations across invoices; unallocated remainder is
        // a customer advance/credit. Legacy single-invoice receipts
        // get an implicit full allocation.
        const extraAllocations = (currentReceipt.allocations || [])
            .filter((row: any) => row.invoiceNumber && Number(row.amount) > 0
                && row.invoiceNumber !== currentReceipt.invoiceId);
        const primaryAllocation = currentReceipt.invoiceId
            ? Math.max(0, currentReceipt.amount
                - extraAllocations.reduce((s: number, row: any) => s + Number(row.amount), 0))
            : 0;
        const allocations = [
            ...(currentReceipt.invoiceId && primaryAllocation > 0
                ? [{ invoiceNumber: currentReceipt.invoiceId, amount: primaryAllocation }] : []),
            ...extraAllocations,
        ];
        const dues: Record<string, number> = {};
        allocations.forEach((row: any) => {
            const inv = invoices.find(i => i.number === row.invoiceNumber);
            if (inv) dues[row.invoiceNumber] = adjustedInvoiceAmounts(inv, taxNotes || []).amountDue
                + (previousReceipt?.allocations || [])
                    .filter((a: any) => a.invoiceNumber === row.invoiceNumber)
                    .reduce((s: number, a: any) => s + Number(a.amount || 0), 0);
        });
        const allocationError = validateReceiptAllocations(currentReceipt.amount, allocations, dues);
        if (allocationError) return alert(allocationError);
        if (linkedInvoice && !extraAllocations.length) {
            const toHalalas = (amount: number) => Math.round(amount * 100);
            const priorReceiptAmount = previousReceipt?.invoiceId === linkedInvoice.number ? previousReceipt.amount : 0;
            const remaining = Math.max(0, toHalalas(adjustedInvoiceAmounts(linkedInvoice, taxNotes || []).grandTotal)
                - toHalalas(Number(linkedInvoice.paidAmount) || 0) + toHalalas(priorReceiptAmount));
            if (toHalalas(currentReceipt.amount) > remaining) return alert(`مبلغ السداد يتجاوز المتبقي على الفاتورة (${(remaining / 100).toLocaleString()} ريال)`);
        }

        const receiptId = originalReceiptId || currentReceipt.number.trim();
        const receipt = {
            ...(linkedInvoice ? {
                ...currentReceipt,
                customerId: linkedInvoice.customerId,
                receivedFrom: linkedInvoice.customerName,
            } : currentReceipt),
            number: currentReceipt.number.trim(),
            allocations,
            chequeStatus: currentReceipt.paymentMethod === 'check'
                ? (currentReceipt.chequeStatus || 'received') : undefined,
            id: receiptId,
        } as ReceiptData & { id: string };
        savingRef.current = true;
        setSaving(true);
        const receiptSaved = await saveSalesRecord('jilco_receipts_archive', receiptId, receipt);
        savingRef.current = false;
        setSaving(false);
        if (!receiptSaved) {
            // useCloudSync writes optimistically before contacting the cloud. Roll back that
            // local change so a failed cloud save is not presented as a saved receipt.
            const restoredReceipts = previousReceipt
                ? receipts.map(r => (r.id || r.number) === receiptId ? previousReceipt : r)
                : receipts.filter(r => (r.id || r.number) !== receiptId);
            setReceipts(restoredReceipts);
            try {
                localStorage.setItem('jilco_receipts_archive', JSON.stringify(restoredReceipts));
            } catch (error) {
                console.error('Receipt save failed and its local cache could not be rolled back:', error);
            }
            alert('تعذر حفظ سند القبض أو تحديث رصيد الفاتورة في السحابة. لم تُعتمد العملية؛ تحقق من الاتصال ثم أعد المحاولة.');
            return;
        }

        const exists = previousReceipt;
        if (exists) {
            loggerService.addLog(currentUser, 'تعديل سند قبض', `سند رقم: ${currentReceipt.number} - العميل: ${currentReceipt.receivedFrom}`, 'المحاسبة');
        } else {
            loggerService.addLog(currentUser, 'إنشاء سند قبض', `سند رقم: ${currentReceipt.number} - المبلغ: ${currentReceipt.amount}`, 'المحاسبة');
        }
        setCurrentReceipt(receipt);
        setOriginalReceiptId(receiptId);
        setSavedSnapshot(snapshotOf(receipt));
    };

    const handleDelete = async (receipt: any) => {
        const number = receipt.number;
        if (await confirmAction({ title: 'حذف سند القبض', message: `سيُحذف سند القبض ${number} نهائيًا.`, confirmLabel: 'حذف السند', danger: true })) {
            const deleted = await deleteSalesRecord('jilco_receipts_archive', receipt.id || receipt.number);
            if (!deleted) {
                alert('تعذر حذف سند القبض أو تحديث رصيد الفاتورة في السحابة. لم تُعتمد العملية؛ يرجى المحاولة مرة أخرى.');
                return;
            }
            loggerService.addLog(currentUser, 'حذف سند قبض', `رقم السند: ${number}`, 'المحاسبة');
        }
    };

    const handleCustomerSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const customer = customers.find(c => c.id === e.target.value);
        if (customer) {
            setCurrentReceipt(prev => ({ ...prev, customerId: customer.id, receivedFrom: customer.fullName }));
        }
    };

    if (viewMode === 'statement') {
        const filteredReceipts = receipts.filter(r => {
            const inDateRange = r.date >= startDate && r.date <= endDate;
            const matchesCustomer = statementCustomer ? r.receivedFrom.includes(statementCustomer) : true;
            const matchesMethod = methodFilter === 'all' || r.paymentMethod === methodFilter;
            return inDateRange && matchesCustomer && matchesMethod;
        }).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        const totalAmount = filteredReceipts.reduce((sum, r) => sum + r.amount, 0);
        const money = (value: number) => `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;

        return (
            <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface p-3 text-[13px] text-brand-ink print:overflow-visible print:bg-white print:p-0">
                <div className="no-print mx-auto mb-3 grid max-w-[900px] grid-cols-2 items-end gap-2 rounded-md border border-slate-300 bg-white p-3 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                    <div className="col-span-2 lg:col-span-1"><label className={voucherLabelClass}>اسم العميل</label>
                        <input title="بحث باسم العميل" type="text" value={statementCustomer} onChange={e => setStatementCustomer(e.target.value)} className={voucherInputClass} placeholder="بحث..." /></div>
                    <div><label className={voucherLabelClass}>طريقة الدفع</label>
                        <select title="تصفية بطريقة الدفع" value={methodFilter} onChange={e => setMethodFilter(e.target.value)} className={voucherInputClass}><option value="all">الكل</option><option value="transfer">تحويل بنكي</option><option value="cash">نقدًا</option><option value="check">شيك</option></select></div>
                    <div><label className={voucherLabelClass}>من</label><input title="تاريخ البداية" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className={voucherInputClass} /></div>
                    <div><label className={voucherLabelClass}>إلى</label><input title="تاريخ النهاية" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className={voucherInputClass} /></div>
                    <div className="col-span-2 flex gap-2 lg:col-span-1">
                        <button title="طباعة الكشف" onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة</button>
                        <button title="إغلاق الكشف" onClick={() => setViewMode('list')} className={voucherBtnClass}>إغلاق</button>
                    </div>
                </div>
                <div className="print-document jf-print-doc mx-auto w-full max-w-[900px] overflow-hidden rounded-md border border-slate-300 bg-white text-brand-ink print:max-w-none print:border-0 print:[&_td]:py-1 print:[&_th]:py-1 print:[&_dt]:py-1 print:[&_dd]:py-1">
                    <header className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
                        <div className="flex min-w-0 items-center gap-3">
                            {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1 print:h-8" />}
                            <div className="min-w-0"><b className="break-words text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
                            <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div></div>
                        </div>
                        <div className="shrink-0 text-left text-[11px] font-bold text-brand-navy-soft">تاريخ الطباعة<br /><b dir="ltr" className="text-[13px] tabular-nums text-white">{new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Riyadh' })}</b></div>
                    </header>
                    <div className="p-3.5 print:p-0 print:pt-3">
                        <h2 className="m-0 text-center text-[22px] font-black text-brand-navy print:text-[19px]">كشف حساب مقبوضات</h2>
                        <div className="mb-3.5 flex flex-wrap justify-center gap-x-6 gap-y-1 font-extrabold text-slate-600">
                            <span>الفترة: <b dir="ltr" className="tabular-nums text-brand-navy">{startDate} — {endDate}</b></span>
                            <span>العميل: <b className="break-words text-brand-navy">{statementCustomer || 'كل العملاء'}</b></span>
                            <span>طريقة الدفع: <b className="text-brand-navy">{methodFilter === 'all' ? 'الكل' : paymentMethodLabels[methodFilter]}</b></span>
                            <span>عدد السندات: <b dir="ltr" className="tabular-nums text-brand-navy">{filteredReceipts.length}</b></span>
                        </div>
                        <div className="overflow-x-auto print:overflow-visible">
                        <table className="w-full min-w-[720px] border-collapse print:min-w-0 print:table-fixed">
                            <colgroup><col style={{ width: '4%' }} /><col style={{ width: '11%' }} /><col style={{ width: '13%' }} /><col style={{ width: '24%' }} /><col style={{ width: '26%' }} /><col style={{ width: '10%' }} /><col style={{ width: '12%' }} /></colgroup>
                            <thead><tr>
                                <th className={voucherThClass}>#</th><th className={voucherThClass}>التاريخ</th>
                                <th className={voucherThClass}>رقم السند</th><th className={voucherThClass}>المستلم من</th>
                                <th className={voucherThClass}>البيان</th><th className={voucherThClass}>طريقة الدفع</th>
                                <th className={voucherThClass}>المبلغ</th>
                            </tr></thead>
                            <tbody>
                                {filteredReceipts.map((r, idx) => (
                                    <tr key={r.number}>
                                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{idx + 1}</td>
                                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{r.date}</td>
                                        <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{r.number}</td>
                                        <td className={`${voucherTdClass} font-bold`}>{r.receivedFrom}</td>
                                        <td className={voucherTdClass}>{r.forReason || '—'}{r.invoiceId ? ` (الفاتورة ${r.invoiceId})` : ''}</td>
                                        <td className={voucherTdClass}>{paymentMethodLabels[r.paymentMethod] || r.paymentMethod}</td>
                                        <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums text-brand-teal-dark`}>{money(r.amount)}</td>
                                    </tr>
                                ))}
                                {filteredReceipts.length === 0 && <tr><td colSpan={7} className="border-b border-slate-200 px-2 py-8 text-center font-bold text-slate-400">لا توجد مقبوضات في الفترة المحددة</td></tr>}
                                <tr className="bg-slate-100 font-black">
                                    <td colSpan={6} className={voucherTdClass}>إجمالي المقبوضات في الفترة</td>
                                    <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(totalAmount)}</td>
                                </tr>
                            </tbody>
                        </table>
                        </div>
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
    }

    if (viewMode === 'list') {
        const filteredReceipts = receipts.filter(r =>
            (r.number.includes(debouncedSearch) || r.receivedFrom.includes(debouncedSearch) || (r.forReason || '').includes(debouncedSearch) || (r.checkNumber || '').includes(debouncedSearch))
            && (methodFilter === 'all' || r.paymentMethod === methodFilter)
            && r.date >= startDate && r.date <= endDate);
        const monthPrefix = riyadhToday().slice(0, 7);
        const monthTotal = receipts.filter(r => r.date.startsWith(monthPrefix)).reduce((sum, r) => sum + r.amount, 0);
        const periodTotal = filteredReceipts.reduce((sum, r) => sum + r.amount, 0);
        const outsidePeriod = receipts.filter(r => r.date < startDate || r.date > endDate).length;
        const money = (value: number) => `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
        return (
            <VoucherPage title="السندات" searchTerm={searchTerm} onSearch={setSearchTerm} userName={currentUser?.name || currentUser?.username} activeKind="receipt" onSwitchKind={onSwitchVoucher}>
                <div className="flex flex-wrap items-center gap-2">
                    <VoucherTabs activeKind="receipt" onSwitchKind={onSwitchVoucher} />
                    <span className="flex-1" />
                    <button title="إنشاء سند قبض جديد" onClick={handleCreateNew} className={voucherBtnPrimaryClass}><Plus size={16} /> سند قبض جديد</button>
                    {onSwitchVoucher && <button title="إنشاء سند صرف جديد" onClick={() => { sessionStorage.setItem('jeelco-voucher-create', 'payment'); onSwitchVoucher('payment'); }} className={voucherBtnNavyClass}><Plus size={16} /> سند صرف جديد</button>}
                </div>
                <VoucherStats items={[
                    { label: 'قبض هذا الشهر', value: money(monthTotal), tone: 'teal' },
                    { label: 'إجمالي الفترة', value: money(periodTotal) },
                    { label: 'عدد السندات', value: String(filteredReceipts.length) },
                    { label: 'متوسط السند', value: money(filteredReceipts.length ? periodTotal / filteredReceipts.length : 0) },
                ]} />
                <div className={voucherSectionClass}>
                    <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
                        <div className="col-span-2 lg:col-span-1"><label className={voucherLabelClass}>بحث</label><input title="بحث السندات" type="text" placeholder="رقم السند، العميل، المرجع…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={voucherInputClass} /></div>
                        <div><label className={voucherLabelClass}>طريقة الدفع</label><select title="تصفية بطريقة الدفع" value={methodFilter} onChange={e => setMethodFilter(e.target.value)} className={voucherInputClass}><option value="all">الكل</option><option value="transfer">تحويل بنكي</option><option value="cash">نقدًا</option><option value="check">شيك</option></select></div>
                        <div><label className={voucherLabelClass}>من تاريخ</label><input title="من تاريخ" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className={voucherInputClass} /></div>
                        <div><label className={voucherLabelClass}>إلى تاريخ</label><input title="إلى تاريخ" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className={voucherInputClass} /></div>
                    </div>
                </div>
                {outsidePeriod > 0 && (
                    <p role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
                        المعروض سندات الفترة <b dir="ltr" className="tabular-nums">{startDate} — {endDate}</b> فقط؛
                        يوجد {outsidePeriod} سند خارج هذه الفترة (بياناتك محفوظة وليست ضائعة).
                        <button type="button" className={voucherBtnClass} onClick={() => { setStartDate(`${riyadhToday().slice(0, 4)}-01-01`); setEndDate(`${riyadhToday().slice(0, 4)}-12-31`); }}>عرض كل السنة</button>
                    </p>
                )}
                <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[860px] border-collapse text-right">
                            <thead><tr>
                                <th className={voucherThClass}>رقم السند</th><th className={voucherThClass}>النوع</th><th className={voucherThClass}>التاريخ</th><th className={voucherThClass}>الطرف</th><th className={voucherThClass}>البيان</th><th className={voucherThClass}>طريقة الدفع</th><th className={voucherThClass}>المبلغ</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراءات</th>
                            </tr></thead>
                            <tbody>
                                {pageSlice(filteredReceipts, listPage).map(receipt => (
                                    <tr key={receipt.number} className="hover:bg-[#f4f8f8]">
                                        <td className={`${voucherTdClass} font-black text-slate-800`} dir="ltr">{receipt.number}</td>
                                        <td className={voucherTdClass}><VoucherBadge tone="in">قبض</VoucherBadge></td>
                                        <td className={`${voucherTdClass} tabular-nums text-slate-500`} dir="ltr">{receipt.date}</td>
                                        <td className={`${voucherTdClass} font-black`}>{receipt.receivedFrom}</td>
                                        <td className={`${voucherTdClass} max-w-[220px] truncate`}>{receipt.forReason || '—'}</td>
                                        <td className={voucherTdClass}>{paymentMethodLabels[receipt.paymentMethod] || receipt.paymentMethod}</td>
                                        <td className={`${voucherTdClass} font-black tabular-nums text-brand-teal`} dir="ltr">{money(receipt.amount)}</td>
                                        <td className={voucherTdClass}><VoucherBadge tone="ok">محفوظ</VoucherBadge></td>
                                        <td className={voucherTdClass}>
                                            <div className="flex gap-1">
                                                <button title="طباعة السند" aria-label={`طباعة السند ${receipt.number}`} onClick={() => openReceipt(receipt, true)} className={voucherIconBtnClass}><Printer size={15} /></button>
                                                <button title="تعديل السند" aria-label={`تعديل السند ${receipt.number}`} onClick={() => openReceipt(receipt)} className={voucherIconBtnClass}><Edit size={15} /></button>
                                                <button title="مشاركة المستند عبر الواتساب" aria-label={`مشاركة السند ${receipt.number} عبر الواتساب`} onClick={() => { openReceipt(receipt); setTimeout(() => { const shareBtn = document.querySelector('[title="مشاركة المستند"]') as HTMLButtonElement | null; if (shareBtn) shareBtn.click(); }, 300); }} className={voucherIconBtnClass}><Send size={15} /></button>
                                                <button title="حذف السند" aria-label={`حذف السند ${receipt.number}`} onClick={() => handleDelete(receipt)} className={`${voucherIconBtnClass} text-red-700`}><Trash2 size={15} /></button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                {filteredReceipts.length === 0 && <tr><td colSpan={9} className="p-10 text-center font-bold text-slate-400">لا توجد سندات قبض تطابق البحث.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                </div>
            </VoucherPage>
        );
    }

    return (
        <VoucherPage title="سند قبض جديد" userName={currentUser?.name || currentUser?.username} activeKind="receipt" onSwitchKind={onSwitchVoucher}>
            <div className="no-print flex flex-wrap items-center gap-2">
                <button title="رجوع للسندات" onClick={() => setViewMode('list')} className={voucherBtnClass}><ArrowLeft size={15} /> رجوع للسندات</button>
                <span className="flex-1" />
                <button title={isDirty ? 'احفظ السند أولًا' : 'طباعة السند'} onClick={() => { void printDocument(); }} disabled={isDirty || saving} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
                <ShareButton disabled={isDirty || saving} disabledTitle="احفظ السند أولًا" elementId="printable-area" fileName={`سند_قبض_${currentReceipt.number}`} documentTitle={`سند قبض رقم ${currentReceipt.number}`} recipientName={currentReceipt.receivedFrom || ''} documentType="receipt" documentLabel="سند القبض" documentNumber={currentReceipt.number} className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
                <button title="حفظ السند" onClick={handleSaveReceipt} disabled={saving} className={voucherBtnPrimaryClass}><Save size={15} /> {saving ? 'جارٍ الحفظ…' : 'حفظ سند القبض'}</button>
            </div>
            <div className="no-print"><VoucherSaveNotice dirty={isDirty} saving={saving} /></div>
            <div className="no-print grid gap-3">

                    <section className={voucherSectionClass}>
                        <h3 className={voucherSectionTitleClass}>بيانات السند</h3>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                            <div><label className={voucherLabelClass}>رقم السند</label><input title="رقم السند" type="text" value={currentReceipt.number} onChange={(e) => setCurrentReceipt({ ...currentReceipt, number: e.target.value })} className={voucherInputClass} dir="ltr" /></div>
                            <div><label className={voucherLabelClass}>التاريخ</label><input title="التاريخ" type="date" value={currentReceipt.date} onChange={(e) => setCurrentReceipt({ ...currentReceipt, date: e.target.value })} className={voucherInputClass} /></div>
                        </div>
                        <div className="mt-3"><label className={voucherLabelClass}>استلمنا من</label><input title="استلمنا من" type="text" value={linkedInvoice?.customerName ?? currentReceipt.receivedFrom} readOnly={Boolean(linkedInvoice)} onChange={(e) => setCurrentReceipt({ ...currentReceipt, receivedFrom: e.target.value })} className={voucherInputClass} placeholder="اسم العميل" /></div>
                        <div className="mt-3">
                            <label className={voucherLabelClass}>ربط العميل من قاعدة البيانات</label>
                            <select title="ربط العميل" value={linkedInvoice?.customerId || currentReceipt.customerId || ''} disabled={Boolean(linkedInvoice)} onChange={handleCustomerSelect} className={voucherInputClass}>
                                <option value="">-- اختر عميلًا مسجلًا --</option>
                                {customers.map(c => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                            </select>
                        </div>
                        <div className="mt-3"><label className={voucherLabelClass}>ربط بالفاتورة (اختياري)</label><select title="الفاتورة المرتبطة" value={currentReceipt.invoiceId || ''} onChange={e => { const inv = invoices.find(i => i.number === e.target.value); setCurrentReceipt(prev => ({ ...prev, invoiceId: e.target.value || undefined, customerId: inv?.customerId, receivedFrom: inv?.customerName ?? prev.receivedFrom, forReason: e.target.value ? `سداد الفاتورة رقم ${e.target.value}` : prev.forReason })); }} className={voucherInputClass}><option value="">بدون ربط</option>{invoices.filter(i => i.number === currentReceipt.invoiceId || (i.status !== 'cancelled' && adjustedInvoiceAmounts(i, taxNotes || []).amountDue > 0.005)).map(i => <option key={i.number} value={i.number}>{i.number} — {i.customerName} — متبقي {adjustedInvoiceAmounts(i, taxNotes || []).amountDue.toLocaleString()} ر.س</option>)}</select></div>
                    </section>

                    <section className={voucherSectionClass}>
                        <h3 className={voucherSectionTitleClass}>المبلغ والدفع</h3>
                        <div><label className={voucherLabelClass}>المبلغ (ر.س)</label><input title="المبلغ" type="number" min="0" step="0.01" placeholder="0.00" value={Number.isFinite(currentReceipt.amount) ? currentReceipt.amount : ''} onChange={(e) => setCurrentReceipt({ ...currentReceipt, amount: parseFloat(e.target.value) })} className={`${voucherInputClass} !min-h-11 bg-brand-teal-soft text-center text-[22px] font-black text-brand-navy print:text-[19px]`} dir="ltr" />
                        <p className="mt-2 rounded border border-dashed border-slate-400 bg-slate-50 px-2.5 py-2 text-[13px] font-extrabold leading-6 text-slate-700">{currentReceipt.amountInWords}</p></div>
                        <div className="mt-3"><label className={voucherLabelClass}>طريقة الدفع</label><select title="طريقة الدفع" value={currentReceipt.paymentMethod} onChange={(e) => setCurrentReceipt({ ...currentReceipt, paymentMethod: e.target.value as ReceiptData['paymentMethod'] })} className={voucherInputClass}><option value="cash">نقدًا</option><option value="check">شيك</option><option value="transfer">تحويل بنكي</option></select></div>
                        {currentReceipt.paymentMethod !== 'cash' && (
                            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                                <div><label className={voucherLabelClass}>اسم البنك</label><input title="اسم البنك" type="text" value={currentReceipt.bankName || ''} onChange={(e) => setCurrentReceipt({ ...currentReceipt, bankName: e.target.value })} className={voucherInputClass} placeholder="اسم البنك" /></div>
                                <div><label className={voucherLabelClass}>{currentReceipt.paymentMethod === 'check' ? 'رقم الشيك' : 'رقم مرجع التحويل'}</label><input title="رقم المرجع" type="text" value={currentReceipt.checkNumber || ''} onChange={(e) => setCurrentReceipt({ ...currentReceipt, checkNumber: e.target.value })} className={voucherInputClass} dir="ltr" /></div>
                            </div>
                        )}
                        <div className="mt-3"><label className={voucherLabelClass}>حساب الإيداع (دفتر البنك والصندوق)</label><select title="حساب الإيداع" value={currentReceipt.bankAccountId || ''} onChange={(e) => { const account = ledgerAccounts.find((a: any) => a.id === e.target.value); setCurrentReceipt({ ...currentReceipt, bankAccountId: e.target.value || undefined, bankName: account?.bankName || currentReceipt.bankName }); }} className={voucherInputClass}><option value="">غير مرتبط بحساب</option>{ledgerAccounts.filter((a: any) => a.status !== 'archived').map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>{ledgerAccounts.length === 0 && <p className="mt-1 text-[11px] font-bold text-amber-700">لا حسابات بعد؛ أضفها من لوحة المدير قسم البنك والصندوق.</p>}</div>
                        {currentReceipt.paymentMethod === 'check' && (
                            <div className="mt-3 grid grid-cols-2 gap-3">
                                <div><label className={voucherLabelClass}>حالة الشيك</label><select title="حالة الشيك" value={currentReceipt.chequeStatus || 'received'} onChange={e => setCurrentReceipt({ ...currentReceipt, chequeStatus: e.target.value as ReceiptData['chequeStatus'] })} className={voucherInputClass}><option value="received">مستلم (تحت التحصيل)</option><option value="collected">محصّل</option><option value="returned">مرتجع</option></select></div>
                                <div><label className={voucherLabelClass}>تاريخ استحقاق الشيك</label><input title="تاريخ استحقاق الشيك" type="date" value={currentReceipt.chequeDueDate || ''} onChange={e => setCurrentReceipt({ ...currentReceipt, chequeDueDate: e.target.value })} className={voucherInputClass} /></div>
                            </div>
                        )}
                        <div className="mt-3">
                            <label className={voucherLabelClass}>توزيع إضافي على فاتورة أخرى (اختياري)</label>
                            <div className="grid grid-cols-2 gap-3">
                                <select title="فاتورة التوزيع الإضافي" className={voucherInputClass}
                                    value={(currentReceipt.allocations || []).find((row: any) => row.invoiceNumber !== currentReceipt.invoiceId)?.invoiceNumber || ''}
                                    onChange={e => setCurrentReceipt(prev => ({ ...prev, allocations: e.target.value
                                        ? [{ invoiceNumber: e.target.value, amount: (prev.allocations || []).find((row: any) => row.invoiceNumber !== prev.invoiceId)?.amount || 0 }]
                                        : [] }))}>
                                    <option value="">بدون توزيع إضافي</option>
                                    {invoices.filter(i => i.number !== currentReceipt.invoiceId && i.status !== 'cancelled' && adjustedInvoiceAmounts(i, taxNotes || []).amountDue > 0.005)
                                        .map(i => <option key={i.number} value={i.number}>{i.number} — {i.customerName} — متبقي {adjustedInvoiceAmounts(i, taxNotes || []).amountDue.toLocaleString()} ر.س</option>)}
                                </select>
                                <input title="مبلغ التوزيع الإضافي" type="number" min="0" step="0.01" placeholder="مبلغ التوزيع" className={voucherInputClass} dir="ltr"
                                    value={(currentReceipt.allocations || []).find((row: any) => row.invoiceNumber !== currentReceipt.invoiceId)?.amount || ''}
                                    onChange={e => setCurrentReceipt(prev => ({ ...prev, allocations: (prev.allocations || [])
                                        .filter((row: any) => row.invoiceNumber !== prev.invoiceId)
                                        .map((row: any) => ({ ...row, amount: parseFloat(e.target.value) || 0 })) }))} />
                            </div>
                            <p className="mt-1 text-[11px] font-bold text-slate-500">بقية مبلغ السند تُوزع على الفاتورة المرتبطة؛ غير الموزع يبقى دفعة مقدمة/رصيدًا دائنًا للعميل.</p>
                        </div>
                        <div className="mt-3"><label className={voucherLabelClass}>وذلك عن</label><textarea title="وذلك عن" value={currentReceipt.forReason} onChange={(e) => setCurrentReceipt({ ...currentReceipt, forReason: e.target.value })} className={`${voucherInputClass} h-24 resize-y leading-7`} placeholder="بيان سبب القبض" /></div>
                    </section>

                    <section className={voucherSectionClass}>
                        <h3 className={voucherSectionTitleClass}><Wrench size={16} className="text-brand-teal" /> ربط الصيانة</h3>
                        <label className={voucherLabelClass}>عقد صيانة</label>
                        <select title="دمج عقد صيانة" disabled={Boolean(linkedInvoice)} onChange={(e) => {
                            const contract = contracts.find(c => c.id === e.target.value);
                            if (contract) {
                                const customer = customers.find(c => c.id === contract.customerId);
                                setCurrentReceipt(prev => ({ ...prev, receivedFrom: customer?.fullName || prev.receivedFrom, amount: contract.amount, forReason: `دفعة تخص عقد صيانة مصاعد رقم: ${contract.number}` }));
                            }
                        }} className={`${voucherInputClass} mb-3`}>
                            <option value="">-- دمج عقد صيانة --</option>
                            {contracts.map(c => <option key={c.id} value={c.id}>عقد {c.number} ({customers.find(cust => cust.id === c.customerId)?.fullName})</option>)}
                        </select>
                        <label className={voucherLabelClass}>تذكرة عطل</label>
                        <select title="دمج تذكرة عطل" disabled={Boolean(linkedInvoice)} onChange={(e) => {
                            const ticket = tickets.find(c => c.id === e.target.value);
                            if (ticket) {
                                const customer = customers.find(c => c.id === ticket.customerId);
                                setCurrentReceipt(prev => ({ ...prev, receivedFrom: customer?.fullName || prev.receivedFrom, forReason: `سداد طلب صيانة/عطل تذكرة رقم: ${ticket.number}\n${ticket.description || ''}` }));
                            }
                        }} className={voucherInputClass}>
                            <option value="">-- دمج تذكرة عطل --</option>
                            {tickets.map(t => <option key={t.id} value={t.id}>تذكرة {t.number} ({customers.find(cust => cust.id === t.customerId)?.fullName})</option>)}
                        </select>
                    </section>
            </div>

            <section aria-label="معاينة الطباعة">
                <VoucherPrint
                    config={config}
                    kind="receipt"
                    number={currentReceipt.number}
                    date={currentReceipt.date}
                    party={linkedInvoice?.customerName ?? currentReceipt.receivedFrom}
                    amount={Number.isFinite(currentReceipt.amount) ? currentReceipt.amount : 0}
                    amountInWords={currentReceipt.amountInWords}
                    reason={currentReceipt.forReason}
                    paymentMethod={currentReceipt.paymentMethod}
                    bankName={currentReceipt.bankName}
                    reference={currentReceipt.checkNumber}
                    referenceLabel={currentReceipt.paymentMethod === 'check' ? 'رقم الشيك' : 'رقم مرجع التحويل'}
                    details={[{ label: 'الفاتورة المرتبطة', value: currentReceipt.invoiceId }]}
                    signatures={['المستلم', 'الختم', 'المحاسب']}
                    showStamp={!isDirty}
                    draft={isDirty}
                />
            </section>
        </VoucherPage>
    );
};
