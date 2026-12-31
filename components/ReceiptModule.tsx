
import React, { useState, useEffect, useMemo } from 'react';
import { Printer, Banknote, Building, AlertCircle, Search, Plus, Edit, Trash2, ArrowLeft, Save, Send, Download, User, Phone, Mail, MapPin, Globe, Upload, ImageIcon, FileText, X, Paperclip, PieChart, Filter, Users, Wrench } from 'lucide-react';
import { ReceiptData, CompanyConfig, Customer, Attachment } from '../types';
import { ShareButton } from './ShareButton';
import { loggerService } from '../services/loggerService.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useData } from '../contexts/DataContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { useMaintenance } from '../contexts/MaintenanceContext.tsx';
import { adjustedInvoiceAmounts } from '../lib/taxNotes.mjs';
import { amountInArabicWords } from '../lib/invoiceCalculations.mjs';
import { VoucherPrint, VoucherSaveNotice, VoucherPage, VoucherTabs, VoucherStats, VoucherBadge, paymentMethodLabels, voucherInputClass, voucherLabelClass, voucherSectionClass, voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherIconBtnClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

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

export const ReceiptModule: React.FC<{ initialView?: 'list' | 'editor' | 'statement'; onSwitchVoucher?: (kind: 'receipt' | 'payment') => void }> = ({ initialView = 'list', onSwitchVoucher }) => {
    const { config: companyConfig } = useData();
    const { currentUser } = useAuth();
    const {
        receipts, customers, invoices, taxNotes, setReceipts,
        saveSalesRecord, deleteSalesRecord
    } = useSales();
    const { contracts, tickets } = useMaintenance();

    const [viewMode, setViewMode] = useState<'list' | 'editor' | 'statement'>(initialView);
    const [searchTerm, setSearchTerm] = useState('');
    const [startDate, setStartDate] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0]);
    const [endDate, setEndDate] = useState(new Date().toISOString().split('T')[0]);
    const [statementCustomer, setStatementCustomer] = useState<string>('');
    const [methodFilter, setMethodFilter] = useState('all');

    const [currentReceipt, setCurrentReceipt] = useState<ReceiptData>({
        number: `RV-${new Date().getFullYear()}-001`,
        date: new Date().toISOString().split('T')[0],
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
    const linkedInvoice = invoices.find(invoice => invoice.number === currentReceipt.invoiceId);
    const isDirty = savedSnapshot === null || JSON.stringify(currentReceipt) !== savedSnapshot;
    useEffect(() => {
        if (companyConfig) setConfig({ ...INITIAL_CONFIG, ...companyConfig });
    }, [companyConfig]);

    useEffect(() => {
        const savedConfig = localStorage.getItem('jilco_quote_data');
        if (savedConfig) {
            try {
                const parsed = JSON.parse(savedConfig);
                if (parsed.config) setConfig(prev => ({ ...prev, ...parsed.config }));
            } catch (e) { console.error(e); }
        }
    }, []);


    useEffect(() => {
        if (currentReceipt.amount > 0) {
            setCurrentReceipt(prev => ({ ...prev, amountInWords: amountInArabicWords(prev.amount) }));
        } else {
            setCurrentReceipt(prev => ({ ...prev, amountInWords: '' }));
        }
    }, [currentReceipt.amount]);

    const handleCreateNew = () => {
        const currentYear = new Date().getFullYear();
        const nextSequence = receipts.reduce((max, receipt) => {
            const match = new RegExp(`^RV-${currentYear}-(\\d+)$`).exec(receipt.number);
            return match ? Math.max(max, Number(match[1]) || 0) : max;
        }, 0) + 1;
        setCurrentReceipt({
            number: `RV-${currentYear}-${String(nextSequence).padStart(3, '0')}`,
            date: new Date().toISOString().split('T')[0],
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
        setViewMode('editor');
    };

    useEffect(() => {
        if (sessionStorage.getItem('jeelco-voucher-create') === 'receipt') {
            sessionStorage.removeItem('jeelco-voucher-create');
            handleCreateNew();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleSaveReceipt = async () => {
        if (!(linkedInvoice?.customerName ?? currentReceipt.receivedFrom).trim() || !Number.isFinite(currentReceipt.amount) || currentReceipt.amount < 0.01) return alert('الرجاء تعبئة بيانات العميل والمبلغ');

        const previousReceipt = receipts.find(r => r.number === currentReceipt.number);
        if (currentReceipt.invoiceId && !linkedInvoice) return alert('الفاتورة المرتبطة غير متاحة. اختر فاتورة أخرى أو أزل الربط.');
        if (linkedInvoice?.status === 'cancelled') return alert('لا يمكن تسجيل قبض على فاتورة ملغاة.');
        if (linkedInvoice) {
            const toHalalas = (amount: number) => Math.round(amount * 100);
            const priorReceiptAmount = previousReceipt?.invoiceId === linkedInvoice.number ? previousReceipt.amount : 0;
            const remaining = Math.max(0, toHalalas(adjustedInvoiceAmounts(linkedInvoice, taxNotes || []).grandTotal)
                - toHalalas(Number(linkedInvoice.paidAmount) || 0) + toHalalas(priorReceiptAmount));
            if (toHalalas(currentReceipt.amount) > remaining) return alert(`مبلغ السداد يتجاوز المتبقي على الفاتورة (${(remaining / 100).toLocaleString()} ريال)`);
        }

        const receipt = linkedInvoice ? {
            ...currentReceipt,
            customerId: linkedInvoice.customerId,
            receivedFrom: linkedInvoice.customerName,
        } : currentReceipt;
        setSaving(true);
        const receiptSaved = await saveSalesRecord('jilco_receipts_archive', receipt.number, receipt);
        setSaving(false);
        if (!receiptSaved) {
            // useCloudSync writes optimistically before contacting the cloud. Roll back that
            // local change so a failed cloud save is not presented as a saved receipt.
            const restoredReceipts = previousReceipt
                ? receipts.map(r => r.number === currentReceipt.number ? previousReceipt : r)
                : receipts.filter(r => r.number !== currentReceipt.number);
            setReceipts(restoredReceipts);
            try {
                localStorage.setItem('jilco_receipts_archive', JSON.stringify(restoredReceipts));
            } catch (error) {
                console.error('Receipt save failed and its local cache could not be rolled back:', error);
            }
            alert('تعذر حفظ سند القبض أو تحديث رصيد الفاتورة في السحابة. لم تُعتمد العملية؛ تحقق من الاتصال ثم أعد المحاولة.');
            return;
        }

        const exists = receipts.find(r => r.number === currentReceipt.number);
        if (exists) {
            loggerService.addLog(currentUser, 'تعديل سند قبض', `سند رقم: ${currentReceipt.number} - العميل: ${currentReceipt.receivedFrom}`, 'المحاسبة');
        } else {
            loggerService.addLog(currentUser, 'إنشاء سند قبض', `سند رقم: ${currentReceipt.number} - المبلغ: ${currentReceipt.amount}`, 'المحاسبة');
        }
        setCurrentReceipt(receipt);
        setSavedSnapshot(JSON.stringify(receipt));
    };

    const handleDelete = async (number: string) => {
        if (window.confirm("هل أنت متأكد من حذف هذا السند؟")) {
            const deleted = await deleteSalesRecord('jilco_receipts_archive', number);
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
            return inDateRange && matchesCustomer;
        }).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        const totalAmount = filteredReceipts.reduce((sum, r) => sum + r.amount, 0);

        return (
            <div className="flex-1 bg-gray-200 p-8 overflow-auto flex justify-center items-start print:p-0 print:m-0 print:bg-white print:w-full">
                <div className="print-document bg-white shadow-2xl w-[210mm] min-h-[297mm] p-0 relative flex flex-col print:shadow-none print:w-full">
                    <div className="px-10 py-6 border-b-2 border-[#1b2b5b] flex justify-between items-center">
                        <div className="w-1/3 text-right"><h1 className="text-xl font-black text-[#1b2b5b]">{config.headerTitle}</h1><p className="text-xs font-bold text-gray-500">{config.headerSubtitle}</p></div>
                        <div className="w-1/3 text-center"><h2 className="text-2xl font-black text-[#1b2b5b] border-2 border-[#1b2b5b] px-4 py-1 inline-block rounded-lg uppercase">كشف حساب مقبوضات</h2></div>
                        <div className="w-1/3 text-left"><p className="text-xs font-bold text-gray-500">تاريخ الطباعة</p><p className="font-mono text-sm">{new Date().toLocaleDateString('en-GB')}</p></div>
                    </div>
                    <div className="px-10 py-6 bg-gray-50 border-b border-gray-200 print:hidden flex gap-4 items-end">
                        <div className="flex-1">
                            <label className="block text-xs font-bold text-gray-700 mb-1">اسم العميل</label>
                            <input title="بحث باسم العميل" type="text" value={statementCustomer} onChange={e => setStatementCustomer(e.target.value)} className="w-full p-2 border border-gray-400 rounded text-sm text-black bg-white font-bold" placeholder="بحث..." />
                        </div>
                        <div><label className="block text-xs font-bold text-gray-700 mb-1">من</label><input title="تاريخ البداية" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="w-full p-2 border border-gray-400 rounded text-sm bg-white font-bold" /></div>
                        <div><label className="block text-xs font-bold text-gray-700 mb-1">إلى</label><input title="تاريخ النهاية" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="w-full p-2 border border-gray-400 rounded text-sm bg-white font-bold" /></div>
                        <div className="flex gap-2"><button title="طباعة الكشف" onClick={() => window.print()} className="bg-[#1b2b5b] text-white px-4 py-2 rounded font-bold text-sm flex items-center gap-2"><Printer size={16} /> طباعة</button><button title="إغلاق الكشف" onClick={() => setViewMode('list')} className="bg-white text-gray-700 border border-gray-300 px-4 py-2 rounded font-bold text-sm">إغلاق</button></div>
                    </div>
                    <div className="px-10 py-6 flex-1">
                        <table className="w-full text-xs text-right border-collapse">
                            <thead>
                                <tr className="bg-[#1b2b5b] text-white">
                                    <th className="p-2 border border-[#1b2b5b] w-10">#</th>
                                    <th className="p-2 border border-[#1b2b5b] w-24">التاريخ</th>
                                    <th className="p-2 border border-[#1b2b5b] w-24">رقم السند</th>
                                    <th className="p-2 border border-[#1b2b5b]">المستلم من</th>
                                    <th className="p-2 border border-[#1b2b5b] w-24 text-center">المبلغ</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredReceipts.map((r, idx) => (
                                    <tr key={idx} className="border-b border-gray-200">
                                        <td className="p-2 border text-center">{idx + 1}</td>
                                        <td className="p-2 border font-mono">{r.date}</td>
                                        <td className="p-2 border font-mono font-bold">{r.number}</td>
                                        <td className="p-2 border font-bold">{r.receivedFrom}</td>
                                        <td className="p-2 border text-center font-bold font-mono">{r.amount.toLocaleString()}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <div className="mt-6 flex justify-end"><div className="bg-gray-100 p-4 rounded-xl border-2 border-[#1b2b5b] w-64 flex justify-between font-black"><span>الإجمالي:</span><span className="font-mono">{totalAmount.toLocaleString()} SAR</span></div></div>
                    </div>
                    <div className="mt-auto bg-gray-50 p-4 text-center text-xs text-gray-400 border-t border-gray-200">{config.footerText}</div>
                </div>
            </div>
        );
    }

    if (viewMode === 'list') {
        const filteredReceipts = receipts.filter(r =>
            (r.number.includes(searchTerm) || r.receivedFrom.includes(searchTerm) || (r.forReason || '').includes(searchTerm) || (r.checkNumber || '').includes(searchTerm))
            && (methodFilter === 'all' || r.paymentMethod === methodFilter)
            && r.date >= startDate && r.date <= endDate);
        const monthPrefix = new Date().toISOString().slice(0, 7);
        const monthTotal = receipts.filter(r => r.date.startsWith(monthPrefix)).reduce((sum, r) => sum + r.amount, 0);
        const periodTotal = filteredReceipts.reduce((sum, r) => sum + r.amount, 0);
        const money = (value: number) => `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} ر.س`;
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
                <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[860px] border-collapse text-right">
                            <thead><tr>
                                <th className={voucherThClass}>رقم السند</th><th className={voucherThClass}>النوع</th><th className={voucherThClass}>التاريخ</th><th className={voucherThClass}>الطرف</th><th className={voucherThClass}>البيان</th><th className={voucherThClass}>طريقة الدفع</th><th className={voucherThClass}>المبلغ</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراءات</th>
                            </tr></thead>
                            <tbody>
                                {filteredReceipts.map(receipt => (
                                    <tr key={receipt.number} className="hover:bg-[#f4f8f8]">
                                        <td className={`${voucherTdClass} font-black text-slate-800`} dir="ltr">{receipt.number}</td>
                                        <td className={voucherTdClass}><VoucherBadge tone="in">قبض</VoucherBadge></td>
                                        <td className={`${voucherTdClass} tabular-nums text-slate-500`} dir="ltr">{receipt.date}</td>
                                        <td className={`${voucherTdClass} font-black`}>{receipt.receivedFrom}</td>
                                        <td className={`${voucherTdClass} max-w-[220px] truncate`}>{receipt.forReason || '—'}</td>
                                        <td className={voucherTdClass}>{paymentMethodLabels[receipt.paymentMethod] || receipt.paymentMethod}</td>
                                        <td className={`${voucherTdClass} font-black tabular-nums text-[#087474]`} dir="ltr">{money(receipt.amount)}</td>
                                        <td className={voucherTdClass}><VoucherBadge tone="ok">محفوظ</VoucherBadge></td>
                                        <td className={voucherTdClass}>
                                            <div className="flex gap-1">
                                                <button title="طباعة السند" onClick={() => { setCurrentReceipt(receipt); setSavedSnapshot(JSON.stringify(receipt)); setViewMode('editor'); setTimeout(window.print, 500); }} className={voucherIconBtnClass}><Printer size={15} /></button>
                                                <button title="تعديل السند" onClick={() => { setCurrentReceipt(receipt); setSavedSnapshot(JSON.stringify(receipt)); setViewMode('editor'); }} className={voucherIconBtnClass}><Edit size={15} /></button>
                                                <button title="مشاركة المستند عبر الواتساب" onClick={() => { setCurrentReceipt(receipt); setSavedSnapshot(JSON.stringify(receipt)); setViewMode('editor'); setTimeout(() => { const shareBtn = document.querySelector('[title="مشاركة المستند"]') as HTMLButtonElement | null; if (shareBtn) shareBtn.click(); }, 300); }} className={voucherIconBtnClass}><Send size={15} /></button>
                                                <button title="حذف السند" onClick={() => handleDelete(receipt.number)} className={`${voucherIconBtnClass} text-red-700`}><Trash2 size={15} /></button>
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
                <button title={isDirty ? 'احفظ السند أولًا' : 'طباعة السند'} onClick={() => window.print()} disabled={isDirty || saving} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
                <ShareButton disabled={isDirty || saving} disabledTitle="احفظ السند أولًا" elementId="printable-area" fileName={`سند_قبض_${currentReceipt.number}`} documentTitle={`سند قبض رقم ${currentReceipt.number}`} recipientName={currentReceipt.receivedFrom || ''} documentType="receipt" className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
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
                        <div><label className={voucherLabelClass}>المبلغ (ر.س)</label><input title="المبلغ" type="number" min="0" step="0.01" placeholder="0.00" value={Number.isFinite(currentReceipt.amount) ? currentReceipt.amount : ''} onChange={(e) => setCurrentReceipt({ ...currentReceipt, amount: parseFloat(e.target.value) })} className={`${voucherInputClass} !min-h-11 bg-[#eef6f6] text-center text-[22px] font-black text-[#1b2b5b]`} dir="ltr" />
                        <p className="mt-2 rounded border border-dashed border-slate-400 bg-slate-50 px-2.5 py-2 text-[13px] font-extrabold leading-6 text-slate-700">{currentReceipt.amountInWords}</p></div>
                        <div className="mt-3"><label className={voucherLabelClass}>طريقة الدفع</label><select title="طريقة الدفع" value={currentReceipt.paymentMethod} onChange={(e) => setCurrentReceipt({ ...currentReceipt, paymentMethod: e.target.value as ReceiptData['paymentMethod'] })} className={voucherInputClass}><option value="cash">نقدًا</option><option value="check">شيك</option><option value="transfer">تحويل بنكي</option></select></div>
                        {currentReceipt.paymentMethod !== 'cash' && (
                            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                                <div><label className={voucherLabelClass}>اسم البنك</label><input title="اسم البنك" type="text" value={currentReceipt.bankName || ''} onChange={(e) => setCurrentReceipt({ ...currentReceipt, bankName: e.target.value })} className={voucherInputClass} placeholder="اسم البنك" /></div>
                                <div><label className={voucherLabelClass}>{currentReceipt.paymentMethod === 'check' ? 'رقم الشيك' : 'رقم مرجع التحويل'}</label><input title="رقم المرجع" type="text" value={currentReceipt.checkNumber || ''} onChange={(e) => setCurrentReceipt({ ...currentReceipt, checkNumber: e.target.value })} className={voucherInputClass} dir="ltr" /></div>
                            </div>
                        )}
                        <div className="mt-3"><label className={voucherLabelClass}>وذلك عن</label><textarea title="وذلك عن" value={currentReceipt.forReason} onChange={(e) => setCurrentReceipt({ ...currentReceipt, forReason: e.target.value })} className={`${voucherInputClass} h-24 resize-y leading-7`} placeholder="بيان سبب القبض" /></div>
                    </section>

                    <section className={voucherSectionClass}>
                        <h3 className={voucherSectionTitleClass}><Wrench size={16} className="text-[#087474]" /> ربط الصيانة</h3>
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
