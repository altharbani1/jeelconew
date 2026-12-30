
import React, { useState, useEffect, useMemo } from 'react';
import { Printer, Banknote, Building, AlertCircle, Search, Plus, Edit, Trash2, ArrowLeft, Save, Send, Download, User, Phone, Mail, MapPin, Globe, Upload, ImageIcon, FileText, X, Paperclip, PieChart, Filter, Users, Wrench } from 'lucide-react';
import { ReceiptData, CompanyConfig, Customer, Attachment } from '../types';
import { ShareButton } from './ShareButton';
import { loggerService } from '../services/loggerService.ts';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useData } from '../contexts/DataContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { useMaintenance } from '../contexts/MaintenanceContext.tsx';
import { getSalesInvoiceTotal } from '../lib/financialCalculations';
import { amountInArabicWords } from '../lib/invoiceCalculations.mjs';
import { VoucherPrint, VoucherSaveNotice, voucherInputClass, voucherLabelClass, voucherSectionClass } from './VoucherPrint.tsx';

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

export const ReceiptModule: React.FC<{ initialView?: 'list' | 'editor' | 'statement' }> = ({ initialView = 'list' }) => {
    const { config: companyConfig } = useData();
    const { currentUser } = useAuth();
    const {
        receipts, customers, invoices, setReceipts,
        saveSalesRecord, deleteSalesRecord
    } = useSales();
    const { contracts, tickets } = useMaintenance();

    const [viewMode, setViewMode] = useState<'list' | 'editor' | 'statement'>(initialView);
    const [searchTerm, setSearchTerm] = useState('');
    const [startDate, setStartDate] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0]);
    const [endDate, setEndDate] = useState(new Date().toISOString().split('T')[0]);
    const [statementCustomer, setStatementCustomer] = useState<string>('');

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

    const handleSaveReceipt = async () => {
        if (!(linkedInvoice?.customerName ?? currentReceipt.receivedFrom).trim() || !Number.isFinite(currentReceipt.amount) || currentReceipt.amount < 0.01) return alert('الرجاء تعبئة بيانات العميل والمبلغ');

        const previousReceipt = receipts.find(r => r.number === currentReceipt.number);
        if (currentReceipt.invoiceId && !linkedInvoice) return alert('الفاتورة المرتبطة غير متاحة. اختر فاتورة أخرى أو أزل الربط.');
        if (linkedInvoice?.status === 'cancelled') return alert('لا يمكن تسجيل قبض على فاتورة ملغاة.');
        if (linkedInvoice) {
            const toHalalas = (amount: number) => Math.round(amount * 100);
            const priorReceiptAmount = previousReceipt?.invoiceId === linkedInvoice.number ? previousReceipt.amount : 0;
            const remaining = Math.max(0, toHalalas(getSalesInvoiceTotal(linkedInvoice))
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
        return (
            <div className="flex-1 bg-slate-100 p-4 sm:p-8 overflow-auto h-full animate-fade-in">
                <div className="max-w-6xl mx-auto">
                    <div className="flex justify-between items-center mb-8">
                        <div><h1 className="text-2xl font-bold text-[#1b2b5b] flex items-center gap-2"><Banknote className="text-[#087474]" /> أرشيف سندات القبض</h1><p className="text-gray-500 text-sm mt-1">متابعة التحصيلات المالية</p></div>
                        <div className="flex items-center gap-3">
                            <button onClick={async () => {
                                if(window.confirm('هل أنت متأكد من ترحيل سندات القبض من قاعدة البيانات القديمة للجديدة؟')) {
                                    import('../services/cloudService').then(async m => {
                                        const count = await m.cloudService.migrateLegacyReceipts();
                                        alert(`✅ تم ترحيل ${count} سند بنجاح للجدول الجديد! يرجى تحديث الصفحة.`);
                                    });
                                }
                            }} className="bg-orange-500 text-white px-4 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-orange-600 shadow-sm text-sm">ترحيل البيانات للجدول الجديد</button>
                            <button title="إنشاء سند جديد" onClick={handleCreateNew} className="bg-[#087474] text-white px-6 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-[#065f5f] shadow-md"><Plus size={20} /> سند جديد</button>
                        </div>
                    </div>
                    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                        <div className="p-4 border-b border-gray-100 flex flex-wrap gap-4 items-center">
                            <div className="relative flex-1 max-w-md"><Search className="absolute right-3 top-2.5 text-gray-400" size={18} /><input title="بحث السندات" type="text" placeholder="بحث..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full pr-10 pl-4 py-2 border rounded-lg text-sm bg-white font-bold" /></div>
                        </div>
                        <table className="w-full text-sm text-right">
                            <thead className="bg-gray-50 text-gray-500">
                                <tr><th className="p-4">رقم السند</th><th className="p-4">استلمنا من</th><th className="p-4">المبلغ</th><th className="p-4">التاريخ</th><th className="p-4 text-center">إجراءات</th></tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {receipts.filter(r => r.number.includes(searchTerm) || r.receivedFrom.includes(searchTerm)).map(receipt => (
                                    <tr key={receipt.number} className="hover:bg-gray-50">
                                        <td className="p-4 font-mono font-bold text-gray-800">{receipt.number}</td>
                                        <td className="p-4">{receipt.receivedFrom}</td>
                                        <td className="p-4 font-bold text-[#087474]">{receipt.amount.toLocaleString()} SAR</td>
                                        <td className="p-4 font-mono text-xs text-gray-500 font-bold">{receipt.date}</td>
                                        <td className="p-4 flex justify-center gap-2">
                                            <button
                                                title="مشاركة المستند عبر الواتساب"
                                                onClick={() => {
                                                    setCurrentReceipt(receipt); setSavedSnapshot(JSON.stringify(receipt));
                                                    setViewMode('editor');
                                                    setTimeout(() => {
                                                        const shareBtn = document.querySelector('[title="مشاركة المستند"]') as HTMLButtonElement | null;
                                                        if (shareBtn) shareBtn.click();
                                                    }, 300);
                                                }}
                                                className="p-2 text-[#087474] hover:bg-green-50 rounded-full"
                                            >
                                                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" xmlns="http://www.w3.org/2000/svg">
                                                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
                                                    <path d="M12 0C5.373 0 0 5.373 0 12c0 2.127.558 4.126 1.528 5.858L0 24l6.335-1.658A11.945 11.945 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 01-5.017-1.376l-.36-.214-3.734.979.994-3.634-.235-.374A9.818 9.818 0 1112 21.818z" />
                                                </svg>
                                            </button>
                                            <button title="تعديل السند" onClick={() => { setCurrentReceipt(receipt); setSavedSnapshot(JSON.stringify(receipt)); setViewMode('editor'); }} className="p-2 text-blue-600 hover:bg-blue-50 rounded-full"><Edit size={16} /></button>
                                            <button title="طباعة السند" onClick={() => { setCurrentReceipt(receipt); setSavedSnapshot(JSON.stringify(receipt)); setViewMode('editor'); setTimeout(window.print, 500); }} className="p-2 text-gray-600 hover:bg-gray-50 rounded-full"><Printer size={16} /></button>
                                            <button title="حذف السند" onClick={() => handleDelete(receipt.number)} className="p-2 text-[#087474] hover:bg-red-50 rounded-full"><Trash2 size={16} /></button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="flex h-full flex-col overflow-hidden bg-slate-100 print:block print:h-auto lg:flex-row">
            <div className="sidebar-container no-print z-10 w-full shrink-0 overflow-y-auto border-l border-slate-200 bg-slate-50 p-4 shadow-lg lg:h-full lg:w-[390px] lg:p-5">
                <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-4">
                    <div className="flex items-center gap-3 text-[#1b2b5b]">
                        <div className="rounded-lg bg-[#087474]/10 p-2 text-[#087474]"><Banknote size={24} /></div>
                        <div><h2 className="text-xl font-black">سند قبض</h2><p className="text-xs font-bold text-slate-500" dir="ltr">{currentReceipt.number}</p></div>
                    </div>
                    <button title="العودة للقائمة" onClick={() => setViewMode('list')} className="min-h-11 min-w-11 rounded-full p-2 hover:bg-slate-200"><ArrowLeft size={20} /></button>
                </div>

                <div className="sticky top-0 z-20 -mx-1 mb-4 space-y-2 bg-slate-50/95 px-1 py-2 backdrop-blur">
                    <div className="grid grid-cols-3 gap-2">
                        <button title="حفظ السند" onClick={handleSaveReceipt} disabled={saving} className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-[#087474] px-2 py-2 text-sm font-black text-white hover:bg-[#065f5f] disabled:cursor-wait disabled:opacity-60"><Save size={16} /> {saving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
                        <button title={isDirty ? 'احفظ السند أولًا' : 'طباعة السند'} onClick={() => window.print()} disabled={isDirty || saving} className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-[#1b2b5b] px-2 py-2 text-sm font-black text-white hover:bg-[#142146] disabled:cursor-not-allowed disabled:bg-slate-300"><Printer size={16} /> طباعة</button>
                        <ShareButton disabled={isDirty || saving} disabledTitle="احفظ السند أولًا" elementId="printable-area" fileName={`سند_قبض_${currentReceipt.number}`} documentTitle={`سند قبض رقم ${currentReceipt.number}`} recipientName={currentReceipt.receivedFrom || ''} documentType="receipt" className="[&>button]:min-h-11 [&>button]:w-full [&>button]:justify-center [&>button]:rounded-md" />
                    </div>
                    <VoucherSaveNotice dirty={isDirty} saving={saving} />
                </div>

                <div className="space-y-4">
                    <section className={voucherSectionClass}>
                        <h3 className="mb-3 text-sm font-black text-[#1b2b5b]">بيانات السند</h3>
                        <div className="grid grid-cols-2 gap-3">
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
                        <div className="mt-3"><label className={voucherLabelClass}>ربط بالفاتورة (اختياري)</label><select title="الفاتورة المرتبطة" value={currentReceipt.invoiceId || ''} onChange={e => { const inv = invoices.find(i => i.number === e.target.value); setCurrentReceipt(prev => ({ ...prev, invoiceId: e.target.value || undefined, customerId: inv?.customerId, receivedFrom: inv?.customerName ?? prev.receivedFrom, forReason: e.target.value ? `سداد الفاتورة رقم ${e.target.value}` : prev.forReason })); }} className={voucherInputClass}><option value="">بدون ربط</option>{invoices.filter(i => i.number === currentReceipt.invoiceId || (i.status !== 'paid' && i.status !== 'cancelled')).map(i => <option key={i.number} value={i.number}>{i.number} — {i.customerName}</option>)}</select></div>
                    </section>

                    <section className={voucherSectionClass}>
                        <h3 className="mb-3 text-sm font-black text-[#1b2b5b]">المبلغ والدفع</h3>
                        <div><label className={voucherLabelClass}>المبلغ (ر.س)</label><input title="المبلغ" type="number" min="0" step="0.01" placeholder="0.00" value={Number.isFinite(currentReceipt.amount) ? currentReceipt.amount : ''} onChange={(e) => setCurrentReceipt({ ...currentReceipt, amount: parseFloat(e.target.value) })} className={`${voucherInputClass} text-lg font-black text-[#087474]`} dir="ltr" />
                        <p className="mt-1 text-xs font-bold leading-6 text-slate-500">{currentReceipt.amountInWords}</p></div>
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
                        <h3 className="mb-3 flex items-center gap-2 text-sm font-black text-[#1b2b5b]"><Wrench size={16} className="text-[#087474]" /> ربط الصيانة</h3>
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
            </div>

            <div className="min-w-0 flex-1 overflow-auto bg-slate-200 p-3 sm:p-8 print:overflow-visible print:bg-white print:p-0">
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
            </div>
        </div>
    );
};
