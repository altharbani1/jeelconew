
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Printer, FileText, Phone, Mail, Globe, MapPin, Plus, ArrowLeft, Search, Trash2, Edit, Send, Save, User, ShoppingCart, DollarSign, Calendar, PieChart, CheckCircle2, X, Wrench } from 'lucide-react';
import { InvoiceData, QuoteItem, CompanyConfig, Customer, SupplierProduct, QuoteDetails } from '../types';
import { ShareButton } from './ShareButton';
import { useAuth } from '../contexts/AuthContext.tsx';
import { loggerService } from '../services/loggerService.ts';
import { useSales } from '../contexts/SalesContext.tsx';
import { useMaintenance } from '../contexts/MaintenanceContext.tsx';
import { useLanguage } from '../contexts/LanguageContext';
import { useData } from '../contexts/DataContext.tsx';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { invoiceDraftKey, readInvoiceDraft, writeInvoiceDraft } from '../lib/invoiceDrafts.mjs';
import { amountInArabicWords, calculateInvoiceAmounts, calculateInvoiceLine, formatInvoiceMoney, zatcaQrText } from '../lib/invoiceCalculations.mjs';
import qrcode from 'qrcode-generator';

const localDateString = (date = new Date()) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};
const dateAfterDays = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return localDateString(date);
};

const emptyItem = (): QuoteItem => ({ id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, description: '', details: '', quantity: 1, unit: 'خدمة', unitPrice: 0, discount: 0, total: 0 });

const INITIAL_CONFIG: CompanyConfig = {
    logo: null,
    stamp: null,
    headerTitle: 'شركة الجيل الحديث للأمن والسلامة',
    headerSubtitle: 'AL JEEL AL HADEETH CO. FOR SECURITY & SAFETY',
    taxNumber: '311834758800003', // الرقم الضريبي للشركة
    commercialRegistration: '1010925780',
    website: 'jeelcoelevator.com',
    footerText: 'الرياض — مبنى كريستال بلازا، مكتب 7',
    contactPhone: '0573120456',
    contactEmail: 'info@jelco.com.sa',
    bankAccounts: []
};

interface SavedQuote {
    id: string;
    details: QuoteDetails;
    items: QuoteItem[];
}

export const InvoiceModule: React.FC = () => {
    const { language, direction } = useLanguage();
    const copy = (ar: string, en: string) => language === 'en' ? en : ar;
    const { config: companyConfig } = useData();
    const { user: cloudUser } = useSupabaseAuth();
    const draftKey = invoiceDraftKey(cloudUser?.company_id, cloudUser?.id);
    const [restoredDraft] = useState<(InvoiceData & { pendingItem?: QuoteItem }) | null>(() => readInvoiceDraft(localStorage, draftKey));
    const [hasDraft, setHasDraft] = useState(Boolean(restoredDraft));
    const [draftError, setDraftError] = useState(false);
    const [previewOpen, setPreviewOpen] = useState(false);
    const [previewScale, setPreviewScale] = useState(1);
    const [editorError, setEditorError] = useState<{ field: string; message: string } | null>(null);
    const editorLayout = useRef<HTMLDivElement>(null);
    const editorPanel = useRef<HTMLDivElement>(null);
    const { currentUser } = useAuth();
    const {
        invoices, customers, quotes: savedQuotes,
        saveSalesRecord, voidInvoiceRecord, reserveInvoiceNumber
    } = useSales();
    const { contracts, tickets } = useMaintenance();

    const [viewMode, setViewMode] = useState<'list' | 'editor' | 'statement' | 'archive'>(restoredDraft ? 'editor' : 'list');
    useEffect(() => {
        const layout = editorLayout.current;
        if (!layout) return;
        const observer = new ResizeObserver(([entry]) => {
            setPreviewScale(Math.max(0.1, Math.min(1, (entry.contentRect.width - 24) / (210 * 96 / 25.4))));
        });
        observer.observe(layout);
        return () => observer.disconnect();
    }, [viewMode]);

    const showEditorError = (field: string, message: string) => {
        setEditorError({ field, message });
        requestAnimationFrame(() => editorPanel.current?.querySelector<HTMLElement>(`#invoice-${field}`)?.focus());
    };
    const fieldError = (field: string) => ({
        'aria-invalid': editorError?.field === field || undefined,
        'aria-describedby': editorError?.field === field ? `invoice-error-${field}` : undefined,
    });
    const errorMessage = (field: string) => editorError?.field === field && (
        <p id={`invoice-error-${field}`} role="alert" className="mt-2 text-sm text-red-700">{editorError.message}</p>
    );
    const [searchTerm, setSearchTerm] = useState('');
    const [creatingInvoice, setCreatingInvoice] = useState(false);
    const creatingInvoiceRef = useRef(false);
    const [savingInvoice, setSavingInvoice] = useState(false);
    const savingInvoiceRef = useRef(false);
    const [productsDb, setProductsDb] = useState<SupplierProduct[]>([]);
    const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
    useEffect(() => {
        if (companyConfig) setConfig({ ...INITIAL_CONFIG, ...companyConfig });
    }, [companyConfig]);

    const [archivedInvoice, setArchivedInvoice] = useState<InvoiceData | null>(null);
    const [draftInvoice, setCurrentInvoice] = useState<InvoiceData>(() => {
        if (restoredDraft) {
            const pending = restoredDraft.pendingItem;
            return {
                ...restoredDraft,
                items: pending?.description?.trim()
                    ? [...(restoredDraft.items || []), { ...pending, id: pending.id || emptyItem().id }]
                    : (restoredDraft.items || []),
            };
        }
        return {
            number: `INV-${new Date().getFullYear()}-001`,
            date: localDateString(),
            supplyDate: localDateString(),
            dueDate: dateAfterDays(15),
            customerName: '',
            customerVatNumber: '',
            items: [emptyItem()],
            status: 'pending',
            discountAmount: 0,
            isTaxInclusive: true,
            type: 'standard',
        };
    });

    const [availableQuotes, setAvailableQuotes] = useState<SavedQuote[]>([]);
    const currentInvoice = (archivedInvoice && invoices.find(invoice => invoice.number === archivedInvoice.number)) || archivedInvoice || draftInvoice;

    const openArchivedInvoice = (invoice: InvoiceData) => {
        setArchivedInvoice(invoice);
        setPreviewOpen(true);
        setViewMode("archive");
    };

    useEffect(() => {
        if (viewMode !== 'editor') return;
        const saved = writeInvoiceDraft(localStorage, draftKey, draftInvoice);
        setDraftError(!saved);
        if (saved) setHasDraft(true);
    }, [draftInvoice, viewMode, draftKey]);

    useEffect(() => {
        const savedConfig = localStorage.getItem('jilco_quote_data');
        if (savedConfig) {
            try {
                const parsed = JSON.parse(savedConfig);
                if (parsed.config) setConfig(prev => ({ ...prev, ...parsed.config }));
            } catch (e) { }
        }
    }, []);

    const handleCreateNew = async (source?: InvoiceData) => {
        if (hasDraft && !window.confirm(copy('توجد مسودة فاتورة محفوظة. هل تريد استبدالها بفاتورة جديدة؟', 'Replace the saved draft with a new invoice?'))) return;
        if (creatingInvoiceRef.current) return;
        creatingInvoiceRef.current = true;
        setCreatingInvoice(true);
        try {
            const number = await reserveInvoiceNumber(new Date().getFullYear());
            setCurrentInvoice({
                number,
                date: localDateString(),
                dueDate: dateAfterDays(15),
                supplyDate: localDateString(),
                customerName: source?.customerName || '',
                customerId: source?.customerId,
                customerVatNumber: source?.customerVatNumber || '',
                customerAddress: source?.customerAddress || '',
                customerPhone: source?.customerPhone || '',
                items: source?.items?.length ? source.items.map(item => ({ ...item })) : [emptyItem()],
                status: 'pending',
                discountAmount: source?.discountAmount || 0,
                isTaxInclusive: source?.isTaxInclusive ?? true,
                type: source?.type || 'standard',
                poRef: source?.poRef || '',
                quoteRef: source?.quoteRef || '',
                notes: source?.notes || ''
            });
            setAvailableQuotes([]);
            setArchivedInvoice(null);
            setPreviewOpen(false);
            setEditorError(null);
            setViewMode('editor');
        } catch (error) {
            console.error('Failed to reserve an invoice number:', error);
            alert(copy('تعذر حجز رقم فاتورة جديد من الخادم. تحقق من الاتصال وحاول مرة أخرى.', 'Could not reserve a new invoice number. Check your connection and try again.'));
        } finally {
            creatingInvoiceRef.current = false;
            setCreatingInvoice(false);
        }
    };

    const handleSaveInvoice = async () => {
        if (savingInvoiceRef.current) return;
        if (invoices.some(invoice => invoice.number === currentInvoice.number)) return showEditorError('save', copy('هذا الرقم يعود لفاتورة محفوظة. ابدأ فاتورة جديدة للتصحيح.', 'This number belongs to a saved invoice. Start a new invoice to make a correction.'));
        if (!currentInvoice.customerName) return showEditorError('customer', copy("يرجى اختيار العميل", "Select a customer."));
        const enteredItems = (currentInvoice.items || []).filter(item => item.description.trim() || Number(item.unitPrice) > 0 || Number(item.discount) > 0);
        if (!enteredItems.length) return showEditorError('description', copy("يرجى إضافة بند واحد على الأقل", "Add at least one item."));
        if (enteredItems.some(item => !item.description.trim())) return showEditorError('description', copy("اكتب وصف كل بند قبل إصدار الفاتورة.", "Enter a description for every item."));
        if (!currentInvoice.date) return showEditorError('date', copy("يرجى إدخال تاريخ الفاتورة.", "Enter the invoice date."));
        if (!currentInvoice.dueDate) return showEditorError('due-date', copy("يرجى إدخال تاريخ الاستحقاق.", "Enter the due date."));
        if (currentInvoice.dueDate < currentInvoice.date) return showEditorError('due-date', copy("يجب أن يكون تاريخ الاستحقاق في يوم الفاتورة أو بعده.", "The due date must be on or after the invoice date."));
        const invalidItem = enteredItems.find(item =>
            !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0
            || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0
        );
        if (invalidItem) return showEditorError('item-' + enteredItems.indexOf(invalidItem), copy("تحقق من البنود: الكمية يجب أن تكون أكبر من صفر والسعر لا يمكن أن يكون سالباً.", "Check the items. Quantities must be positive and prices cannot be negative."));

        setEditorError(null);
        savingInvoiceRef.current = true;
        setSavingInvoice(true);
        try {
            const normalizedItems = enteredItems.map(item => ({
                ...item,
                quantity: Number(item.quantity),
                unit: item.unit?.trim() || 'خدمة',
                unitPrice: Number(item.unitPrice),
                discount: Math.min(Number(item.quantity) * Number(item.unitPrice), Math.max(0, Number(item.discount) || 0)),
                total: calculateInvoiceLine(item, currentInvoice.isTaxInclusive).net
            }));
            const amounts = calculateInvoiceAmounts(normalizedItems, currentInvoice.discountAmount, currentInvoice.isTaxInclusive);
            const issuedAt = new Date().toISOString();
            const invoiceToSave = {
                ...draftInvoice,
                items: normalizedItems,
                discountAmount: amounts.discount,
                subtotal: amounts.subtotal,
                taxAmount: amounts.taxAmount,
                grandTotal: amounts.grandTotal,
                issuedAt,
                qrText: zatcaQrText({
                    sellerName: config.headerTitle,
                    vatNumber: config.taxNumber,
                    timestamp: issuedAt,
                    total: amounts.grandTotal,
                    taxAmount: amounts.taxAmount,
                })
            };

            const saved = await saveSalesRecord('jilco_invoices_archive', currentInvoice.number, invoiceToSave);
            if (!saved) {
                showEditorError('save', copy("تعذر حفظ الفاتورة في السحابة. تحقق من الاتصال أو رقم الفاتورة ثم أعد المحاولة.", "The invoice could not be saved. Check your connection or invoice number and try again."));
                return;
            }

            try { loggerService.addLog(currentUser, 'إصدار فاتورة', `رقم الفاتورة: ${currentInvoice.number}`, 'المحاسبة'); } catch (error) { console.error('Could not log invoice issuance:', error); }
            try { if (draftKey) localStorage.removeItem(draftKey); } catch (error) { console.error('Could not clear invoice draft:', error); }
            setHasDraft(false);
            setPreviewOpen(false);
            setViewMode('list');
        } catch {
            showEditorError('save', copy('تعذر إصدار الفاتورة. أعد المحاولة.', 'Could not issue the invoice. Try again.'));
        } finally {
            savingInvoiceRef.current = false;
            setSavingInvoice(false);
        }
    };

    const [voiding, setVoiding] = useState(false);
    const [archiveError, setArchiveError] = useState('');
    const handleVoidInvoice = async (invoice: InvoiceData) => {
        const reason = window.prompt(copy('اذكر سبب إلغاء الفاتورة وإبقاء سجلها.', 'Enter the reason for voiding the invoice and keeping its record.'))?.trim();
        if (!reason) return;
        setVoiding(true);
        setArchiveError('');
        try {
            if (!await voidInvoiceRecord(invoice.number, reason)) {
                setArchiveError(copy('تعذر إلغاء الفاتورة. تحقق من عدم وجود دفعات ثم أعد المحاولة.', 'Could not void this invoice. Check for payments and try again.'));
            }
        } catch {
            setArchiveError(copy('تعذر الاتصال بالخادم. أعد المحاولة.', 'Could not reach the server. Try again.'));
        } finally {
            setVoiding(false);
        }
    };

    const handleCustomerSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const customerId = e.target.value;
        const customer = customers.find(c => c.id === customerId);
        if (customer) {
            setCurrentInvoice(prev => ({
                ...prev,
                customerId: customer.id,
                customerName: customer.fullName,
                customerVatNumber: customer.vatNumber || '',
                customerAddress: customer.address || '',
                customerPhone: customer.phone || ''
            }));
            const customerQuotes = savedQuotes.filter(q => q.details.customerId ? q.details.customerId === customer.id : q.customerId ? q.customerId === customer.id : q.details.customerName === customer.fullName && customers.filter(c => c.fullName === customer.fullName).length === 1);
            setAvailableQuotes(customerQuotes);
        }
    };

    const handleImportQuote = (quote: SavedQuote) => {
        if (window.confirm(copy('استيراد بنود عرض السعر؟', 'Import quotation items?') + ' ' + quote.details.number)) {
            setCurrentInvoice(prev => ({
                ...prev,
                items: quote.items
            }));
        }
    };

    const normalizedCurrentItems = (currentInvoice.items || []).map(item => ({
        ...item, total: calculateInvoiceLine(item, currentInvoice.isTaxInclusive).net,
    }));
    const { subtotal, discount, taxableAmount, baseAmount, taxAmount: tax, grandTotal } =
        calculateInvoiceAmounts(normalizedCurrentItems, currentInvoice.discountAmount, currentInvoice.isTaxInclusive);
    const lineDiscounts = (currentInvoice.items || []).reduce((sum, item) => sum + calculateInvoiceLine(item, currentInvoice.isTaxInclusive).discount, 0);
    const grossSubtotal = Math.round((subtotal + lineDiscounts) * 100) / 100;
    const totalDiscount = Math.round((discount + lineDiscounts) * 100) / 100;
    const qrImage = useMemo(() => {
        const text = currentInvoice.qrText || zatcaQrText({
            sellerName: config.headerTitle, vatNumber: config.taxNumber,
            timestamp: currentInvoice.issuedAt || `${currentInvoice.date}T00:00:00+03:00`,
            total: grandTotal, taxAmount: tax,
        });
        try {
            const code = qrcode(0, 'M');
            code.addData(text);
            code.make();
            return code.createDataURL(5, 12);
        } catch { return ''; }
    }, [config.headerTitle, config.taxNumber, currentInvoice.qrText, currentInvoice.issuedAt, currentInvoice.date, grandTotal, tax]);
    const today = localDateString();
    const invoiceOverdue = (invoice: InvoiceData) => invoice.status !== 'cancelled' && (invoice.status === 'overdue'
        || (invoice.status !== 'paid' && Boolean(invoice.dueDate) && invoice.dueDate < today));

    if (viewMode === 'list') {
        return (
            <div lang={language} dir={direction} className="flex-1 min-w-0 bg-gray-100 p-3 sm:p-8 overflow-auto h-full animate-fade-in">
                <div className="max-w-6xl mx-auto">
                    <div className="flex flex-wrap gap-4 justify-between items-center mb-8">
                        <div>
                            <h1 className="text-2xl font-bold text-jilco-900">{copy("أرشيف الفواتير الضريبية", "Tax invoices")}</h1>
                            <p className="text-gray-500 text-sm">{copy("إدارة الفواتير الصادرة للعملاء", "Manage invoices issued to customers")}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            {hasDraft && <button onClick={() => setViewMode('editor')} className="px-4 py-2.5 rounded-lg border border-jilco-600 font-bold text-jilco-700">{copy("استكمال المسودة", "Resume draft")}</button>}
                            <button onClick={async () => {
                                if(window.confirm(copy("ترحيل الفواتير من قاعدة البيانات القديمة؟", "Migrate invoices from the legacy database?"))) {
                                    import('../services/cloudService').then(async m => {
                                        const result = await m.cloudService.migrateLegacyInvoices();
                                        if (result.failed) {
                                            alert(copy(`تم ترحيل ${result.migrated} فاتورة وتعذر ترحيل ${result.failed}.`, `Migrated ${result.migrated} invoices. ${result.failed} failed.`));
                                        } else {
                                            alert(copy(`تم ترحيل ${result.migrated} فاتورة. حدّث الصفحة.`, `Migrated ${result.migrated} invoices. Refresh the page.`));
                                        }
                                    });
                                }
                            }} className="bg-orange-500 text-white px-4 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-orange-600 shadow-sm text-sm">{copy("ترحيل البيانات للجدول الجديد", "Migrate invoice data")}</button>
                            <button onClick={() => handleCreateNew()} disabled={creatingInvoice} className="bg-jilco-600 text-white px-6 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-700 shadow-md disabled:cursor-wait disabled:opacity-60">
                                <Plus size={20} /> {creatingInvoice ? copy("جارٍ حجز رقم الفاتورة…", "Reserving invoice number…") : copy("فاتورة جديدة", "New invoice")}
                            </button>
                        </div>
                    </div>
                    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                        <div className="p-4 border-b border-gray-100 flex gap-4">
                            <div className="relative flex-1">
                                <Search className="absolute start-3 top-2.5 text-gray-400" size={18} />
                                <input title={copy("بحث", "Search")} type="text" placeholder={copy("بحث برقم الفاتورة أو اسم العميل...", "Search by invoice number or customer name…")} className="w-full ps-10 pe-4 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-jilco-500 outline-none" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
                            </div>
                        </div>
                        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={copy("جدول الفواتير", "Invoices table")}>
                            {archiveError && <p role="alert" className="p-3 text-red-700">{archiveError}</p>}
                            <table className="w-full min-w-[720px] text-sm text-start">
                                <thead className="bg-gray-900 text-white">
                                    <tr>
                                        <th className="p-4 font-black">{copy("رقم الفاتورة", "Invoice number")}</th>
                                        <th className="p-4 font-black">{copy("العميل", "Customer")}</th>
                                        <th className="p-4 font-black">{copy("التاريخ", "Date")}</th>
                                        <th className="p-4 font-black">{copy("تاريخ الاستحقاق", "Due date")}</th>
                                        <th className="p-4 font-black">{copy("الإجمالي", "Total")}</th>
                                        <th className="p-4 font-black">{copy("الحالة", "Status")}</th>
                                        <th className="p-4 text-center font-black">{copy("إجراءات", "Actions")}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {invoices.filter(i => (i.number || '').includes(searchTerm) || (i.customerName || '').includes(searchTerm)).map(inv => (
                                        <tr key={inv.number} className="hover:bg-gray-50 transition-colors">
                                            <td className="p-4 font-mono font-bold text-jilco-900">{inv.number}</td>
                                            <td className="p-4 font-bold">{inv.customerName}</td>
                                            <td className="p-4 font-mono text-xs">{inv.date}</td>
                                            <td className={`p-4 font-mono text-xs ${inv.status === 'cancelled' ? copy('ملغاة', 'Voided') : invoiceOverdue(inv) ? 'font-black text-red-700' : ''}`}>
                                                {inv.dueDate || '—'}{invoiceOverdue(inv) && <span className="ms-2 rounded bg-red-50 px-2 py-1 font-sans">{copy("متأخرة", "Overdue")}</span>}
                                            </td>
                                            <td className="p-4 font-black text-green-700">
                                                {formatInvoiceMoney(calculateInvoiceAmounts(inv.items || [], inv.discountAmount, inv.isTaxInclusive).grandTotal)}
                                            </td>
                                            <td className="p-4">
                                                <span className={`px-2 py-1 rounded text-[10px] font-bold ${invoiceOverdue(inv) ? 'bg-red-100 text-red-700' : inv.status === 'paid' ? 'bg-green-100 text-green-700' : inv.status === 'partial' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>
                                                    {invoiceOverdue(inv) ? (inv.status === 'partial' ? copy("متأخرة جزئياً", "Partially paid and overdue") : copy("متأخرة", "Overdue")) : inv.status === 'paid' ? copy("مدفوعة", "Paid") : inv.status === 'partial' ? copy("مدفوعة جزئياً", "Partially paid") : copy("بانتظار الدفع", "Awaiting payment")}
                                                </span>
                                            </td>
                                            <td className="p-4 flex justify-center gap-2">
                                                <button
                                                    title={copy("معاينة للمشاركة", "Preview to share")}
                                                    onClick={() => openArchivedInvoice(inv)}
                                                    className="p-2 text-green-600 hover:bg-green-50 rounded-full"
                                                >
                                                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" xmlns="http://www.w3.org/2000/svg">
                                                        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
                                                        <path d="M12 0C5.373 0 0 5.373 0 12c0 2.127.558 4.126 1.528 5.858L0 24l6.335-1.658A11.945 11.945 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 01-5.017-1.376l-.36-.214-3.734.979.994-3.634-.235-.374A9.818 9.818 0 1112 21.818z" />
                                                    </svg>
                                                </button>
                                                <button title={copy("معاينة للطباعة", "Preview to print")} onClick={() => openArchivedInvoice(inv)} className="p-2 text-gray-600 hover:bg-gray-50 rounded-full"><Printer size={16} /></button>
                                                {Number(inv.paidAmount || 0) === 0 && inv.status !== 'cancelled' && <button type="button" disabled={voiding} title={copy("إلغاء الفاتورة", "Void invoice")} onClick={() => handleVoidInvoice(inv)} className="p-2 text-red-500 hover:bg-red-50 rounded-full"><X size={16} /></button>}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div ref={editorLayout} lang={language} dir={direction} className="relative flex flex-col lg:flex-row h-full w-full min-w-0 overflow-hidden print:block">
            {viewMode === "archive" && <div className="no-print flex flex-wrap gap-2 bg-white p-3 lg:flex-col">
                    <button type="button" onClick={() => { setViewMode("list"); setArchivedInvoice(null); }} className="rounded border px-3 py-2">{copy("رجوع للأرشيف", "Back to archive")}</button>
                    {currentInvoice.status === "cancelled" && currentInvoice.voidReason && <p className="max-w-xs text-sm text-red-800">{copy("سبب الإلغاء", "Void reason")}<br />{currentInvoice.voidReason}</p>}
                    {currentInvoice.status === "cancelled" && <button type="button" disabled={creatingInvoice} onClick={() => handleCreateNew(currentInvoice)} className="rounded border px-3 py-2">{copy("إنشاء فاتورة بديلة", "Create replacement invoice")}</button>}
                        <button onClick={() => window.print()} className="bg-jilco-900 text-white py-2 rounded-lg font-bold flex items-center justify-center gap-2 hover:bg-jilco-800"><Printer size={18} /> {copy("طباعة", "Print")}</button>
                        <ShareButton
                            language={language}
                            elementId="printable-area"
                            fileName={`${copy("فاتورة", "Invoice")}_${currentInvoice.number}`}
                            documentTitle={`${copy("فاتورة ضريبية رقم", "Tax invoice")} ${currentInvoice.number}`}
                            recipientName={currentInvoice.customerName || ''}
                            documentType="invoice"
                        />
            </div>}
            {viewMode === "editor" && <>
            <div className="no-print flex shrink-0 gap-2 border-b bg-white p-2 lg:hidden" role="group" aria-label={copy("عرض الفاتورة", "Invoice view")}>
                <button type="button" aria-pressed={!previewOpen} onClick={() => setPreviewOpen(false)} className={`flex-1 rounded p-2 font-bold ${!previewOpen ? 'bg-jilco-900 text-white' : 'bg-gray-100'}`}>{copy("تحرير", "Edit")}</button>
                <button type="button" aria-pressed={previewOpen} onClick={() => setPreviewOpen(true)} className={`flex-1 rounded p-2 font-bold ${previewOpen ? 'bg-jilco-900 text-white' : 'bg-gray-100'}`}>{copy("معاينة", "Preview")}</button>
            </div>
            <div ref={editorPanel} className={`${previewOpen ? 'hidden lg:block' : ''} w-full lg:w-[58%] min-h-0 flex-1 lg:flex-none bg-[#f3f6fb] border-e border-slate-200 overflow-y-auto p-3 sm:p-5 no-print z-10`}>
                <div className="rounded-md border border-slate-300 bg-white p-3 shadow-sm">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-black text-[#1b2b5b]">{copy("فاتورة جديدة", "New invoice")}</h2>
                        <span className="text-xs text-slate-500">{copy("الإصدار نهائي: لا تعديل ولا حذف بعده", "Issuing is final")}</span>
                        <span className="ms-auto rounded border border-[#1b2b5b] px-2.5 py-1 text-xs font-black text-[#1b2b5b]" dir="ltr">{currentInvoice.number}</span>
                        <button title={copy("رجوع", "Back")} disabled={savingInvoice} onClick={() => { setPreviewOpen(false); setEditorError(null); setViewMode('list'); }} className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"><ArrowLeft size={17} /></button>
                    </div>
                    <p role="status" className={`mb-3 text-xs ${draftError ? 'text-red-700' : 'text-slate-500'}`}>{draftError ? copy("تعذر حفظ المسودة على هذا الجهاز. احفظ الفاتورة قبل مغادرة الصفحة.", "The draft could not be saved on this device.") : copy("تُحفظ المسودة تلقائيًا على هذا الجهاز. اضغط إصدار نهائي مع QR لاعتمادها.", "Draft auto-saves on this device.")}</p>
                    {errorMessage('save')}
                    <fieldset disabled={savingInvoice} className="min-w-0 space-y-3">
                        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                            <div><label className="mb-1 block text-xs font-bold text-slate-600">{copy("نوع الفاتورة", "Invoice type")}</label>
                                <select className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" value={currentInvoice.type || 'standard'} onChange={e => setCurrentInvoice({ ...currentInvoice, type: e.target.value as InvoiceData['type'] })}>
                                    <option value="standard">{copy("فاتورة ضريبية (منشآت)", "Standard tax invoice")}</option>
                                    <option value="simplified">{copy("فاتورة ضريبية مبسطة (أفراد)", "Simplified tax invoice")}</option>
                                </select></div>
                            <div className="col-span-2 lg:col-span-1"><label htmlFor="invoice-customer" className="mb-1 block text-xs font-bold text-slate-600">{copy("العميل *", "Customer *")}</label>
                                <select id="invoice-customer" {...fieldError('customer')} value={currentInvoice.customerId || ''} onChange={handleCustomerSelect} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]">
                                    <option value="" disabled>{copy("— اختر عميلًا مسجلًا —", "Select a customer")}</option>
                                    {customers.map(c => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                                </select>{errorMessage('customer')}</div>
                            <div><label htmlFor="invoice-date" className="mb-1 block text-xs font-bold text-slate-600">{copy("تاريخ الإصدار", "Issue date")}</label>
                                <input id="invoice-date" {...fieldError('date')} type="date" value={currentInvoice.date} onChange={e => setCurrentInvoice({ ...currentInvoice, date: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" />{errorMessage('date')}</div>
                            <div><label className="mb-1 block text-xs font-bold text-slate-600">{copy("تاريخ التوريد (إن اختلف)", "Supply date")}</label>
                                <input type="date" value={currentInvoice.supplyDate || ''} onChange={e => setCurrentInvoice({ ...currentInvoice, supplyDate: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" /></div>
                            <div><label htmlFor="invoice-due-date" className="mb-1 block text-xs font-bold text-slate-600">{copy("تاريخ الاستحقاق", "Due date")}</label>
                                <input id="invoice-due-date" {...fieldError('due-date')} type="date" min={currentInvoice.date} value={currentInvoice.dueDate || ''} onChange={e => setCurrentInvoice({ ...currentInvoice, dueDate: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" />{errorMessage('due-date')}</div>
                            <div><label className="mb-1 block text-xs font-bold text-slate-600">{copy("مرجع طلب الشراء PO", "PO reference")}</label>
                                <input value={currentInvoice.poRef || ''} onChange={e => setCurrentInvoice({ ...currentInvoice, poRef: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" /></div>
                            <div><label className="mb-1 block text-xs font-bold text-slate-600">{copy("مرجع عرض السعر", "Quote reference")}</label>
                                <input value={currentInvoice.quoteRef || ''} onChange={e => setCurrentInvoice({ ...currentInvoice, quoteRef: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" /></div>
                            <label className="flex cursor-pointer items-center gap-2 self-end rounded border border-slate-300 bg-white px-2 py-2 text-[13px] font-bold">
                                <input type="checkbox" checked={currentInvoice.isTaxInclusive ?? false} onChange={e => setCurrentInvoice({ ...currentInvoice, isTaxInclusive: e.target.checked })} className="h-4 w-4 accent-[#087474]" />
                                <span>{copy("الأسعار شاملة الضريبة 15%", "Prices include 15% VAT")}</span>
                            </label>
                        </div>

                        {(availableQuotes.length > 0 || contracts.length > 0 || tickets.length > 0) && (
                            <div className="flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-slate-50 p-2">
                                <span className="flex items-center gap-1 text-xs font-black text-[#1b2b5b]"><Wrench size={14} /> {copy("استيراد بنود", "Import items")}</span>
                                {availableQuotes.map(q => (
                                    <button key={q.id} type="button" onClick={() => handleImportQuote(q)} className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold hover:bg-slate-50">
                                        {copy("عرض سعر", "Quote")} {q.details.number}
                                    </button>
                                ))}
                                <select aria-label={copy("استيراد من عقد صيانة", "Import from contract")} className="min-w-44 flex-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" value="" onChange={(e) => {
                                    const contract = contracts.find(c => c.id === e.target.value);
                                    if (!contract) return;
                                    const customer = customers.find(c => c.id === contract.customerId);
                                    setCurrentInvoice(prev => ({ ...prev,
                                        customerId: customer?.id || prev.customerId,
                                        customerName: customer?.fullName || prev.customerName,
                                        customerVatNumber: customer?.vatNumber || prev.customerVatNumber,
                                        customerAddress: customer?.address || prev.customerAddress,
                                        customerPhone: customer?.phone || prev.customerPhone,
                                        quoteRef: prev.quoteRef || contract.number,
                                        items: [{ ...emptyItem(), description: `عقد صيانة مصعد دورية رقم ${contract.number}`, details: `صيانة مصعد لعدد ${contract.visitsPerYear} زيارات - تاريخ التغطية: ${contract.startDate} إلى ${contract.endDate}`, quantity: 1, unit: 'عقد', unitPrice: contract.amount, total: contract.amount }],
                                    }));
                                }}>
                                    <option value="">{copy("— من عقد صيانة —", "From a contract")}</option>
                                    {contracts.map(c => <option key={c.id} value={c.id}>عقد {c.number} ({customers.find(cust => cust.id === c.customerId)?.fullName})</option>)}
                                </select>
                                <select aria-label={copy("استيراد من تذكرة أعطال", "Import from ticket")} className="min-w-44 flex-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" value="" onChange={(e) => {
                                    const ticket = tickets.find(t => t.id === e.target.value);
                                    if (!ticket) return;
                                    const customer = customers.find(c => c.id === ticket.customerId);
                                    setCurrentInvoice(prev => ({ ...prev,
                                        customerId: customer?.id || prev.customerId,
                                        customerName: customer?.fullName || prev.customerName,
                                        customerVatNumber: customer?.vatNumber || prev.customerVatNumber,
                                        customerAddress: customer?.address || prev.customerAddress,
                                        customerPhone: customer?.phone || prev.customerPhone,
                                        items: [{ ...emptyItem(), description: `فاتورة إصلاح / تذكرة صيانة رقم ${ticket.number}`, details: ticket.description || 'أجور الإصلاح وقطع الغيار', quantity: 1, unit: 'خدمة', unitPrice: 0, total: 0 }],
                                    }));
                                }}>
                                    <option value="">{copy("— من تذكرة أعطال —", "From a ticket")}</option>
                                    {tickets.map(t => <option key={t.id} value={t.id}>تذكرة {t.number} ({customers.find(cust => cust.id === t.customerId)?.fullName})</option>)}
                                </select>
                            </div>
                        )}

                        <div>
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[920px] border-collapse text-[13px]">
                                    <thead><tr className="bg-[#1b2b5b] text-white">
                                        {[copy("الوصف *", "Description *"), copy("الكمية", "Qty"), copy("الوحدة", "Unit"), copy("سعر الوحدة", "Unit price"), copy("خصم البند", "Line discount"), copy("قبل الضريبة", "Ex. VAT"), copy("مبلغ الضريبة", "VAT"), copy("الإجمالي", "Total"), ''].map((h, i) =>
                                            <th key={i} className="border border-slate-400 px-2 py-1.5 text-start font-bold">{h}</th>)}
                                    </tr></thead>
                                    <tbody>
                                        {(currentInvoice.items || []).map((item, index) => {
                                            const line = calculateInvoiceLine(item, currentInvoice.isTaxInclusive);
                                            const updateItem = (patch: Partial<QuoteItem>) => setCurrentInvoice(prev => ({
                                                ...prev,
                                                items: (prev.items || []).map((it, i) => i === index ? { ...it, ...patch } : it),
                                            }));
                                            return (
                                                <tr key={item.id || index} id={"invoice-item-" + index} tabIndex={-1} {...fieldError("item-" + index)}>
                                                    <td className="min-w-56 border border-slate-300 p-1">
                                                        <input id={index === 0 ? "invoice-description" : undefined} value={item.description} onChange={e => updateItem({ description: e.target.value })} placeholder={copy("وصف السلعة أو الخدمة", "Description")} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" />
                                                        <input value={item.details || ''} onChange={e => updateItem({ details: e.target.value })} placeholder={copy("تفاصيل إضافية (اختياري)", "Extra details")} className="mt-1 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600" />
                                                        {index === 0 && errorMessage('description')}{errorMessage("item-" + index)}
                                                    </td>
                                                    <td className="w-20 border border-slate-300 p-1"><input type="number" min="0.01" step="any" value={item.quantity} onChange={e => updateItem({ quantity: parseFloat(e.target.value) || 0 })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" dir="ltr" /></td>
                                                    <td className="w-20 border border-slate-300 p-1"><input value={item.unit || ''} onChange={e => updateItem({ unit: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" /></td>
                                                    <td className="w-28 border border-slate-300 p-1"><input type="number" min="0" step="any" value={item.unitPrice} onChange={e => updateItem({ unitPrice: parseFloat(e.target.value) || 0 })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" dir="ltr" /></td>
                                                    <td className="w-24 border border-slate-300 p-1"><input type="number" min="0" step="any" value={item.discount || 0} onChange={e => updateItem({ discount: parseFloat(e.target.value) || 0 })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" dir="ltr" /></td>
                                                    <td className="border border-slate-300 px-2 py-1.5" dir="ltr">{formatInvoiceMoney(line.taxable)}</td>
                                                    <td className="border border-slate-300 px-2 py-1.5" dir="ltr">{formatInvoiceMoney(line.taxAmount)}</td>
                                                    <td className="border border-slate-300 px-2 py-1.5 font-black" dir="ltr">{formatInvoiceMoney(line.total)}</td>
                                                    <td className="border border-slate-300 p-1 text-center">
                                                        <button type="button" title={copy("حذف البند", "Remove item")} disabled={(currentInvoice.items || []).length === 1}
                                                            onClick={() => setCurrentInvoice(prev => ({ ...prev, items: (prev.items || []).filter((_, i) => i !== index) }))}
                                                            className="text-red-600 disabled:text-slate-300"><Trash2 size={15} /></button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-2">
                                <button type="button" onClick={() => setCurrentInvoice(prev => ({ ...prev, items: [...(prev.items || []), emptyItem()] }))}
                                    className="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-bold text-slate-700 hover:bg-slate-50"><Plus size={14} /> {copy("إضافة بند", "Add item")}</button>
                            </div>
                            <div className="mt-3 flex justify-end">
                                <table className="text-[13px]"><tbody>
                                    <tr><td className="px-3 py-1 text-slate-600">{copy("المجموع قبل الخصم", "Subtotal")}</td><td className="px-3 py-1 font-bold" dir="ltr">{formatInvoiceMoney(grossSubtotal)}</td></tr>
                                    <tr><td className="px-3 py-1 text-slate-600">{copy("خصم إجمالي إضافي", "Extra discount")}</td>
                                        <td className="px-3 py-1"><input type="number" min="0" step="any" value={currentInvoice.discountAmount || 0} onChange={e => setCurrentInvoice({ ...currentInvoice, discountAmount: parseFloat(e.target.value) || 0 })} className="w-28 rounded border border-slate-300 bg-white px-2 py-1 text-[13px]" dir="ltr" /></td></tr>
                                    <tr><td className="px-3 py-1 text-slate-600">{copy("إجمالي الخصم", "Total discount")}</td><td className="px-3 py-1" dir="ltr">{formatInvoiceMoney(totalDiscount)}</td></tr>
                                    <tr><td className="px-3 py-1 text-slate-600">{copy("الخاضع للضريبة", "Taxable")}</td><td className="px-3 py-1" dir="ltr">{formatInvoiceMoney(baseAmount)}</td></tr>
                                    <tr><td className="px-3 py-1 text-slate-600">{copy("ضريبة القيمة المضافة", "VAT")}</td><td className="px-3 py-1" dir="ltr">{formatInvoiceMoney(tax)}</td></tr>
                                    <tr className="border-t-2 border-[#087474]"><td className="px-3 py-1.5 font-black">{copy("الإجمالي شامل الضريبة", "Total incl. VAT")}</td>
                                        <td className="px-3 py-1.5 text-base font-black" dir="ltr">{formatInvoiceMoney(grandTotal)} {copy("ر.س", "SAR")}</td></tr>
                                </tbody></table>
                            </div>
                        </div>

                        <div><label className="mb-1 block text-xs font-bold text-slate-600">{copy("ملاحظات", "Notes")}</label>
                            <textarea rows={2} value={currentInvoice.notes || ''} onChange={e => setCurrentInvoice({ ...currentInvoice, notes: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-[13px]" /></div>

                        <div className="flex flex-wrap gap-2">
                            <button id="invoice-save" type="button" onClick={handleSaveInvoice} disabled={savingInvoice}
                                className="flex items-center gap-1.5 rounded border border-[#087474] bg-[#087474] px-4 py-2 text-[13px] font-black text-white hover:bg-[#065f5f] disabled:cursor-wait disabled:opacity-60">
                                <Save size={15} /> {savingInvoice ? copy("جارٍ الإصدار…", "Issuing…") : copy("إصدار نهائي مع QR", "Issue with QR")}
                            </button>
                            <button type="button" disabled={savingInvoice} onClick={() => { setPreviewOpen(false); setViewMode('list'); }}
                                className="rounded border border-slate-300 bg-white px-4 py-2 text-[13px] font-bold text-slate-700 hover:bg-slate-50">{copy("حفظ كمسودة", "Save draft")}</button>
                            <button type="button" disabled={savingInvoice} onClick={() => { setPreviewOpen(false); setEditorError(null); setViewMode('list'); }}
                                className="rounded border border-slate-300 bg-white px-4 py-2 text-[13px] font-bold text-slate-700 hover:bg-slate-50">{copy("إلغاء", "Cancel")}</button>
                        </div>
                    </fieldset>
                </div>
            </div>
            </>}

            {/* Invoice Preview View */}
            <div className={`${previewOpen ? 'relative' : 'absolute [inset-inline-start:100%] lg:static'} flex-1 min-h-0 min-w-0 bg-gray-200 p-3 lg:p-8 overflow-auto print:static print:p-0 print:bg-white print:overflow-visible print:block`}>
                <div id="printable-area" lang="ar" dir="rtl" style={{ '--invoice-preview-scale': previewOpen ? previewScale : 1 } as React.CSSProperties} className="invoice-print-document relative mx-auto flex min-h-[297mm] w-[210mm] flex-col bg-white p-[14mm] text-[#1b2b5b] shadow-2xl [zoom:var(--invoice-preview-scale)] lg:[zoom:1] print:w-full print:shadow-none print:[zoom:1]">
                    {currentInvoice.status === 'cancelled' && <div className="mb-3 border border-red-200 bg-red-50 p-2 text-center font-bold text-red-900">فاتورة ملغاة{currentInvoice.voidReason ? ` — ${currentInvoice.voidReason}` : ''}</div>}
                    {viewMode === "editor" && <div className="mb-3 border border-amber-200 bg-amber-50 p-2 text-center font-bold text-amber-900">مسودة غير صادرة</div>}
                    <header className="flex items-start justify-between pb-3">
                        {config.logo
                            ? <img src={config.logo} alt="جيلكو للمصاعد" className="h-16 object-contain" />
                            : <div dir="ltr" className="leading-none"><div className="text-[34px] font-black tracking-[0.18em] text-[#1b2b5b]">JEELCO</div><div className="mt-1.5 text-[10px] font-bold tracking-[0.55em] text-[#087474]">ELEVATORS</div></div>}
                        <div className="text-left text-[11px] leading-5 text-slate-700">
                            <div className="text-[13px] font-black text-[#1b2b5b]">{config.headerTitle}</div>
                            <div dir="ltr" className="text-slate-600">{config.headerSubtitle}</div>
                            <div>{config.footerText}</div>
                            <div>الرقم الضريبي: <span dir="ltr">{config.taxNumber}</span>{config.commercialRegistration && <> | السجل التجاري: <span dir="ltr">{config.commercialRegistration}</span></>}</div>
                            <div><span dir="ltr">{config.contactPhone}</span> {config.contactEmail && <span dir="ltr">{config.contactEmail}</span>}</div>
                            {config.website && <div dir="ltr">{config.website}</div>}
                        </div>
                    </header>
                    <div className="relative border-b-[2.5px] border-[#087474]"><span className="absolute -bottom-px right-0 h-3.5 w-3.5 bg-[#087474]" /></div>
                    <div className="mt-2.5 flex items-center justify-between">
                        <div>
                            <h1 className="text-[20px] font-black text-[#1b2b5b]">{currentInvoice.type === 'simplified' ? 'فاتورة ضريبية مبسطة' : 'فاتورة ضريبية'}</h1>
                            <p className="text-[10px] font-bold text-slate-500">{currentInvoice.type === 'simplified' ? 'Simplified Tax Invoice' : 'Tax Invoice'}</p>
                        </div>
                        <div dir="ltr" className="rounded-md border border-[#1b2b5b] px-3 py-1 text-[13px] font-black">{currentInvoice.number}</div>
                    </div>

                    <div className="mb-3 mt-3 grid grid-cols-2 gap-3 text-[12px]">
                        <div className="rounded border border-slate-300 p-2">
                            <div className="mb-1 font-extrabold text-[#087474]">المشتري</div>
                            <div className="font-bold">{currentInvoice.customerName || 'عميل نقدي'}</div>
                            {currentInvoice.customerAddress && <div>{currentInvoice.customerAddress}</div>}
                            {currentInvoice.customerVatNumber && <div>الرقم الضريبي: <span dir="ltr">{currentInvoice.customerVatNumber}</span></div>}
                            {currentInvoice.customerPhone && <div dir="ltr" className="text-right">{currentInvoice.customerPhone}</div>}
                        </div>
                        <div className="rounded border border-slate-300 p-2">
                            <div>تاريخ الإصدار: <span dir="ltr" className="font-bold">{currentInvoice.date}</span>
                                {currentInvoice.issuedAt && <> الوقت: <span dir="ltr">{new Date(currentInvoice.issuedAt).toLocaleTimeString('ar-SA', { timeZone: 'Asia/Riyadh' })}</span></>}</div>
                            {currentInvoice.supplyDate && <div>تاريخ التوريد: <span dir="ltr">{currentInvoice.supplyDate}</span></div>}
                            {currentInvoice.dueDate && <div>تاريخ الاستحقاق: <span dir="ltr">{currentInvoice.dueDate}</span></div>}
                            {currentInvoice.poRef && <div>مرجع طلب الشراء: {currentInvoice.poRef}</div>}
                            {currentInvoice.quoteRef && <div>مرجع عرض السعر: {currentInvoice.quoteRef}</div>}
                            <div>حالة الفاتورة: <b>{currentInvoice.status === 'cancelled' ? 'ملغاة' : invoiceOverdue(currentInvoice) ? 'متأخرة عن السداد' : currentInvoice.status === 'paid' ? 'مدفوعة' : currentInvoice.status === 'partial' ? 'مدفوعة جزئياً' : 'بانتظار الدفع'}</b></div>
                        </div>
                    </div>

                    <table className="w-full border-collapse border border-slate-400 text-[12px]">
                        <thead><tr className="bg-[#1b2b5b] text-white">
                            {['#', 'الوصف', 'الكمية', 'الوحدة', 'سعر الوحدة', 'الخصم', 'قبل الضريبة', 'نسبة الضريبة', 'مبلغ الضريبة', 'الإجمالي'].map(h =>
                                <th key={h} className="border border-slate-400 px-1.5 py-1 text-right font-bold">{h}</th>)}
                        </tr></thead>
                        <tbody>
                            {(currentInvoice.items || []).filter(item => item.description.trim()).length === 0 && (
                                <tr><td colSpan={10} className="border border-slate-300 px-1.5 py-3 text-center font-bold text-slate-400">لا توجد بنود مضافة</td></tr>
                            )}
                            {(currentInvoice.items || []).filter(item => item.description.trim()).map((item, idx) => {
                                const line = calculateInvoiceLine(item, currentInvoice.isTaxInclusive);
                                return (
                                    <tr key={item.id || idx}>
                                        <td className="border border-slate-300 px-1.5 py-1">{idx + 1}</td>
                                        <td className="border border-slate-300 px-1.5 py-1"><b>{item.description}</b>
                                            {item.details?.trim() && <span className="block whitespace-pre-line text-[10px] text-slate-500">{item.details}</span>}</td>
                                        <td className="border border-slate-300 px-1.5 py-1" dir="ltr">{item.quantity}</td>
                                        <td className="border border-slate-300 px-1.5 py-1">{item.unit || 'خدمة'}</td>
                                        <td className="border border-slate-300 px-1.5 py-1" dir="ltr">{formatInvoiceMoney(item.unitPrice)}</td>
                                        <td className="border border-slate-300 px-1.5 py-1" dir="ltr">{formatInvoiceMoney(line.discount)}</td>
                                        <td className="border border-slate-300 px-1.5 py-1" dir="ltr">{formatInvoiceMoney(line.taxable)}</td>
                                        <td className="border border-slate-300 px-1.5 py-1" dir="ltr">15%</td>
                                        <td className="border border-slate-300 px-1.5 py-1" dir="ltr">{formatInvoiceMoney(line.taxAmount)}</td>
                                        <td className="border border-slate-300 px-1.5 py-1 font-bold" dir="ltr">{formatInvoiceMoney(line.total)}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>

                    <div className="mt-3 flex items-start justify-between gap-4">
                        <div className="flex-1 text-[12px]">
                            <div className="font-bold">المبلغ كتابة: {amountInArabicWords(grandTotal)}</div>
                            {(config.bankAccounts || []).some(bank => bank.bankName?.trim()) && (
                                <div className="mt-2 rounded border border-slate-300 p-2">
                                    <div className="font-bold text-[#087474]">بيانات التحويل البنكي</div>
                                    {(config.bankAccounts || []).filter(bank => bank.bankName?.trim()).map(bank => (
                                        <div key={bank.id}>
                                            <div>{bank.bankName} — {config.headerTitle}</div>
                                            {bank.accountNumber && <div>رقم الحساب: <span dir="ltr">{bank.accountNumber}</span></div>}
                                            {bank.iban && <div>الآيبان: <span dir="ltr">{bank.iban}</span></div>}
                                        </div>
                                    ))}
                                </div>
                            )}
                            <div className="mt-2 text-slate-600">المبلغ المسدد: <b dir="ltr">{formatInvoiceMoney(currentInvoice.paidAmount || 0)}</b> ر.س · المتبقي: <b dir="ltr">{formatInvoiceMoney(Math.max(0, grandTotal - (Number(currentInvoice.paidAmount) || 0)))}</b> ر.س</div>
                            {currentInvoice.notes && <div className="mt-2">ملاحظات: {currentInvoice.notes}</div>}
                        </div>
                        <table className="border-collapse text-[13px]"><tbody>
                            <tr><td className="border border-slate-300 px-3 py-1">المجموع قبل الخصم</td><td className="border border-slate-300 px-3 py-1" dir="ltr">{formatInvoiceMoney(grossSubtotal)}</td></tr>
                            <tr><td className="border border-slate-300 px-3 py-1">إجمالي الخصم</td><td className="border border-slate-300 px-3 py-1" dir="ltr">{formatInvoiceMoney(totalDiscount)}</td></tr>
                            <tr><td className="border border-slate-300 px-3 py-1">الخاضع للضريبة</td><td className="border border-slate-300 px-3 py-1" dir="ltr">{formatInvoiceMoney(baseAmount)}</td></tr>
                            <tr><td className="border border-slate-300 px-3 py-1">ضريبة القيمة المضافة</td><td className="border border-slate-300 px-3 py-1" dir="ltr">{formatInvoiceMoney(tax)}</td></tr>
                            <tr className="bg-[#087474] font-black text-white"><td className="border border-[#087474] px-3 py-1.5">الإجمالي شامل الضريبة (ر.س)</td><td className="border border-slate-400 px-3 py-1.5" dir="ltr">{formatInvoiceMoney(grandTotal)}</td></tr>
                        </tbody></table>
                        <div className="text-center">
                            {qrImage && <img src={qrImage} width={130} height={130} alt="رمز QR" />}
                            <div className="mt-1 text-[10px] text-slate-500">رمز الاستجابة السريعة</div>
                        </div>
                    </div>

                    {config.stamp && viewMode !== 'editor' && (
                        <div className="ms-2 mt-1 flex justify-start">
                            <img src={config.stamp} alt="ختم الشركة" className="h-[38mm] w-[38mm] object-contain opacity-90 mix-blend-multiply" style={{ transform: 'rotate(-4deg)' }} />
                        </div>
                    )}

                    <footer className="mt-auto flex items-center justify-between border-t-2 border-[#087474] pt-2 text-[10px] text-slate-600">
                        <div><b className="text-[#1b2b5b]">جيلكو للمصاعد</b> — {config.footerText}</div>
                        <div className="font-extrabold text-[#087474]">حلول هندسية للمصاعد مصممة لمشروعك</div>
                        <div dir="ltr">{config.contactPhone}{config.website ? ` · ${config.website}` : ''}</div>
                    </footer>
                </div>
            </div>
        </div>
    );
};
