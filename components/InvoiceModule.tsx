import React, { useState, useEffect, useMemo, useRef } from 'react';
import { printDocument } from '../lib/pdfShareService';
import {
  ArrowLeft, Download, Eye, FileText, Plus, Printer, Save, Search, Share2,
  Trash2, Wrench, X,
} from 'lucide-react';
import { InvoiceData, QuoteItem, CompanyConfig, SupplierProduct, QuoteDetails, TaxNoteData } from '../types';
import { ShareButton } from './ShareButton';
import {
  VoucherBadge, voucherBtnClass, voucherBtnNavyClass, voucherBtnPrimaryClass,
  voucherFontStyle, voucherIconBtnClass, voucherInputClass, voucherLabelClass,
  voucherSectionClass, voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from './VoucherPrint.tsx';
import { fetchAllKeysetPages } from '../lib/syncGuards.mjs';
import { useConfirm } from './AppFeedback.tsx';
import { ListPager, pageSlice } from './PagedList.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { loggerService } from '../services/loggerService.ts';
import { useSales } from '../contexts/SalesContext.tsx';
import { useMaintenance } from '../contexts/MaintenanceContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { useLanguage } from '../contexts/LanguageContext';
import { useData } from '../contexts/DataContext.tsx';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { supabase } from '../services/supabaseClient';
import { invoiceDraftKey, readInvoiceDraft, writeInvoiceDraft } from '../lib/invoiceDrafts.mjs';
import {
  allocateInvoiceLineTaxes, amountInArabicWords, calculateInvoiceAmounts, calculateInvoiceLine,
  formatInvoiceMoney, zatcaQrText,
} from '../lib/invoiceCalculations.mjs';
import {
  TAX_NOTES_COLLECTION, adjustedInvoiceAmounts, calculateTaxNoteAmounts,
  derivedInvoiceStatus, issuedNotesForInvoice, nextTaxNoteNumber,
  validateTaxNoteAgainstInvoice,
} from '../lib/taxNotes.mjs';
import qrcode from 'qrcode-generator';
import {
  ChangeRequestModal, DocumentPermissionStrip, MyChangeRequests,
  type ChangeAction,
} from './ChangeRequests.tsx';

// Business dates follow Asia/Riyadh regardless of the device timezone, so
// 00:00-03:00 in Riyadh never dates a document with yesterday (UTC).
const localDateString = (date = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);
const dateAfterDays = (days: number) => {
  const date = new Date(`${localDateString()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const emptyItem = (): QuoteItem => ({
  id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  description: '', details: '', quantity: 1, unit: 'خدمة', unitPrice: 0, discount: 0, total: 0,
});
const money = (value: number) => formatInvoiceMoney(value || 0);
const moneyShort = (value: number) => Math.round(value || 0).toLocaleString('en-US');

const INITIAL_CONFIG: CompanyConfig = {
  logo: null,
  stamp: null,
  headerTitle: 'شركة الجيل الحديث للأمن والسلامة',
  headerSubtitle: 'AL JEEL AL HADEETH CO. FOR SECURITY & SAFETY',
  taxNumber: '311834758800003',
  commercialRegistration: '1010925780',
  website: 'jeelcoelevator.com',
  footerText: 'الرياض — مبنى كريستال بلازا، مكتب 7',
  contactPhone: '0573120456',
  contactEmail: 'info@jelco.com.sa',
  bankAccounts: [],
};

interface SavedQuote { id: string; details: QuoteDetails; items: QuoteItem[] }
type ViewMode = 'list' | 'editor' | 'archive' | 'note-editor' | 'note-archive';
type ListTab = 'all' | 'pending' | 'partial' | 'paid' | 'overdue' | 'cancelled' | 'notes';

const STATUS_META: Record<string, { label: string; tone: 'ok' | 'draft' | 'out' | 'neutral' | 'in' }> = {
  pending: { label: 'بانتظار الدفع', tone: 'draft' },
  partial: { label: 'مدفوعة جزئيًا', tone: 'in' },
  paid: { label: 'مدفوعة', tone: 'ok' },
  overdue: { label: 'متأخرة', tone: 'out' },
  cancelled: { label: 'ملغاة', tone: 'neutral' },
};
const NOTE_REASONS = [
  'تصحيح سعر بند',
  'إرجاع سلعة / إلغاء خدمة',
  'خصم لاحق متفق عليه',
  'خطأ في الكمية',
  'خدمة أو سلعة إضافية',
  'تصحيح خطأ في الفاتورة الأصلية',
];

export const InvoiceModule: React.FC = () => {
  const confirmAction = useConfirm();
  const { language, direction } = useLanguage();
  const copy = (ar: string, en: string) => language === 'en' ? en : ar;
  const { config: companyConfig } = useData();
  const { user: cloudUser } = useSupabaseAuth();
  const draftKey = invoiceDraftKey(cloudUser?.company_id, cloudUser?.id);
  const migrationKey = `jilco_invoice_migration_done::${cloudUser?.company_id || ''}::${cloudUser?.id || ''}`;
  const [restoredDraft] = useState<(InvoiceData & { pendingItem?: QuoteItem }) | null>(
    () => readInvoiceDraft(localStorage, draftKey),
  );
  const [hasDraft, setHasDraft] = useState(Boolean(restoredDraft));
  const [draftError, setDraftError] = useState(false);
  const [editorError, setEditorError] = useState<{ field: string; message: string } | null>(null);
  const editorPanel = useRef<HTMLDivElement>(null);
  const { currentUser, hasPermission } = useAuth();
  const canCreateInvoices = hasPermission('create_invoices');
  const canEditInvoices = hasPermission('edit_invoices');
  const canDeleteInvoices = hasPermission('delete_invoices');
  const [changeRequest, setChangeRequest] = useState<
    { legacyId: string; number?: string; action: ChangeAction } | null>(null);
  const {
    invoices, customers, quotes: savedQuotes, taxNotes, setInvoices,
    saveSalesRecord, deleteSalesRecord, voidInvoiceRecord, reserveInvoiceNumber,
  } = useSales();
  const { contracts, tickets } = useMaintenance();
  const { projects: projectRecords } = useProject();
  const projectOptions = (projectRecords || []).map((record: any) => {
    const project = record?.data && typeof record.data === 'object' ? { ...record.data, id: record.id || record.data.id } : record;
    return project?.id ? project : null;
  }).filter(Boolean);

  const [viewMode, setViewMode] = useState<ViewMode>(restoredDraft ? 'editor' : 'list');
  const [listTab, setListTab] = useState<ListTab>('all');
  const [listPage, setListPage] = useState(1);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const creatingInvoiceRef = useRef(false);
  const [savingInvoice, setSavingInvoice] = useState(false);
  const savingInvoiceRef = useRef(false);
  const [savingNote, setSavingNote] = useState(false);
  const savingNoteRef = useRef(false);
  const [migrationDone, setMigrationDone] = useState(() => {
    try { return localStorage.getItem(migrationKey) === '1'; } catch { return false; }
  });
  const [productsDb] = useState<SupplierProduct[]>([]);
  void productsDb;
  const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
  useEffect(() => {
    if (companyConfig) setConfig({ ...INITIAL_CONFIG, ...companyConfig });
  }, [companyConfig]);
  useEffect(() => {
    try { setMigrationDone(localStorage.getItem(migrationKey) === '1'); } catch { /* keep state */ }
  }, [migrationKey]);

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
      number: `INV-${localDateString().slice(0, 4)}-001`,
      date: localDateString(),
      supplyDate: localDateString(),
      dueDate: dateAfterDays(15),
      customerName: '',
      customerVatNumber: '',
      items: [emptyItem()],
      status: 'pending',
      discountAmount: 0,
      isTaxInclusive: false,
      type: 'standard',
    };
  });
  const [availableQuotes, setAvailableQuotes] = useState<SavedQuote[]>([]);
  const [currentNote, setCurrentNote] = useState<TaxNoteData | null>(null);
  const [noteSnapshot, setNoteSnapshot] = useState('');
  const [noteError, setNoteError] = useState('');

  const allTaxNotes = (taxNotes || []) as TaxNoteData[];
  const currentInvoice: InvoiceData = (archivedInvoice && invoices.find((invoice: InvoiceData) => invoice.number === archivedInvoice.number))
    || archivedInvoice || draftInvoice;
  const today = localDateString();
  // The database paid_amount already includes opening_paid_amount, so the
  // historical part must not be added a second time here.
  const adjustedOf = (invoice: InvoiceData, notes: TaxNoteData[] = allTaxNotes) =>
    adjustedInvoiceAmounts({ ...invoice, openingPaidAmount: 0 }, notes);
  const statusOf = (invoice: InvoiceData) =>
    derivedInvoiceStatus({ ...invoice, openingPaidAmount: 0 }, allTaxNotes, today);

  // Document fields (type/supply date/PO/notes/address/phone/QR) live in
  // invoice columns; merge them back after a cloud reload dropped them.
  const mergedFieldNumbers = useRef('');
  useEffect(() => {
    const missing = invoices.filter((invoice: InvoiceData) => !invoice.type)
      .map((invoice: InvoiceData) => invoice.number).join('|');
    if (!missing || missing === mergedFieldNumbers.current) return;
    mergedFieldNumbers.current = missing;
    let cancelled = false;
    void fetchAllKeysetPages(async (cursor, pageSize) => {
        let query = supabase.from('invoices')
          .select('id,legacy_id,number,invoice_type,supply_date,po_ref,notes,customer_address,customer_phone,issued_at,qr_text')
          .order('id', { ascending: true }).limit(pageSize);
        if (cursor !== undefined) query = query.gt('id', cursor);
        const { data, error } = await query;
        if (error) throw error;
        return data || [];
      }, { cursorOf: (row: any) => row.id })
      .then((data) => {
        if (cancelled || !data?.length) return;
        const byNumber = new Map(data.map((row: any) => [row.number, row]));
        setInvoices((prev: InvoiceData[]) => prev.map(invoice => {
          const row: any = byNumber.get(invoice.number);
          if (!row) return invoice;
          return {
            ...invoice,
            type: row.invoice_type || invoice.type || 'standard',
            supplyDate: row.supply_date || invoice.supplyDate,
            poRef: row.po_ref || invoice.poRef || '',
            notes: row.notes ?? invoice.notes ?? '',
            customerAddress: row.customer_address || invoice.customerAddress || '',
            customerPhone: row.customer_phone || invoice.customerPhone || '',
            issuedAt: row.issued_at || invoice.issuedAt,
            qrText: row.qr_text || invoice.qrText,
          };
        }));
      })
      .catch(() => { /* merge fields stay as loaded; next open retries */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices]);

  // Ctrl+P must not print an unissued draft preview.
  useEffect(() => {
    const blockDraftPrint = (event: KeyboardEvent) => {
      const draftOpen = viewMode === 'editor'
        || (viewMode === 'note-editor' && currentNote?.status !== 'issued');
      if (draftOpen && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        alert(copy('أصدر المستند أولًا؛ لا تُطبع المسودة.', 'Issue the document first; drafts do not print.'));
      }
    };
    window.addEventListener('keydown', blockDraftPrint);
    return () => window.removeEventListener('keydown', blockDraftPrint);
  });

  const showEditorError = (field: string, message: string) => {
    setEditorError({ field, message });
    requestAnimationFrame(() => editorPanel.current?.querySelector<HTMLElement>(`#invoice-${field}`)?.focus());
  };
  const fieldError = (field: string) => ({
    'aria-invalid': editorError?.field === field || undefined,
    'aria-describedby': editorError?.field === field ? `invoice-error-${field}` : undefined,
  });
  const errorMessage = (field: string) => editorError?.field === field && (
    <p id={`invoice-error-${field}`} role="alert" className="mt-2 text-sm font-bold text-red-700">{editorError.message}</p>
  );

  const openArchivedInvoice = (invoice: InvoiceData) => {
    setArchivedInvoice(invoice);
    setViewMode('archive');
  };

  useEffect(() => {
    if (viewMode !== 'editor') return;
    const saved = writeInvoiceDraft(localStorage, draftKey, draftInvoice);
    setDraftError(!saved);
    if (saved) setHasDraft(true);
  }, [draftInvoice, viewMode, draftKey]);

  // DataContext config is authoritative (resolved logo/stamp); the
  // legacy cache can hold expired signed URLs and must not override it.

  const handleCreateNew = async (source?: InvoiceData) => {
    if (hasDraft && !(await confirmAction({
      title: copy('استبدال مسودة الفاتورة المحفوظة', 'Replace the saved invoice draft'),
      message: copy('توجد مسودة فاتورة محفوظة ستُستبدل بفاتورة جديدة.', 'A saved invoice draft will be replaced with a new invoice.'),
      confirmLabel: copy('استبدال المسودة', 'Replace draft'),
      cancelLabel: copy('إلغاء', 'Cancel'),
      danger: true,
    }))) return;
    if (creatingInvoiceRef.current) return;
    creatingInvoiceRef.current = true;
    setCreatingInvoice(true);
    try {
      const number = await reserveInvoiceNumber(Number(localDateString().slice(0, 4)));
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
        isTaxInclusive: source?.isTaxInclusive ?? false,
        type: source?.type || 'standard',
        poRef: source?.poRef || '',
        quoteRef: source?.quoteRef || '',
        quoteId: source?.status === 'cancelled' ? undefined : source?.quoteId,
        projectId: source?.projectId,
        projectName: source?.projectName || '',
        notes: source?.notes || '',
      });
      setAvailableQuotes([]);
      setArchivedInvoice(null);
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
    if (invoices.some((invoice: InvoiceData) => invoice.number === currentInvoice.number)) {
      return showEditorError('save', copy('هذا الرقم يعود لفاتورة محفوظة. ابدأ فاتورة جديدة للتصحيح.', 'This number belongs to a saved invoice. Start a new invoice to make a correction.'));
    }
    if (!currentInvoice.customerName) return showEditorError('customer', copy('يرجى اختيار العميل', 'Select a customer.'));
    if (!currentInvoice.customerId || !customers.some((c: any) => c.id === currentInvoice.customerId)) {
      return showEditorError('customer', copy('اختر عميلًا مسجلًا قبل الإصدار.', 'Select a registered customer before issuing.'));
    }
    if ((currentInvoice.type || 'standard') === 'standard'
      && !String(currentInvoice.customerVatNumber || '').trim()) {
      return showEditorError('customer', copy('الفاتورة الضريبية للمنشآت تتطلب الرقم الضريبي للعميل.', 'A standard tax invoice requires the customer VAT number.'));
    }
    if (currentInvoice.quoteId && invoices.some((invoice: InvoiceData) =>
      invoice.quoteId === currentInvoice.quoteId && invoice.number !== currentInvoice.number)) {
      return showEditorError('save', copy('هذا العرض حُوّل مسبقًا إلى فاتورة؛ لا تُصدر فاتورة ثانية منه.', 'This quote was already invoiced; do not issue a second invoice from it.'));
    }
    const enteredItems = (currentInvoice.items || []).filter(item => item.description.trim() || Number(item.unitPrice) > 0 || Number(item.discount) > 0);
    if (!enteredItems.length) return showEditorError('description', copy('يرجى إضافة بند واحد على الأقل', 'Add at least one item.'));
    if (enteredItems.some(item => !item.description.trim())) return showEditorError('description', copy('اكتب وصف كل بند قبل إصدار الفاتورة.', 'Enter a description for every item.'));
    if (!currentInvoice.date) return showEditorError('date', copy('يرجى إدخال تاريخ الفاتورة.', 'Enter the invoice date.'));
    if (!currentInvoice.dueDate) return showEditorError('due-date', copy('يرجى إدخال تاريخ الاستحقاق.', 'Enter the due date.'));
    if (currentInvoice.dueDate < currentInvoice.date) return showEditorError('due-date', copy('يجب أن يكون تاريخ الاستحقاق في يوم الفاتورة أو بعده.', 'The due date must be on or after the invoice date.'));
    const invalidItem = enteredItems.find(item =>
      !Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0
      || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0);
    if (invalidItem) return showEditorError('item-' + enteredItems.indexOf(invalidItem), copy('تحقق من البنود: الكمية يجب أن تكون أكبر من صفر والسعر لا يمكن أن يكون سالباً.', 'Check the items. Quantities must be positive and prices cannot be negative.'));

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
        total: calculateInvoiceLine(item, currentInvoice.isTaxInclusive).net,
      }));
      const amounts = calculateInvoiceAmounts(normalizedItems, currentInvoice.discountAmount, currentInvoice.isTaxInclusive);
      const issuedAt = new Date().toISOString();
      const invoiceToSave = {
        ...draftInvoice,
        items: normalizedItems,
        discountAmount: amounts.discount,
        subtotal: amounts.baseAmount,
        taxAmount: amounts.taxAmount,
        grandTotal: amounts.grandTotal,
        issuedAt,
        qrText: zatcaQrText({
          sellerName: config.headerTitle,
          vatNumber: config.taxNumber,
          timestamp: issuedAt,
          total: amounts.grandTotal,
          taxAmount: amounts.taxAmount,
        }),
      };
      if (amounts.grandTotal <= 0.005) {
        return showEditorError('save', copy('لا يمكن إصدار فاتورة بإجمالي صفر.', 'An invoice with a zero total cannot be issued.'));
      }
      // One atomic RPC writes the invoice with its quote/project links and
      // document fields; no follow-up update for the issued guard to reject.
      const { data: savedRow, error: saveError } = await supabase.rpc('save_invoice_record', {
        p_invoice: {
          legacy_id: currentInvoice.number,
          number: currentInvoice.number,
          date: invoiceToSave.date,
          due_date: invoiceToSave.dueDate,
          customer_name: invoiceToSave.customerName,
          customer_vat_number: invoiceToSave.customerVatNumber || null,
          customer_legacy_id: invoiceToSave.customerId || null,
          quote_legacy_id: invoiceToSave.quoteId || null,
          quote_ref: invoiceToSave.quoteRef || null,
          project_legacy_id: invoiceToSave.projectId || null,
          project_name: invoiceToSave.projectName || null,
          items: normalizedItems,
          total: amounts.grandTotal,
          discount_amount: amounts.discount,
          is_tax_inclusive: currentInvoice.isTaxInclusive === true,
          invoice_type: invoiceToSave.type || 'standard',
          supply_date: invoiceToSave.supplyDate || null,
          po_ref: invoiceToSave.poRef || null,
          notes: invoiceToSave.notes || null,
          customer_address: invoiceToSave.customerAddress || null,
          customer_phone: invoiceToSave.customerPhone || null,
          issued_at: issuedAt,
          qr_text: invoiceToSave.qrText,
        },
      });
      const saved = !saveError && Boolean(savedRow);
      if (!saved) {
        const detail = saveError?.message ? ` (${saveError.message})` : '';
        showEditorError('save', copy('تعذر حفظ الفاتورة في السحابة. تحقق من الاتصال أو رقم الفاتورة ثم أعد المحاولة.', 'The invoice could not be saved. Check your connection or invoice number and try again.') + detail);
        return;
      }
      try { loggerService.addLog(currentUser, 'إصدار فاتورة', `رقم الفاتورة: ${currentInvoice.number}`, 'المحاسبة'); } catch (error) { console.error('Could not log invoice issuance:', error); }
      try { if (draftKey) localStorage.removeItem(draftKey); } catch (error) { console.error('Could not clear invoice draft:', error); }
      setHasDraft(false);
      setInvoices((prev: InvoiceData[]) => [
        invoiceToSave as InvoiceData,
        ...prev.filter(invoice => invoice.number !== currentInvoice.number),
      ]);
      setArchivedInvoice(invoiceToSave as InvoiceData);
      setViewMode('archive');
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
    if (issuedNotesForInvoice(allTaxNotes, invoice.number).length) {
      setArchiveError(copy('لا يمكن إلغاء فاتورة لها إشعارات دائنة أو مدينة صادرة.', 'An invoice with issued tax notes cannot be voided.'));
      return;
    }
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
    const customer = customers.find((c: any) => c.id === e.target.value);
    if (!customer) return;
    setCurrentInvoice(prev => ({
      ...prev,
      customerId: customer.id,
      customerName: customer.fullName,
      customerVatNumber: customer.vatNumber || '',
      customerAddress: customer.address || '',
      customerPhone: customer.phone || '',
    }));
    const customerQuotes = savedQuotes.filter((q: any) => {
      const belongs = q.details.customerId
        ? q.details.customerId === customer.id
        : q.customerId ? q.customerId === customer.id
          : q.details.customerName === customer.fullName
            && customers.filter((c: any) => c.fullName === customer.fullName).length === 1;
      // Only an accepted, unexpired quote that was not invoiced yet imports.
      return belongs && q.details.status === 'accepted'
        && (!q.details.expiryDate || q.details.expiryDate >= today)
        && !invoices.some((invoice: InvoiceData) => invoice.quoteId === q.id);
    });
    setAvailableQuotes(customerQuotes);
  };

  const handleImportQuote = async (quote: SavedQuote) => {
    if (quote.details.status !== 'accepted'
      || (quote.details.expiryDate && quote.details.expiryDate < today)) {
      alert(copy('لا يُستورد إلا عرض مقبول ساري الصلاحية.', 'Only an accepted, unexpired quote can be imported.'));
      return;
    }
    if (invoices.some((invoice: InvoiceData) => invoice.quoteId === quote.id)) {
      alert(copy('هذا العرض حُوّل مسبقًا إلى فاتورة.', 'This quote was already invoiced.'));
      return;
    }
    if (await confirmAction({
      title: copy('استيراد بنود عرض السعر', 'Import quotation items'),
      message: copy('أسعار العرض قبل الضريبة وستُضاف 15%.', 'Quote prices are before VAT; 15% will be added.') + ' ' + quote.details.number,
      confirmLabel: copy('استيراد البنود', 'Import items'),
      cancelLabel: copy('إلغاء', 'Cancel'),
    })) {
      setCurrentInvoice(prev => ({
        ...prev,
        items: quote.items.map(item => ({ ...item })),
        quoteRef: quote.details.number,
        quoteId: quote.id,
        // Quote prices are before VAT; importing must switch the invoice to
        // before-tax pricing instead of silently treating them as inclusive.
        isTaxInclusive: false,
        discountAmount: 0,
        customerVatNumber: quote.details.customerVatNumber || prev.customerVatNumber,
        customerAddress: quote.details.customerAddress || prev.customerAddress,
        customerPhone: quote.details.customerPhone || prev.customerPhone,
      }));
    }
  };

  /* ---------------- tax notes ---------------- */
  const blankNote = (kind: TaxNoteData['kind'], invoice?: InvoiceData): TaxNoteData => ({
    id: `TN-${crypto.randomUUID()}`,
    kind,
    status: 'draft',
    date: today,
    originalInvoiceNumber: invoice?.number || '',
    customerId: invoice?.customerId,
    customerName: invoice?.customerName || '',
    customerVatNumber: invoice?.customerVatNumber || '',
    customerAddress: invoice?.customerAddress || '',
    customerPhone: invoice?.customerPhone || '',
    invoiceType: invoice?.type || 'standard',
    reason: '',
    reasonDetails: '',
    items: [emptyItem()],
    discountAmount: 0,
    isTaxInclusive: false,
    createdAt: new Date().toISOString(),
  });
  const openNewNote = (kind: TaxNoteData['kind'] = 'credit', invoice?: InvoiceData) => {
    const note = blankNote(kind, invoice);
    setCurrentNote(note);
    setNoteSnapshot(JSON.stringify(note));
    setNoteError('');
    setViewMode('note-editor');
  };
  const openNote = (note: TaxNoteData) => {
    setCurrentNote(note);
    setNoteSnapshot(JSON.stringify(note));
    setNoteError('');
    setViewMode(note.status === 'issued' ? 'note-archive' : 'note-editor');
  };
  const noteOriginal = currentNote
    ? (invoices as InvoiceData[]).find(invoice => invoice.number === currentNote.originalInvoiceNumber)
    : undefined;
  const noteAmounts = currentNote
    ? calculateTaxNoteAmounts(currentNote.items || [], currentNote.discountAmount, currentNote.isTaxInclusive)
    : { subtotal: 0, discount: 0, taxableAmount: 0, taxAmount: 0, grandTotal: 0 };
  const noteDirty = Boolean(currentNote && JSON.stringify(currentNote) !== noteSnapshot);

  const normalizedNoteItems = (note: TaxNoteData) => (note.items || [])
    .filter(item => item.description.trim() || Number(item.unitPrice) > 0 || Number(item.discount) > 0)
    .map(item => ({
      ...item,
      quantity: Number(item.quantity),
      unit: item.unit?.trim() || 'خدمة',
      unitPrice: Number(item.unitPrice),
      discount: Math.min(Number(item.quantity) * Number(item.unitPrice), Math.max(0, Number(item.discount) || 0)),
      total: calculateInvoiceLine(item, note.isTaxInclusive).net,
    }));

  const saveNote = async (issue: boolean) => {
    if (!currentNote || savingNoteRef.current) return;
    if (currentNote.status === 'issued') return;
    const original = (invoices as InvoiceData[]).find(invoice => invoice.number === currentNote.originalInvoiceNumber);
    const items = normalizedNoteItems(currentNote);
    const candidate: TaxNoteData = { ...currentNote, items };
    if (!original) { setNoteError('اختر الفاتورة الأصلية.'); return; }
    if (!candidate.reason.trim()) { setNoteError('سبب الإشعار إلزامي.'); return; }
    if (!items.length || items.some(item => !item.description.trim())) {
      setNoteError('أضف بندًا واحدًا على الأقل بوصف واضح.'); return;
    }
    if (issue) {
      const validation = validateTaxNoteAgainstInvoice({ note: candidate, invoice: { ...original, openingPaidAmount: 0 }, notes: allTaxNotes });
      if (validation) { setNoteError(validation); return; }
    }
    const amounts = calculateTaxNoteAmounts(items, candidate.discountAmount, candidate.isTaxInclusive);
    const issuedAt = new Date().toISOString();
    const year = Number(candidate.date.slice(0, 4)) || new Date().getFullYear();
    const reservedNoteNumber = issue && !currentNote.number
      ? await (await import('../services/cloudService')).cloudService
          .reserveDocumentNumber(candidate.kind === 'debit' ? 'tax_note_debit' : 'tax_note_credit', year, candidate.id)
          .catch(() => null)
      : null;
    const toSave: TaxNoteData = {
      ...candidate,
      customerId: original.customerId,
      customerName: original.customerName,
      customerVatNumber: original.customerVatNumber || '',
      customerAddress: original.customerAddress || '',
      customerPhone: original.customerPhone || '',
      invoiceType: original.type || 'standard',
      discountAmount: amounts.discount,
      subtotal: amounts.subtotal,
      taxAmount: amounts.taxAmount,
      grandTotal: amounts.grandTotal,
      updatedAt: issuedAt,
      ...(issue ? {
        status: 'issued' as const,
        number: currentNote.number || reservedNoteNumber || nextTaxNoteNumber(allTaxNotes, candidate.kind, year),
        issuedAt,
        qrText: zatcaQrText({
          sellerName: config.headerTitle,
          vatNumber: config.taxNumber,
          timestamp: issuedAt,
          total: amounts.grandTotal,
          taxAmount: amounts.taxAmount,
        }),
      } : { status: 'draft' as const }),
    };
    savingNoteRef.current = true;
    setSavingNote(true);
    setNoteError('');
    try {
      const saved = await saveSalesRecord(TAX_NOTES_COLLECTION, toSave.id, toSave);
      if (!saved) {
        setNoteError(issue
          ? 'تعذر إصدار الإشعار. تحقق من الاتصال أو تكرار الرقم ثم أعد المحاولة.'
          : 'تعذر حفظ مسودة الإشعار. تحقق من الاتصال ثم أعد المحاولة.');
        return;
      }
      try {
        loggerService.addLog(currentUser, issue ? `إصدار إشعار ${toSave.kind === 'credit' ? 'دائن' : 'مدين'}` : 'حفظ مسودة إشعار ضريبي',
          `${toSave.number || toSave.id} — الفاتورة ${toSave.originalInvoiceNumber}`, 'المحاسبة');
      } catch (error) { console.error('Could not log tax note:', error); }
      setCurrentNote(toSave);
      setNoteSnapshot(JSON.stringify(toSave));
      if (issue) setViewMode('note-archive');
    } finally {
      savingNoteRef.current = false;
      setSavingNote(false);
    }
  };

  const deleteDraftNote = async () => {
    if (!currentNote || currentNote.status === 'issued') return;
    if (!(await confirmAction({ title: 'حذف مسودة الإشعار', message: 'ستُحذف مسودة الإشعار نهائيًا.', confirmLabel: 'حذف المسودة', danger: true }))) return;
    if (!await deleteSalesRecord(TAX_NOTES_COLLECTION, currentNote.id)) {
      setNoteError('تعذر حذف المسودة. تحقق من الاتصال ثم أعد المحاولة.');
      return;
    }
    setCurrentNote(null);
    setListTab('notes');
    setViewMode('list');
  };

  /* ---------------- shared shell ---------------- */
  const shell = (title: string, children: React.ReactNode) => (
    <div lang={language} dir={direction} style={voucherFontStyle}
      className="flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
      <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
        <h1 className="m-0 text-[15px] font-black text-brand-navy">{title}</h1>
        <div className="hidden max-w-[420px] flex-1 sm:block">
          <input title="بحث الفواتير" type="text" placeholder="بحث برقم الفاتورة أو العميل أو الرقم الضريبي…"
            value={searchTerm}
            onChange={e => { setSearchTerm(e.target.value); if (viewMode !== 'list') setViewMode('list'); }}
            className={voucherInputClass} />
        </div>
        {currentUser?.name && (
          <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
            <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-teal font-black text-white">
              {currentUser.name.trim().charAt(0) || 'م'}
            </span>
            <span className="hidden sm:inline">{currentUser.name}</span>
          </div>
        )}
      </header>
      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3 [&>*]:min-w-0">
        {children}
        <div className="no-print"><MyChangeRequests /></div>
      </div>
      {changeRequest && (
        <ChangeRequestModal documentType="invoice"
          documentLegacyId={changeRequest.legacyId}
          documentNumber={changeRequest.number}
          initialAction={changeRequest.action}
          issuedInvoice
          onClose={() => setChangeRequest(null)} />
      )}
      <nav aria-label="تنقل فواتير الضريبة" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
        {([
          ['الفواتير', () => { setListTab('all'); setViewMode('list'); }, viewMode === 'list' && listTab === 'all'],
          ['بانتظار الدفع', () => { setListTab('pending'); setViewMode('list'); }, viewMode === 'list' && listTab === 'pending'],
          ['متأخرة', () => { setListTab('overdue'); setViewMode('list'); }, viewMode === 'list' && listTab === 'overdue'],
          ['الإشعارات', () => { setListTab('notes'); setViewMode('list'); }, viewMode === 'list' && listTab === 'notes'],
          ['+ جديدة', () => { void handleCreateNew(); }, viewMode === 'editor'],
        ] as Array<[string, () => void, boolean]>).map(([label, action, active]) => (
          <button key={label} onClick={action}
            className={`flex-1 px-1 py-3 text-xs font-extrabold ${active ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );

  const qrFor = (qrText: string | undefined, date: string, total: number, taxAmount: number) => {
    const text = qrText || zatcaQrText({
      sellerName: config.headerTitle, vatNumber: config.taxNumber,
      timestamp: `${date}T00:00:00+03:00`, total, taxAmount,
    });
    try {
      const code = qrcode(0, 'M');
      code.addData(text);
      code.make();
      return code.createDataURL(5, 12);
    } catch { return ''; }
  };

  /* ---------------- printable tax document ---------------- */
  const taxDocument = (doc: {
    title: string; subtitle: string; number: string; date: string; draft: boolean;
    customerName: string; customerVatNumber?: string; customerAddress?: string; customerPhone?: string;
    meta: Array<[string, string]>;
    items: QuoteItem[]; isTaxInclusive?: boolean;
    totals: Array<[string, number, boolean?]>;
    qrText?: string; qrTotal: number; qrTax: number; showQr: boolean;
    notes?: string; banner?: string;
  }) => {
    const qrImage = doc.showQr ? qrFor(doc.qrText, doc.date, doc.qrTotal, doc.qrTax) : '';
    // Line taxes are allocated from the document tax so displayed
    // lines always sum to it to the halala (E07).
    const printItems = (doc.items || []).filter(item => item.description.trim());
    const printLines = allocateInvoiceLineTaxes(printItems, 0, doc.isTaxInclusive, doc.qrTax);
    return (
      <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle}
        className="print-document jf-print-doc jf-tax-document relative mx-auto w-full max-w-[900px] overflow-hidden rounded-md border border-slate-400 bg-white text-brand-ink print:max-w-none print:border-0">
        {doc.banner && <div className="border-b border-red-200 bg-red-50 p-2 text-center font-black text-red-900">{doc.banner}</div>}
        {doc.draft && <div className="jf-draft-banner border-b border-amber-200 bg-amber-50 p-2 text-center font-black text-amber-900">مسودة غير صادرة — لا تُعتمد ضريبيًا</div>}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b-4 border-brand-teal bg-brand-navy px-4 py-3 text-white print:py-2">
          <div className="flex items-center gap-3">
            {config.logo
              ? <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1" />
              : <div dir="ltr" className="leading-none"><div className="text-[24px] font-black tracking-[0.16em]">JEELCO</div><div className="mt-1 text-[9px] font-bold tracking-[0.5em] text-[#7dd3c8]">ELEVATORS</div></div>}
            <div>
              <b className="text-[17px] font-black">جيلكو للمصاعد</b>
              <div className="text-[11px] font-bold text-brand-navy-soft">{config.headerTitle}</div>
              <div className="text-[11px] font-bold text-brand-navy-soft">جيلكو المالية | JEELCO Finance</div>
            </div>
          </div>
          <div className="text-left text-[11px] font-bold text-brand-navy-soft">
            <div>الرقم الضريبي<br /><b dir="ltr" className="text-[13px] text-white">{config.taxNumber}</b></div>
            {config.commercialRegistration && <div>السجل التجاري<br /><b dir="ltr" className="text-[13px] text-white">{config.commercialRegistration}</b></div>}
          </div>
        </header>
        <div className="space-y-3 p-3.5 sm:p-4 print:space-y-2 print:p-3">
          <div className="text-center">
            <h2 className="m-0 text-[22px] font-black text-brand-navy">{doc.title}</h2>
            <p className="m-0 text-[11px] font-bold text-slate-500">{doc.subtitle}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <dl className="m-0 overflow-hidden rounded border border-slate-300">
              {doc.meta.map(([label, value]) => (
                <div key={label} className="grid grid-cols-[130px_1fr] border-b border-slate-200 last:border-b-0">
                  <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                  <dd className="m-0 px-3 py-2 font-bold" dir={/^[A-Z0-9\-:. ]+$/.test(value) ? 'ltr' : undefined}>{value}</dd>
                </div>
              ))}
            </dl>
            <dl className="m-0 overflow-hidden rounded border border-slate-300">
              <div className="grid grid-cols-[130px_1fr] border-b border-slate-200">
                <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">العميل</dt>
                <dd className="m-0 px-3 py-2 font-black text-brand-navy">{doc.customerName || 'عميل نقدي'}</dd>
              </div>
              {doc.customerVatNumber && <div className="grid grid-cols-[130px_1fr] border-b border-slate-200"><dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">الرقم الضريبي</dt><dd className="m-0 px-3 py-2 font-bold" dir="ltr">{doc.customerVatNumber}</dd></div>}
              {doc.customerAddress && <div className="grid grid-cols-[130px_1fr] border-b border-slate-200"><dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">العنوان</dt><dd className="m-0 px-3 py-2 font-bold">{doc.customerAddress}</dd></div>}
              {doc.customerPhone && <div className="grid grid-cols-[130px_1fr]"><dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">الجوال</dt><dd className="m-0 px-3 py-2 font-bold" dir="ltr">{doc.customerPhone}</dd></div>}
            </dl>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] table-fixed border-collapse text-right text-[11px] [&_th]:px-1.5 [&_td]:px-1.5">
              <colgroup>
                <col style={{ width: '4%' }} /><col style={{ width: '21%' }} /><col style={{ width: '8%' }} />
                <col style={{ width: '8%' }} /><col style={{ width: '11%' }} /><col style={{ width: '9%' }} />
                <col style={{ width: '11%' }} /><col style={{ width: '8%' }} /><col style={{ width: '9%' }} />
                <col style={{ width: '11%' }} />
              </colgroup>
              <thead><tr>
                {['#', 'الوصف', 'الكمية', 'الوحدة', 'سعر الوحدة', 'الخصم', 'قبل الضريبة', 'ضريبة %', 'الضريبة', 'الإجمالي']
                  .map(h => <th key={h} className={`${voucherThClass} border border-slate-300`}>{h}</th>)}
              </tr></thead>
              <tbody>
                {printItems.map((item, index) => {
                  const line = printLines[index];
                  return (
                    <tr key={item.id || index}>
                      <td className={`${voucherTdClass} border border-slate-200`} dir="ltr">{index + 1}</td>
                      <td className={`${voucherTdClass} whitespace-normal border border-slate-200`}><b>{item.description}</b>
                        {item.details?.trim() && <span className="block whitespace-pre-line text-[11px] text-slate-500">{item.details}</span>}</td>
                      <td className={`${voucherTdClass} border border-slate-200`} dir="ltr">{item.quantity}</td>
                      <td className={`${voucherTdClass} border border-slate-200`}>{item.unit || 'خدمة'}</td>
                      <td className={`${voucherTdClass} border border-slate-200`} dir="ltr"><span className="whitespace-nowrap">{money(item.unitPrice)}</span></td>
                      <td className={`${voucherTdClass} border border-slate-200`} dir="ltr"><span className="whitespace-nowrap">{money(line.discount)}</span></td>
                      <td className={`${voucherTdClass} border border-slate-200`} dir="ltr"><span className="whitespace-nowrap">{money(line.taxable)}</span></td>
                      <td className={`${voucherTdClass} border border-slate-200`} dir="ltr"><span className="whitespace-nowrap">15%</span></td>
                      <td className={`${voucherTdClass} border border-slate-200`} dir="ltr"><span className="whitespace-nowrap">{money(line.taxAmount)}</span></td>
                      <td className={`${voucherTdClass} border border-slate-200 font-black`} dir="ltr"><span className="whitespace-nowrap">{money(line.total)}</span></td>
                    </tr>
                  );
                })}
                {printItems.length === 0 && (
                  <tr><td colSpan={10} className="border border-slate-200 px-2 py-6 text-center font-bold text-slate-400">لا توجد بنود مضافة</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="jf-keep grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_300px_auto]">
            <div className="min-w-0">
              <p className="m-0 font-black text-brand-navy">المبلغ كتابة: {amountInArabicWords(doc.qrTotal)}</p>
              {doc.notes && <p className="mt-2 whitespace-pre-line font-bold text-slate-600">ملاحظات: {doc.notes}</p>}
              {(config.bankAccounts || []).some(bank => bank.bankName?.trim()) && (
                <div className="mt-3 rounded border border-slate-300 p-2.5">
                  <b className="text-brand-teal">بيانات التحويل البنكي</b>
                  {(config.bankAccounts || []).filter(bank => bank.bankName?.trim()).map(bank => (
                    <div key={bank.id} className="mt-1 font-bold text-slate-700">
                      {bank.bankName} — {config.headerTitle}
                      {bank.accountNumber && <div>رقم الحساب: <span dir="ltr">{bank.accountNumber}</span></div>}
                      {bank.iban && <div>الآيبان: <span dir="ltr">{bank.iban}</span></div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <table className="w-full border-collapse"><tbody>
              {doc.totals.map(([label, value, grand]) => (
                <tr key={label} className={grand ? 'bg-brand-teal font-black text-white' : ''}>
                  <td className="border border-slate-300 px-3 py-1.5 font-bold">{label}</td>
                  <td className="border border-slate-300 px-3 py-1.5 font-black" dir="ltr"><span className="whitespace-nowrap">{money(value)}</span></td>
                </tr>
              ))}
            </tbody></table>
            <div className="text-center">
              {qrImage
                ? <img src={qrImage} width={130} height={130} alt="رمز QR الضريبي" />
                : <div className="grid h-[130px] w-[130px] place-items-center rounded border-2 border-dashed border-slate-300 px-2 text-center text-xs font-black text-slate-400">رمز QR يظهر بعد الإصدار النهائي</div>}
              <div className="mt-1 text-[11px] font-bold text-slate-500">رمز QR الضريبي</div>
            </div>
          </div>
          <div className="jf-keep">
            {!doc.draft && config.stamp && (
              <img src={config.stamp} alt="ختم الشركة" className="mx-auto h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:h-[80px] print:w-[80px]" />
            )}
            <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 print:mt-6">
              {['المستلم', 'المحاسب', 'المعتمِد'].map(signature => (
                <div key={signature} className="border-t border-slate-400 pt-1.5">{signature}</div>
              ))}
            </div>
            <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500 print:mt-4">
              <span>جيلكو المالية | JEELCO Finance — {config.footerText}</span>
              <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
            </footer>
          </div>
        </div>
      </div>
    );
  };

  const invoicePaper = (invoice: InvoiceData, draft: boolean) => {
    const adjusted = adjustedOf(invoice);
    const amounts = calculateInvoiceAmounts(
      (invoice.items || []).map(item => ({ ...item, total: calculateInvoiceLine(item, invoice.isTaxInclusive).net })),
      invoice.discountAmount, invoice.isTaxInclusive,
    );
    const lineDiscounts = (invoice.items || []).reduce(
      (sum, item) => sum + calculateInvoiceLine(item, invoice.isTaxInclusive).discount, 0);
    const grossSubtotal = Math.round((amounts.subtotal + lineDiscounts) * 100) / 100;
    const totalDiscount = Math.round((amounts.discount + lineDiscounts) * 100) / 100;
    const status = STATUS_META[statusOf(invoice)] || STATUS_META.pending;
    return taxDocument({
      title: invoice.type === 'simplified' ? 'فاتورة ضريبية مبسطة' : 'فاتورة ضريبية',
      subtitle: invoice.type === 'simplified' ? 'Simplified Tax Invoice' : 'Tax Invoice',
      number: invoice.number,
      date: invoice.date,
      draft,
      banner: invoice.status === 'cancelled' ? `فاتورة ملغاة${invoice.voidReason ? ` — ${invoice.voidReason}` : ''}` : undefined,
      customerName: invoice.customerName,
      customerVatNumber: invoice.customerVatNumber,
      customerAddress: invoice.customerAddress,
      customerPhone: invoice.customerPhone,
      meta: [
        ['رقم الفاتورة', invoice.number],
        ['تاريخ الإصدار', invoice.date],
        ...(invoice.supplyDate ? [['تاريخ التوريد', invoice.supplyDate] as [string, string]] : []),
        ...(invoice.dueDate ? [['تاريخ الاستحقاق', invoice.dueDate] as [string, string]] : []),
        ...(invoice.poRef ? [['مرجع طلب الشراء', invoice.poRef] as [string, string]] : []),
        ...(invoice.quoteRef ? [['مرجع عرض السعر', invoice.quoteRef] as [string, string]] : []),
        ['حالة الفاتورة', draft ? 'مسودة غير صادرة' : status.label],
      ],
      items: invoice.items || [],
      isTaxInclusive: invoice.isTaxInclusive,
      totals: [
        ['المجموع قبل الخصم', grossSubtotal],
        ['إجمالي الخصم', totalDiscount],
        ['الخاضع للضريبة', amounts.baseAmount],
        ['ضريبة القيمة المضافة 15%', amounts.taxAmount],
        ['الإجمالي شامل الضريبة (ر.س)', amounts.grandTotal, true],
        ...(adjusted.creditTotal > 0 ? [['إشعارات دائنة صادرة', -adjusted.creditTotal] as [string, number]] : []),
        ...(adjusted.debitTotal > 0 ? [['إشعارات مدينة صادرة', adjusted.debitTotal] as [string, number]] : []),
        ...((adjusted.creditTotal > 0 || adjusted.debitTotal > 0)
          ? [['الإجمالي بعد الإشعارات (ر.س)', adjusted.grandTotal, true] as [string, number, boolean]] : []),
        ['المسدد بسندات قبض', adjusted.paidAmount],
        [adjusted.remaining < -0.005 ? 'رصيد دائن للعميل' : 'المتبقي', Math.abs(adjusted.remaining)],
      ],
      qrText: invoice.qrText,
      qrTotal: amounts.grandTotal,
      qrTax: amounts.taxAmount,
      showQr: !draft,
      notes: invoice.notes,
    });
  };

  const notePaper = (note: TaxNoteData) => {
    const original = (invoices as InvoiceData[]).find(invoice => invoice.number === note.originalInvoiceNumber);
    const amounts = calculateTaxNoteAmounts(note.items || [], note.discountAmount, note.isTaxInclusive);
    const before = original ? adjustedOf(original, allTaxNotes.filter(n => n.id !== note.id)) : null;
    const afterRemaining = before
      ? before.remaining + (note.kind === 'debit' ? amounts.grandTotal : -amounts.grandTotal)
      : 0;
    return taxDocument({
      title: note.kind === 'credit' ? 'إشعار دائن ضريبي' : 'إشعار مدين ضريبي',
      subtitle: note.kind === 'credit' ? 'Credit Note' : 'Debit Note',
      number: note.number || 'مسودة',
      date: note.date,
      draft: note.status !== 'issued',
      customerName: note.customerName,
      customerVatNumber: note.customerVatNumber,
      customerAddress: note.customerAddress,
      customerPhone: note.customerPhone,
      meta: [
        ['رقم الإشعار', note.number || 'يُخصص عند الإصدار'],
        ['تاريخ الإصدار', note.date],
        ['الفاتورة الأصلية', note.originalInvoiceNumber || '—'],
        ['سبب الإشعار', note.reason || '—'],
        ...(note.reasonDetails ? [['تفاصيل السبب', note.reasonDetails] as [string, string]] : []),
        ['حالة الإشعار', note.status === 'issued' ? 'صادر' : 'مسودة'],
      ],
      items: note.items || [],
      isTaxInclusive: note.isTaxInclusive,
      totals: [
        ['الخاضع للضريبة', amounts.subtotal],
        ['ضريبة القيمة المضافة 15%', amounts.taxAmount],
        [`إجمالي الإشعار ${note.kind === 'credit' ? 'الدائن' : 'المدين'} (ر.س)`, amounts.grandTotal, true],
        ...(before ? [
          ['متبقي الفاتورة قبل الإشعار', before.remaining] as [string, number],
          ['متبقي الفاتورة بعد الإشعار', afterRemaining] as [string, number],
        ] : []),
      ],
      qrText: note.qrText,
      qrTotal: amounts.grandTotal,
      qrTax: amounts.taxAmount,
      showQr: note.status === 'issued',
    });
  };

  /* ---------------- list ---------------- */
  if (viewMode === 'list') {
    const monthKey = today.slice(0, 7);
    const monthInvoices = (invoices as InvoiceData[]).filter(invoice =>
      invoice.status !== 'cancelled' && String(invoice.date || '').startsWith(monthKey));
    const monthNotes = allTaxNotes.filter(note =>
      note.status === 'issued' && String(note.date || '').startsWith(monthKey));
    const noteEffect = (field: 'taxAmount' | 'grandTotal') => monthNotes.reduce(
      (sum, note) => sum + (note.kind === 'debit' ? 1 : -1) * (Number(note[field]) || 0), 0);
    const monthTotal = monthInvoices.reduce((sum, invoice) => sum + adjustedOf(invoice).original.grandTotal, 0)
      + noteEffect('grandTotal');
    const monthVat = monthInvoices.reduce((sum, invoice) => sum + adjustedOf(invoice).original.taxAmount, 0)
      + noteEffect('taxAmount');
    const overdueDue = (invoices as InvoiceData[])
      .filter(invoice => statusOf(invoice) === 'overdue')
      .reduce((sum, invoice) => sum + adjustedOf(invoice).amountDue, 0);

    const query = searchTerm.trim().toLowerCase();
    const filteredInvoices = (invoices as InvoiceData[]).filter(invoice => {
      const status = statusOf(invoice);
      return (!query || [invoice.number, invoice.customerName, invoice.customerVatNumber]
        .some(value => String(value || '').toLowerCase().includes(query)))
        && (listTab === 'all' || listTab === 'notes' || status === listTab)
        && (statusFilter === 'all' || status === statusFilter)
        && (typeFilter === 'all' || (invoice.type || 'standard') === typeFilter)
        && (!fromDate || invoice.date >= fromDate)
        && (!toDate || invoice.date <= toDate);
    }).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)));
    const filteredNotes = allTaxNotes.filter(note =>
      (!query || [note.number, note.originalInvoiceNumber, note.customerName, note.customerVatNumber, note.reason]
        .some(value => String(value || '').toLowerCase().includes(query)))
      && (!fromDate || note.date >= fromDate)
      && (!toDate || note.date <= toDate))
      .sort((a, b) => String(b.date).localeCompare(String(a.date))
        || String(b.number || '').localeCompare(String(a.number || '')));

    const exportCsv = () => {
      const rows = listTab === 'notes'
        ? [['رقم الإشعار', 'النوع', 'الحالة', 'التاريخ', 'الفاتورة الأصلية', 'العميل', 'السبب', 'قبل الضريبة', 'الضريبة', 'الإجمالي'],
          ...filteredNotes.map(note => [note.number || 'مسودة', note.kind === 'credit' ? 'دائن' : 'مدين',
            note.status === 'issued' ? 'صادر' : 'مسودة', note.date, note.originalInvoiceNumber,
            note.customerName, note.reason, money(note.subtotal || 0), money(note.taxAmount || 0), money(note.grandTotal || 0)])]
        : [['رقم الفاتورة', 'العميل', 'الرقم الضريبي', 'النوع', 'الإصدار', 'الاستحقاق', 'قبل الضريبة', 'الضريبة', 'الإجمالي بعد الإشعارات', 'المدفوع', 'المتبقي', 'الحالة'],
          ...filteredInvoices.map(invoice => {
            const adjusted = adjustedOf(invoice);
            return [invoice.number, invoice.customerName, invoice.customerVatNumber || '',
              invoice.type === 'simplified' ? 'مبسطة' : 'ضريبية', invoice.date, invoice.dueDate || '',
              money(adjusted.subtotal), money(adjusted.taxAmount), money(adjusted.grandTotal),
              money(adjusted.paidAmount), money(adjusted.remaining), (STATUS_META[statusOf(invoice)] || STATUS_META.pending).label];
          })];
      const csv = '﻿' + rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = listTab === 'notes' ? 'إشعارات-جيلكو-المالية.csv' : 'فواتير-ضريبة-جيلكو-المالية.csv';
      link.click();
      URL.revokeObjectURL(url);
    };

    const migrate = async () => {
      if (!(await confirmAction({
        title: copy('ترحيل الفواتير', 'Migrate invoices'),
        message: copy('سيتم ترحيل الفواتير من قاعدة البيانات القديمة.', 'Invoices will be migrated from the legacy database.'),
        confirmLabel: copy('ترحيل الفواتير', 'Migrate invoices'),
        cancelLabel: copy('إلغاء', 'Cancel'),
      }))) return;
      const module = await import('../services/cloudService');
      const result = await module.cloudService.migrateLegacyInvoices();
      if (!result.failed) {
        try { localStorage.setItem(migrationKey, '1'); } catch { /* keep button */ }
        setMigrationDone(true);
        alert(copy(`تم ترحيل ${result.migrated} فاتورة. حدّث الصفحة.`, `Migrated ${result.migrated} invoices. Refresh the page.`));
      } else {
        alert(copy(`تم ترحيل ${result.migrated} فاتورة وتعذر ترحيل ${result.failed}.`, `Migrated ${result.migrated} invoices. ${result.failed} failed.`));
      }
    };

    const tabs: Array<[ListTab, string]> = [
      ['all', 'كل الفواتير'], ['pending', 'بانتظار الدفع'], ['partial', 'مدفوعة جزئيًا'],
      ['paid', 'مدفوعة'], ['overdue', 'متأخرة'], ['cancelled', 'ملغاة'], ['notes', 'الإشعارات الدائنة والمدينة'],
    ];

    return shell(copy('فواتير الضريبة', 'Tax invoices'), (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="حالات الفواتير" className="flex flex-wrap gap-1.5">
            {tabs.map(([tab, label]) => (
              <button key={tab} onClick={() => setListTab(tab)} aria-pressed={listTab === tab}
                className={`min-h-10 rounded border px-3.5 py-1.5 font-extrabold transition sm:min-h-8 ${listTab === tab ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
                {label}
              </button>
            ))}
          </nav>
          <div className="ms-auto flex flex-wrap gap-2">
            {hasDraft && <button onClick={() => setViewMode('editor')} className={voucherBtnClass}>استكمال المسودة</button>}
            {!migrationDone && <button onClick={() => { void migrate(); }} className={voucherBtnClass}>ترحيل البيانات القديمة</button>}
            {hasPermission('export_invoices') && <button onClick={exportCsv} className={voucherBtnClass}><Download size={15} /> تصدير</button>}
            <button onClick={() => openNewNote('credit')} className={voucherBtnClass}><Plus size={15} /> إشعار جديد</button>
            {canCreateInvoices && <button onClick={() => { void handleCreateNew(); }} disabled={creatingInvoice} className={voucherBtnPrimaryClass}>
              <Plus size={16} /> {creatingInvoice ? 'جارٍ حجز الرقم…' : 'فاتورة ضريبية جديدة'}
            </button>}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {([
            ['فواتير هذا الشهر', String(monthInvoices.length), 'text-brand-navy'],
            ['إجمالي الشهر بعد الإشعارات', `${moneyShort(monthTotal)} ر.س`, 'text-brand-navy'],
            ['ضريبة المخرجات هذا الشهر 15%', `${moneyShort(monthVat)} ر.س`, 'text-brand-teal'],
            ['مستحق ومتأخر على العملاء', `${moneyShort(overdueDue)} ر.س`, 'text-red-700'],
          ] as Array<[string, string, string]>).map(([label, value, tone]) => (
            <div key={label} className="rounded-md border border-slate-300 bg-white px-3 py-2.5">
              <small className="text-xs font-extrabold text-slate-500">{label}</small>
              <b dir="ltr" className={`mt-0.5 block text-right text-xl font-black tabular-nums ${tone}`}>{value}</b>
            </div>
          ))}
        </div>

        <section className={voucherSectionClass}>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
            <div><label className={voucherLabelClass}>بحث</label>
              <div className="relative"><Search size={16} className="absolute start-2.5 top-2.5 text-slate-400" />
                <input title="بحث الفواتير والإشعارات" value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
                  placeholder="رقم المستند، العميل، الرقم الضريبي…" className={`${voucherInputClass} ps-8`} /></div></div>
            <div><label className={voucherLabelClass}>الحالة</label>
              <select title="حالة الفاتورة" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className={voucherInputClass}>
                <option value="all">كل الحالات</option>
                {Object.entries(STATUS_META).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>النوع</label>
              <select title="نوع الفاتورة" value={typeFilter} onChange={e => setTypeFilter(e.target.value)} className={voucherInputClass}>
                <option value="all">الكل</option><option value="standard">ضريبية (منشآت)</option><option value="simplified">مبسطة (أفراد)</option>
              </select></div>
            <div><label className={voucherLabelClass}>من تاريخ</label>
              <input title="من تاريخ" type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className={voucherInputClass} /></div>
            <div><label className={voucherLabelClass}>إلى تاريخ</label>
              <input title="إلى تاريخ" type="date" value={toDate} onChange={e => setToDate(e.target.value)} className={voucherInputClass} /></div>
          </div>
        </section>

        {archiveError && <p role="alert" className="rounded border border-red-200 bg-red-50 p-2.5 font-bold text-red-800">{archiveError}</p>}

        {listTab === 'notes' ? (
          <section className={`${voucherSectionClass} overflow-hidden p-0`}>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="جدول الإشعارات الضريبية">
              <table className="w-full min-w-[980px] table-fixed border-collapse text-right"><colgroup>
                  <col style={{ width: '4%' }} /><col style={{ width: '30%' }} /><col style={{ width: '8%' }} />
                  <col style={{ width: '9%' }} /><col style={{ width: '11%' }} /><col style={{ width: '9%' }} />
                  <col style={{ width: '10%' }} /><col style={{ width: '8%' }} /><col style={{ width: '8%' }} />
                  <col style={{ width: '3%' }} />
                </colgroup>
                
                <thead><tr>
                  {['رقم الإشعار', 'النوع', 'الفاتورة الأصلية', 'العميل', 'التاريخ', 'السبب', 'قبل الضريبة', 'الضريبة', 'الإجمالي', 'الحالة', 'إجراءات']
                    .map(h => <th key={h} className={voucherThClass}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {pageSlice<any>(filteredNotes, listPage).map(note => (
                    <tr key={note.id} className="hover:bg-slate-50">
                      <td className={`${voucherTdClass} font-black text-brand-navy`} dir="ltr">{note.number || 'مسودة'}</td>
                      <td className={voucherTdClass}><VoucherBadge tone={note.kind === 'credit' ? 'out' : 'in'}>{note.kind === 'credit' ? 'دائن' : 'مدين'}</VoucherBadge></td>
                      <td className={voucherTdClass} dir="ltr">{note.originalInvoiceNumber}</td>
                      <td className={`${voucherTdClass} whitespace-normal`}><b>{note.customerName}</b>
                        {note.customerVatNumber && <small className="block text-slate-500" dir="ltr">{note.customerVatNumber}</small>}</td>
                      <td className={voucherTdClass} dir="ltr">{note.date}</td>
                      <td className={`${voucherTdClass} whitespace-normal`}>{note.reason}</td>
                      <td className={voucherTdClass} dir="ltr">{money(note.subtotal || 0)}</td>
                      <td className={voucherTdClass} dir="ltr">{money(note.taxAmount || 0)}</td>
                      <td className={`${voucherTdClass} font-black`} dir="ltr">{money(note.grandTotal || 0)} ر.س</td>
                      <td className={voucherTdClass}><VoucherBadge tone={note.status === 'issued' ? 'ok' : 'draft'}>{note.status === 'issued' ? 'صادر' : 'مسودة'}</VoucherBadge></td>
                      <td className={voucherTdClass}><button title="عرض الإشعار" aria-label="عرض الإشعار" onClick={() => openNote(note)} className={voucherIconBtnClass}><Eye size={15} /></button></td>
                    </tr>
                  ))}
                  {filteredNotes.length === 0 && <tr><td colSpan={11} className="px-2 py-10 text-center font-bold text-slate-400">لا إشعارات دائنة أو مدينة بعد</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <section className={`${voucherSectionClass} overflow-hidden p-0`}>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="جدول الفواتير الضريبية">
              <table className="w-full min-w-[1120px] border-collapse text-right">
                <thead><tr>
                  {['رقم الفاتورة', 'العميل', 'الإصدار', 'الاستحقاق', 'قبل الضريبة', 'الضريبة', 'الإجمالي بعد الإشعارات', 'المدفوع', 'المتبقي', 'الحالة', 'إجراءات']
                    .map(h => <th key={h} className={voucherThClass}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {pageSlice<any>(filteredInvoices, listPage).map(invoice => {
                    const adjusted = adjustedOf(invoice);
                    const status = STATUS_META[statusOf(invoice)] || STATUS_META.pending;
                    const linkedNotes = issuedNotesForInvoice(allTaxNotes, invoice.number);
                    return (
                      <tr key={invoice.number} className="hover:bg-slate-50">
                        <td className={`${voucherTdClass} font-black text-brand-navy`} dir="ltr">{invoice.number}</td>
                        <td className={`${voucherTdClass} whitespace-normal`}><b>{invoice.customerName}</b>
                          <small className="block text-slate-500">{invoice.type === 'simplified' ? 'مبسطة' : 'ضريبية'}
                            {invoice.customerVatNumber ? ` · ${invoice.customerVatNumber}` : ''}
                            {linkedNotes.length ? ` · ${linkedNotes.length} إشعار` : ''}
                            {invoice.status === 'cancelled' && invoice.voidReason ? ` · أُلغيت: ${invoice.voidReason}` : ''}</small></td>
                        <td className={voucherTdClass} dir="ltr">{invoice.date}</td>
                        <td className={`${voucherTdClass} ${statusOf(invoice) === 'overdue' ? 'font-black text-red-700' : ''}`} dir="ltr">{invoice.dueDate || '—'}</td>
                        <td className={voucherTdClass} dir="ltr">{money(adjusted.subtotal)}</td>
                        <td className={voucherTdClass} dir="ltr">{money(adjusted.taxAmount)}</td>
                        <td className={`${voucherTdClass} font-black`} dir="ltr">{money(adjusted.grandTotal)} ر.س</td>
                        <td className={voucherTdClass} dir="ltr">{money(adjusted.paidAmount)}</td>
                        <td className={voucherTdClass}><b dir="ltr" className={adjusted.remaining > 0.005 ? 'text-red-700' : 'text-green-700'}>
                          {money(Math.abs(adjusted.remaining))}{adjusted.remaining < -0.005 ? ' دائن' : ''}</b></td>
                        <td className={voucherTdClass}><VoucherBadge tone={status.tone}>{status.label}</VoucherBadge></td>
                        <td className={voucherTdClass}>
                          <div className="flex gap-1.5">
                            <button title="عرض الفاتورة" aria-label="عرض الفاتورة" onClick={() => openArchivedInvoice(invoice)} className={voucherIconBtnClass}><Eye size={15} /></button>
                            <button title="طباعة الفاتورة" aria-label="طباعة الفاتورة" onClick={() => openArchivedInvoice(invoice)} className={voucherIconBtnClass}><Printer size={15} /></button>
                            {invoice.status !== 'cancelled' && (
                              <button title="إنشاء إشعار دائن أو مدين" aria-label="إنشاء إشعار دائن أو مدين" onClick={() => openNewNote('credit', invoice)} className={voucherIconBtnClass}><FileText size={15} /></button>
                            )}
                            {Number(invoice.paidAmount || 0) === 0 && invoice.status !== 'cancelled' && linkedNotes.length === 0 && (
                              <button title="إلغاء الفاتورة بسبب" aria-label="إلغاء الفاتورة بسبب" disabled={voiding} onClick={() => { void handleVoidInvoice(invoice); }}
                                className={`${voucherIconBtnClass} text-red-600`}><X size={15} /></button>
                            )}
                            {invoice.status === 'cancelled' && (
                              <button title="إنشاء فاتورة بديلة" aria-label="إنشاء فاتورة بديلة" disabled={creatingInvoice} onClick={() => { void handleCreateNew(invoice); }} className={voucherIconBtnClass}><Plus size={15} /></button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredInvoices.length === 0 && <tr><td colSpan={11} className="px-2 py-10 text-center font-bold text-slate-400">لا فواتير مطابقة</td></tr>}
                </tbody>
              </table>
            </div>
            <ListPager total={filteredInvoices.length} page={listPage} onPage={setListPage} />
          </section>
        )}
      </>
    ));
  }

  /* ---------------- invoice editor ---------------- */
  if (viewMode === 'editor') {
    const normalizedItems = (currentInvoice.items || []).map(item => ({
      ...item, total: calculateInvoiceLine(item, currentInvoice.isTaxInclusive).net,
    }));
    const amounts = calculateInvoiceAmounts(normalizedItems, currentInvoice.discountAmount, currentInvoice.isTaxInclusive);
    const lineDiscounts = (currentInvoice.items || []).reduce(
      (sum, item) => sum + calculateInvoiceLine(item, currentInvoice.isTaxInclusive).discount, 0);
    const editorLines = allocateInvoiceLineTaxes(
      currentInvoice.items || [], currentInvoice.discountAmount, currentInvoice.isTaxInclusive);
    const grossSubtotal = Math.round((amounts.subtotal + lineDiscounts) * 100) / 100;
    const totalDiscount = Math.round((amounts.discount + lineDiscounts) * 100) / 100;

    return shell(copy('إدخال فاتورة ضريبية', 'New tax invoice'), (
      <>
        <div className="no-print flex flex-wrap items-center gap-2">
          <button onClick={() => { setEditorError(null); setViewMode('list'); }} className={voucherBtnClass}>
            <ArrowLeft size={16} /> رجوع للفواتير
          </button>
          <b className="text-[15px] font-black text-brand-navy">فاتورة ضريبية جديدة</b>
          <VoucherBadge tone="draft">مسودة غير صادرة</VoucherBadge>
          <span dir="ltr" className="rounded border border-brand-navy px-2.5 py-1 font-black text-brand-navy">{currentInvoice.number}</span>
          <div className="ms-auto flex flex-wrap gap-2">
            <button disabled title="أصدر الفاتورة أولًا" className={voucherBtnClass}><Printer size={15} /> طباعة</button>
            <button disabled title="أصدر الفاتورة أولًا" className={voucherBtnClass}><Share2 size={15} /> مشاركة</button>
            <button disabled={savingInvoice} onClick={() => setViewMode('list')} className={voucherBtnNavyClass}>
              <Save size={15} /> حفظ كمسودة
            </button>
            <button id="invoice-save" disabled={savingInvoice} onClick={() => { void handleSaveInvoice(); }} className={voucherBtnPrimaryClass}>
              <Save size={15} /> {savingInvoice ? 'جارٍ الإصدار…' : 'إصدار نهائي مع QR'}
            </button>
          </div>
        </div>
        <p role="status" className="no-print rounded border border-amber-200 bg-amber-50 p-2.5 text-center font-bold text-amber-900">
          الإصدار نهائي: لا تعديل ولا حذف بعده — التصحيح بإلغاء بسبب أو إشعار دائن. الطباعة والمشاركة معطلة حتى الإصدار.
          {draftError ? ' تعذر حفظ المسودة على هذا الجهاز.' : ' المسودة تُحفظ تلقائيًا على هذا الجهاز.'}
        </p>
        {errorMessage('save')}

        <div ref={editorPanel} className="no-print grid gap-3">
          <fieldset disabled={savingInvoice} className="grid min-w-0 gap-3">
            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>بيانات الفاتورة والعميل</h2>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div><label className={voucherLabelClass}>نوع الفاتورة</label>
                  <select title="نوع الفاتورة" value={currentInvoice.type || 'standard'}
                    onChange={e => setCurrentInvoice({ ...currentInvoice, type: e.target.value as InvoiceData['type'] })}
                    className={voucherInputClass}>
                    <option value="standard">فاتورة ضريبية (منشآت)</option>
                    <option value="simplified">فاتورة ضريبية مبسطة (أفراد)</option>
                  </select></div>
                <div><label htmlFor="invoice-customer" className={voucherLabelClass}>العميل *</label>
                  <select id="invoice-customer" {...fieldError('customer')} value={currentInvoice.customerId || ''}
                    onChange={handleCustomerSelect} className={voucherInputClass}>
                    <option value="" disabled>— اختر عميلًا مسجلًا —</option>
                    {customers.map((c: any) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                  </select>{errorMessage('customer')}</div>
                <div><label className={voucherLabelClass}>الرقم الضريبي للعميل</label>
                  <input title="الرقم الضريبي للعميل" dir="ltr" value={currentInvoice.customerVatNumber || ''}
                    onChange={e => setCurrentInvoice({ ...currentInvoice, customerVatNumber: e.target.value })}
                    className={`${voucherInputClass} text-right`} /></div>
                <div><label className={voucherLabelClass}>الأسعار</label>
                  <select title="طريقة احتساب الأسعار" value={currentInvoice.isTaxInclusive ? 'inclusive' : 'exclusive'}
                    onChange={e => setCurrentInvoice({ ...currentInvoice, isTaxInclusive: e.target.value === 'inclusive' })}
                    className={voucherInputClass}>
                    <option value="exclusive">قبل الضريبة + 15%</option>
                    <option value="inclusive">شاملة الضريبة 15%</option>
                  </select></div>
                <div><label htmlFor="invoice-date" className={voucherLabelClass}>تاريخ الإصدار</label>
                  <input id="invoice-date" {...fieldError('date')} type="date" value={currentInvoice.date}
                    onChange={e => setCurrentInvoice({ ...currentInvoice, date: e.target.value })} className={voucherInputClass} />
                  {errorMessage('date')}</div>
                <div><label className={voucherLabelClass}>تاريخ التوريد (إن اختلف)</label>
                  <input title="تاريخ التوريد" type="date" value={currentInvoice.supplyDate || ''}
                    onChange={e => setCurrentInvoice({ ...currentInvoice, supplyDate: e.target.value })} className={voucherInputClass} /></div>
                <div><label htmlFor="invoice-due-date" className={voucherLabelClass}>تاريخ الاستحقاق</label>
                  <input id="invoice-due-date" {...fieldError('due-date')} type="date" min={currentInvoice.date}
                    value={currentInvoice.dueDate || ''}
                    onChange={e => setCurrentInvoice({ ...currentInvoice, dueDate: e.target.value })} className={voucherInputClass} />
                  {errorMessage('due-date')}</div>
                <div><label className={voucherLabelClass}>مرجع طلب الشراء PO</label>
                  <input title="مرجع طلب الشراء" value={currentInvoice.poRef || ''}
                    onChange={e => setCurrentInvoice({ ...currentInvoice, poRef: e.target.value })} className={voucherInputClass} /></div>
                <div><label className={voucherLabelClass}>مرجع عرض السعر</label>
                  <input title="مرجع عرض السعر" value={currentInvoice.quoteRef || ''}
                    onChange={e => setCurrentInvoice({ ...currentInvoice, quoteRef: e.target.value })} className={voucherInputClass} /></div>
                <div><label htmlFor="invoice-project" className={voucherLabelClass}>المشروع المرتبط (اختياري)</label>
                  <select id="invoice-project" value={currentInvoice.projectId || ''} className={voucherInputClass}
                    onChange={e => {
                      const project = projectOptions.find((item: any) => item.id === e.target.value);
                      setCurrentInvoice(prev => project ? {
                        ...prev,
                        projectId: project.id,
                        projectName: project.name || '',
                        customerId: project.customerId || prev.customerId,
                        customerName: project.clientName
                          || customers.find((c: any) => c.id === project.customerId)?.fullName
                          || prev.customerName,
                        customerVatNumber: customers.find((c: any) => c.id === project.customerId)?.vatNumber
                          || prev.customerVatNumber,
                        customerAddress: customers.find((c: any) => c.id === project.customerId)?.address
                          || prev.customerAddress,
                        customerPhone: project.customerPhone
                          || customers.find((c: any) => c.id === project.customerId)?.phone
                          || prev.customerPhone,
                      } : { ...prev, projectId: undefined, projectName: '' });
                    }}>
                    <option value="">— بلا مشروع مرتبط —</option>
                    {projectOptions.map((project: any) => (
                      <option key={project.id} value={project.id}>
                        {project.number ? `${project.number} · ` : ''}{project.name}{project.clientName ? ` — ${project.clientName}` : ''}
                      </option>
                    ))}
                  </select></div>
              </div>
              {(availableQuotes.length > 0 || contracts.length > 0 || tickets.length > 0) && (
                <div className="mt-3 grid gap-2.5 rounded border border-slate-200 bg-slate-50 p-2.5 sm:grid-cols-3">
                  <div><label className={voucherLabelClass}><Wrench size={13} className="inline" /> استيراد بنود من عرض سعر</label>
                    <select title="استيراد من عرض سعر" value="" className={voucherInputClass}
                      onChange={e => {
                        const quote = availableQuotes.find(q => q.id === e.target.value);
                        if (quote) void handleImportQuote(quote);
                      }}>
                      <option value="">— عرض سعر —</option>
                      {availableQuotes.map(q => <option key={q.id} value={q.id}>{q.details.number}</option>)}
                    </select></div>
                  <div><label className={voucherLabelClass}>استيراد من عقد صيانة</label>
                    <select title="استيراد من عقد صيانة" value="" className={voucherInputClass}
                      onChange={e => {
                        const contract = contracts.find((c: any) => c.id === e.target.value);
                        if (!contract) return;
                        const customer = customers.find((c: any) => c.id === contract.customerId);
                        setCurrentInvoice(prev => ({
                          ...prev,
                          customerId: customer?.id || prev.customerId,
                          customerName: customer?.fullName || prev.customerName,
                          customerVatNumber: customer?.vatNumber || prev.customerVatNumber,
                          customerAddress: customer?.address || prev.customerAddress,
                          customerPhone: customer?.phone || prev.customerPhone,
                          quoteRef: prev.quoteRef || contract.number,
                          items: [{ ...emptyItem(), description: `عقد صيانة مصعد دورية رقم ${contract.number}`,
                            details: `صيانة مصعد لعدد ${contract.visitsPerYear} زيارات - تاريخ التغطية: ${contract.startDate} إلى ${contract.endDate}`,
                            quantity: 1, unit: 'عقد', unitPrice: contract.amount, total: contract.amount }],
                        }));
                      }}>
                      <option value="">— من عقد صيانة —</option>
                      {contracts.map((c: any) => <option key={c.id} value={c.id}>عقد {c.number} ({customers.find((cust: any) => cust.id === c.customerId)?.fullName})</option>)}
                    </select></div>
                  <div><label className={voucherLabelClass}>استيراد من تذكرة أعطال</label>
                    <select title="استيراد من تذكرة أعطال" value="" className={voucherInputClass}
                      onChange={e => {
                        const ticket = tickets.find((t: any) => t.id === e.target.value);
                        if (!ticket) return;
                        const customer = customers.find((c: any) => c.id === ticket.customerId);
                        setCurrentInvoice(prev => ({
                          ...prev,
                          customerId: customer?.id || prev.customerId,
                          customerName: customer?.fullName || prev.customerName,
                          customerVatNumber: customer?.vatNumber || prev.customerVatNumber,
                          customerAddress: customer?.address || prev.customerAddress,
                          customerPhone: customer?.phone || prev.customerPhone,
                          items: [{ ...emptyItem(), description: `فاتورة إصلاح / تذكرة صيانة رقم ${ticket.number}`,
                            details: ticket.description || 'أجور الإصلاح وقطع الغيار',
                            quantity: 1, unit: 'خدمة', unitPrice: 0, total: 0 }],
                        }));
                      }}>
                      <option value="">— من تذكرة أعطال —</option>
                      {tickets.map((t: any) => <option key={t.id} value={t.id}>تذكرة {t.number} ({customers.find((cust: any) => cust.id === t.customerId)?.fullName})</option>)}
                    </select></div>
                </div>
              )}
            </section>

            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>بنود الفاتورة</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] table-fixed border-collapse text-right"><colgroup>
                  <col style={{ width: '4%' }} /><col style={{ width: '30%' }} /><col style={{ width: '8%' }} />
                  <col style={{ width: '9%' }} /><col style={{ width: '11%' }} /><col style={{ width: '9%' }} />
                  <col style={{ width: '10%' }} /><col style={{ width: '8%' }} /><col style={{ width: '8%' }} />
                  <col style={{ width: '3%' }} />
                </colgroup>
                
                  <thead><tr>
                    {['#', 'الوصف *', 'الكمية', 'الوحدة', 'سعر الوحدة', 'خصم البند', 'قبل الضريبة', 'ضريبة 15%', 'الإجمالي', '']
                      .map((h, i) => <th key={i} className={voucherThClass}>{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {(currentInvoice.items || []).map((item, index) => {
                      const line = editorLines[index];
                      const updateItem = (patch: Partial<QuoteItem>) => setCurrentInvoice(prev => ({
                        ...prev,
                        items: (prev.items || []).map((it, i) => i === index ? { ...it, ...patch } : it),
                      }));
                      return (
                        <tr key={item.id || index} id={`invoice-item-${index}`} tabIndex={-1} {...fieldError(`item-${index}`)}>
                          <td className={voucherTdClass} dir="ltr">{index + 1}</td>
                          <td className={`${voucherTdClass} min-w-64 whitespace-normal`}>
                            <input id={index === 0 ? 'invoice-description' : undefined} title="وصف البند" value={item.description}
                              onChange={e => updateItem({ description: e.target.value })}
                              placeholder="وصف السلعة أو الخدمة" className={voucherInputClass} />
                            <input title="تفاصيل البند" value={item.details || ''}
                              onChange={e => updateItem({ details: e.target.value })}
                              placeholder="تفاصيل إضافية (اختياري)" className={`${voucherInputClass} mt-1`} />
                            {index === 0 && errorMessage('description')}{errorMessage(`item-${index}`)}
                          </td>
                          <td className={`${voucherTdClass} w-20`}><input title="الكمية" type="number" min="0.01" step="any" dir="ltr"
                            value={item.quantity} onChange={e => updateItem({ quantity: parseFloat(e.target.value) || 0 })} className={voucherInputClass} /></td>
                          <td className={`${voucherTdClass} w-24`}><input title="الوحدة" value={item.unit || ''}
                            onChange={e => updateItem({ unit: e.target.value })} className={voucherInputClass} /></td>
                          <td className={`${voucherTdClass} w-32`}><input title="سعر الوحدة" type="number" min="0" step="any" dir="ltr"
                            value={item.unitPrice} onChange={e => updateItem({ unitPrice: parseFloat(e.target.value) || 0 })} className={voucherInputClass} /></td>
                          <td className={`${voucherTdClass} w-28`}><input title="خصم البند" type="number" min="0" step="any" dir="ltr"
                            value={item.discount || 0} onChange={e => updateItem({ discount: parseFloat(e.target.value) || 0 })} className={voucherInputClass} /></td>
                          <td className={voucherTdClass} dir="ltr"><span className="whitespace-nowrap">{money(line.taxable)}</span></td>
                          <td className={voucherTdClass} dir="ltr"><span className="whitespace-nowrap">{money(line.taxAmount)}</span></td>
                          <td className={`${voucherTdClass} font-black`} dir="ltr"><span className="whitespace-nowrap">{money(line.total)}</span></td>
                          <td className={voucherTdClass}>
                            <button type="button" title="حذف البند" disabled={(currentInvoice.items || []).length === 1}
                              onClick={() => setCurrentInvoice(prev => ({ ...prev, items: (prev.items || []).filter((_, i) => i !== index) }))}
                              className={`${voucherIconBtnClass} text-red-600 disabled:opacity-40`}><Trash2 size={15} /></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <button type="button" onClick={() => setCurrentInvoice(prev => ({ ...prev, items: [...(prev.items || []), emptyItem()] }))}
                className={`${voucherBtnClass} mt-3`}><Plus size={15} /> إضافة بند</button>
              <div className="mt-3 flex justify-end">
                <table className="w-full max-w-[380px] border-collapse"><tbody>
                  <tr><td className="border border-slate-200 px-3 py-1.5 font-bold text-slate-600">المجموع قبل الخصم</td><td className="border border-slate-200 px-3 py-1.5 font-black" dir="ltr">{money(grossSubtotal)}</td></tr>
                  <tr><td className="border border-slate-200 px-3 py-1.5 font-bold text-slate-600">خصم إجمالي إضافي</td>
                    <td className="border border-slate-200 px-2 py-1"><input title="خصم إجمالي إضافي" type="number" min="0" step="any" dir="ltr"
                      value={currentInvoice.discountAmount || 0}
                      onChange={e => setCurrentInvoice({ ...currentInvoice, discountAmount: parseFloat(e.target.value) || 0 })}
                      className={voucherInputClass} /></td></tr>
                  <tr><td className="border border-slate-200 px-3 py-1.5 font-bold text-slate-600">إجمالي الخصم</td><td className="border border-slate-200 px-3 py-1.5" dir="ltr">{money(totalDiscount)}</td></tr>
                  <tr><td className="border border-slate-200 px-3 py-1.5 font-bold text-slate-600">الخاضع للضريبة</td><td className="border border-slate-200 px-3 py-1.5" dir="ltr">{money(amounts.baseAmount)}</td></tr>
                  <tr><td className="border border-slate-200 px-3 py-1.5 font-bold text-slate-600">ضريبة القيمة المضافة 15%</td><td className="border border-slate-200 px-3 py-1.5" dir="ltr">{money(amounts.taxAmount)}</td></tr>
                  <tr className="bg-brand-teal font-black text-white"><td className="border border-brand-teal px-3 py-2">الإجمالي شامل الضريبة (ر.س)</td><td className="border border-brand-teal px-3 py-2" dir="ltr">{money(amounts.grandTotal)}</td></tr>
                </tbody></table>
              </div>
            </section>

            <div className="grid gap-3 lg:grid-cols-[1fr_240px]">
              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>ملاحظات</h2>
                <textarea title="ملاحظات الفاتورة" rows={3} value={currentInvoice.notes || ''}
                  onChange={e => setCurrentInvoice({ ...currentInvoice, notes: e.target.value })} className={voucherInputClass} />
              </section>
              <div className="grid place-items-center rounded-md border-2 border-dashed border-slate-300 bg-white p-4 text-center font-black text-slate-500">
                رمز QR الضريبي<br />يُولّد ويظهر بعد الإصدار النهائي
              </div>
            </div>
          </fieldset>
        </div>
        <section className="grid gap-2">
          <h2 className="no-print m-0 text-sm font-black text-brand-navy">معاينة الطباعة A4</h2>
          {invoicePaper(currentInvoice, true)}
        </section>
      </>
    ));
  }

  /* ---------------- invoice archive / details ---------------- */
  if (viewMode === 'archive') {
    const invoice = currentInvoice;
    const linkedNotes = allTaxNotes.filter(note => note.originalInvoiceNumber === invoice.number)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const issuedLinked = issuedNotesForInvoice(allTaxNotes, invoice.number);
    const status = STATUS_META[statusOf(invoice)] || STATUS_META.pending;
    return shell(copy('تفاصيل فاتورة ضريبية', 'Tax invoice details'), (
      <>
        <div className="no-print flex flex-wrap items-center gap-2">
          <button onClick={() => { setViewMode('list'); setArchivedInvoice(null); }} className={voucherBtnClass}>
            <ArrowLeft size={16} /> رجوع للفواتير
          </button>
          <b className="text-[15px] font-black text-brand-navy">تفاصيل فاتورة ضريبية</b>
          <VoucherBadge tone={status.tone}>{status.label}</VoucherBadge>
          <span dir="ltr" className="rounded border border-brand-navy px-2.5 py-1 font-black text-brand-navy">{invoice.number}</span>
          <span className="rounded bg-slate-100 px-2 py-1 text-[11px] font-black text-slate-600">مقفل بعد الإصدار</span>
          <DocumentPermissionStrip documentType="invoice" />
          <div className="ms-auto flex flex-wrap gap-2">
            {!canEditInvoices && (
              <button onClick={() => setChangeRequest({ legacyId: invoice.number, number: invoice.number, action: 'edit' })}
                className={voucherBtnClass}>طلب تعديل</button>
            )}
            {!canDeleteInvoices && (
              <button onClick={() => setChangeRequest({ legacyId: invoice.number, number: invoice.number, action: 'delete' })}
                className={`${voucherBtnClass} border-red-300 text-red-700`}>طلب حذف</button>
            )}
            {invoice.status !== 'cancelled' && (
              <>
                <button onClick={() => openNewNote('credit', invoice)} className={voucherBtnClass}><Plus size={15} /> إشعار دائن</button>
                <button onClick={() => openNewNote('debit', invoice)} className={voucherBtnClass}><Plus size={15} /> إشعار مدين</button>
              </>
            )}
            {invoice.status === 'cancelled' && (
              <button disabled={creatingInvoice} onClick={() => { void handleCreateNew(invoice); }} className={voucherBtnClass}>إنشاء فاتورة بديلة</button>
            )}
            {Number(invoice.paidAmount || 0) === 0 && invoice.status !== 'cancelled' && issuedLinked.length === 0 && (
              <button disabled={voiding} onClick={() => { void handleVoidInvoice(invoice); }}
                className={`${voucherBtnClass} border-red-300 text-red-700 hover:bg-red-50`}><X size={15} /> إلغاء بسبب</button>
            )}
            <ShareButton language={language} elementId="printable-area"
              fileName={`فاتورة_${invoice.number}`}
              documentTitle={`فاتورة ضريبية رقم ${invoice.number}`}
              recipientName={invoice.customerName || ''} recipientPhone={invoice.customerPhone}
              documentType="invoice" documentLabel="الفاتورة" documentNumber={invoice.number}
              className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
            <button onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة A4</button>
          </div>
        </div>
        {archiveError && <p role="alert" className="no-print rounded border border-red-200 bg-red-50 p-2.5 font-bold text-red-800">{archiveError}</p>}
        {invoicePaper(invoice, false)}
        <section className={`${voucherSectionClass} no-print`}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={voucherSectionTitleClass}>الإشعارات المرتبطة بالفاتورة</h2>
            {invoice.status !== 'cancelled' && (
              <button onClick={() => openNewNote('credit', invoice)} className={`${voucherBtnClass} ms-auto`}><Plus size={15} /> إشعار جديد</button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-right">
              <thead><tr>
                {['رقم الإشعار', 'النوع', 'التاريخ', 'السبب', 'الضريبة', 'الإجمالي', 'الحالة', 'إجراءات']
                  .map(h => <th key={h} className={voucherThClass}>{h}</th>)}
              </tr></thead>
              <tbody>
                {linkedNotes.map(note => (
                  <tr key={note.id} className="hover:bg-slate-50">
                    <td className={`${voucherTdClass} font-black text-brand-navy`} dir="ltr">{note.number || 'مسودة'}</td>
                    <td className={voucherTdClass}><VoucherBadge tone={note.kind === 'credit' ? 'out' : 'in'}>{note.kind === 'credit' ? 'دائن' : 'مدين'}</VoucherBadge></td>
                    <td className={voucherTdClass} dir="ltr">{note.date}</td>
                    <td className={`${voucherTdClass} whitespace-normal`}>{note.reason}</td>
                    <td className={voucherTdClass} dir="ltr">{money(note.taxAmount || 0)}</td>
                    <td className={`${voucherTdClass} font-black`} dir="ltr">{money(note.grandTotal || 0)} ر.س</td>
                    <td className={voucherTdClass}><VoucherBadge tone={note.status === 'issued' ? 'ok' : 'draft'}>{note.status === 'issued' ? 'صادر' : 'مسودة'}</VoucherBadge></td>
                    <td className={voucherTdClass}><button title="عرض الإشعار" aria-label="عرض الإشعار" onClick={() => openNote(note)} className={voucherIconBtnClass}><Eye size={15} /></button></td>
                  </tr>
                ))}
                {linkedNotes.length === 0 && <tr><td colSpan={8} className="px-2 py-8 text-center font-bold text-slate-400">لا إشعارات مرتبطة بهذه الفاتورة</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </>
    ));
  }

  /* ---------------- tax note editor / archive ---------------- */
  if ((viewMode === 'note-editor' || viewMode === 'note-archive') && currentNote) {
    const note = currentNote;
    const issued = note.status === 'issued';
    const before = noteOriginal
      ? adjustedOf(noteOriginal, allTaxNotes.filter(n => n.id !== note.id))
      : null;
    const afterRemaining = before
      ? before.remaining + (note.kind === 'debit' ? noteAmounts.grandTotal : -noteAmounts.grandTotal)
      : 0;
    const liveValidation = !issued && noteOriginal
      ? validateTaxNoteAgainstInvoice({ note, invoice: { ...noteOriginal, openingPaidAmount: 0 }, notes: allTaxNotes })
      : '';
    const setNote = (patch: Partial<TaxNoteData>) => setCurrentNote(prev => prev ? { ...prev, ...patch } : prev);
    const noteLines = allocateInvoiceLineTaxes(note.items || [], note.discountAmount, note.isTaxInclusive);

    return shell(note.kind === 'credit' ? 'إشعار دائن ضريبي' : 'إشعار مدين ضريبي', (
      <>
        <div className="no-print flex flex-wrap items-center gap-2">
          <button onClick={() => {
            if (noteOriginal && viewMode === 'note-archive') openArchivedInvoice(noteOriginal);
            else { setListTab('notes'); setViewMode('list'); }
          }} className={voucherBtnClass}><ArrowLeft size={16} /> {noteOriginal && issued ? 'رجوع للفاتورة' : 'رجوع للإشعارات'}</button>
          {!issued && (
            <div className="flex gap-1.5" role="group" aria-label="نوع الإشعار">
              {(['credit', 'debit'] as const).map(kind => (
                <button key={kind} onClick={() => setNote({ kind })} aria-pressed={note.kind === kind}
                  className={`min-h-10 rounded border px-3.5 py-1.5 font-extrabold sm:min-h-8 ${note.kind === kind ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
                  {kind === 'credit' ? 'إشعار دائن' : 'إشعار مدين'}
                </button>
              ))}
            </div>
          )}
          <VoucherBadge tone={issued ? 'ok' : 'draft'}>{issued ? 'صادر' : 'مسودة'}</VoucherBadge>
          {note.number && <span dir="ltr" className="rounded border border-brand-navy px-2.5 py-1 font-black text-brand-navy">{note.number}</span>}
          <div className="ms-auto flex flex-wrap gap-2">
            {!issued && (
              <button disabled={savingNote} onClick={() => { void deleteDraftNote(); }}
                className={`${voucherBtnClass} border-red-300 text-red-700 hover:bg-red-50`}><Trash2 size={15} /> حذف المسودة</button>
            )}
            <button disabled={!issued || noteDirty} title={!issued ? 'أصدر الإشعار أولًا' : undefined}
              onClick={() => { void printDocument(); }} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
            <ShareButton disabled={!issued || noteDirty} disabledTitle="أصدر الإشعار أولًا"
              language={language} elementId="printable-area"
              fileName={`${note.kind === 'credit' ? 'إشعار-دائن' : 'إشعار-مدين'}_${note.number || 'مسودة'}`}
              documentTitle={`${note.kind === 'credit' ? 'إشعار دائن' : 'إشعار مدين'} ${note.number || ''}`}
              recipientName={note.customerName} recipientPhone={note.customerPhone}
              documentType="invoice"
              className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
            {!issued && (
              <>
                <button disabled={savingNote} onClick={() => { void saveNote(false); }} className={voucherBtnNavyClass}>
                  <Save size={15} /> {savingNote ? 'جارٍ الحفظ…' : 'حفظ كمسودة'}
                </button>
                <button disabled={savingNote} onClick={() => { void saveNote(true); }} className={voucherBtnPrimaryClass}>
                  <Save size={15} /> {savingNote ? 'جارٍ الإصدار…' : 'إصدار نهائي مع QR'}
                </button>
              </>
            )}
          </div>
        </div>

        {!issued && (
          <p className="no-print rounded border border-amber-200 bg-amber-50 p-2.5 text-center font-bold text-amber-900">
            الإصدار نهائي: لا تعديل ولا حذف بعده. الطباعة والمشاركة معطلة حتى الإصدار، والترقيم مستقل للإشعارات الدائنة والمدينة.
          </p>
        )}
        {(noteError || liveValidation) && (
          <p role="alert" className="no-print rounded border border-red-200 bg-red-50 p-2.5 font-bold text-red-800">
            {noteError || liveValidation}
          </p>
        )}

        {!issued && (
          <div className="no-print grid gap-3">
            <fieldset disabled={savingNote} className="grid min-w-0 gap-3">
              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>بيانات الإشعار {note.kind === 'credit' ? 'الدائن' : 'المدين'}</h2>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  <div><label className={voucherLabelClass}>الفاتورة الأصلية *</label>
                    <select title="الفاتورة الأصلية" value={note.originalInvoiceNumber} className={voucherInputClass}
                      onChange={e => {
                        const invoice = (invoices as InvoiceData[]).find(inv => inv.number === e.target.value);
                        if (invoice) setNote({
                          originalInvoiceNumber: invoice.number,
                          customerId: invoice.customerId,
                          customerName: invoice.customerName,
                          customerVatNumber: invoice.customerVatNumber || '',
                          customerAddress: invoice.customerAddress || '',
                          customerPhone: invoice.customerPhone || '',
                          invoiceType: invoice.type || 'standard',
                        });
                      }}>
                      <option value="" disabled>— اختر فاتورة صادرة —</option>
                      {(invoices as InvoiceData[]).filter(invoice => invoice.status !== 'cancelled')
                        .map(invoice => <option key={invoice.number} value={invoice.number}>{invoice.number} — {invoice.customerName}</option>)}
                    </select></div>
                  <div><label className={voucherLabelClass}>العميل</label>
                    <input title="العميل" value={note.customerName} disabled className={voucherInputClass} /></div>
                  <div><label className={voucherLabelClass}>سبب الإشعار *</label>
                    <select title="سبب الإشعار" value={note.reason} onChange={e => setNote({ reason: e.target.value })} className={voucherInputClass}>
                      <option value="" disabled>— اختر السبب —</option>
                      {NOTE_REASONS.map(reason => <option key={reason} value={reason}>{reason}</option>)}
                    </select></div>
                  <div><label className={voucherLabelClass}>تاريخ الإصدار</label>
                    <input title="تاريخ الإشعار" type="date" value={note.date}
                      onChange={e => setNote({ date: e.target.value })} className={voucherInputClass} /></div>
                  <div className="sm:col-span-2"><label className={voucherLabelClass}>تفاصيل السبب</label>
                    <input title="تفاصيل سبب الإشعار" value={note.reasonDetails || ''}
                      onChange={e => setNote({ reasonDetails: e.target.value })}
                      placeholder="تفاصيل إضافية تظهر في الإشعار" className={voucherInputClass} /></div>
                  <div><label className={voucherLabelClass}>الأسعار</label>
                    <select title="طريقة احتساب أسعار الإشعار" value={note.isTaxInclusive ? 'inclusive' : 'exclusive'}
                      onChange={e => setNote({ isTaxInclusive: e.target.value === 'inclusive' })} className={voucherInputClass}>
                      <option value="exclusive">قبل الضريبة + 15%</option>
                      <option value="inclusive">شاملة الضريبة 15%</option>
                    </select></div>
                </div>
              </section>

              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>بنود التعديل</h2>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] border-collapse text-right">
                    <thead><tr>
                      {['#', 'الوصف *', 'الكمية', 'الوحدة', 'سعر الوحدة', 'خصم البند', 'قبل الضريبة', 'ضريبة 15%', 'الإجمالي', '']
                        .map((h, i) => <th key={i} className={voucherThClass}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {(note.items || []).map((item, index) => {
                        const line = noteLines[index];
                        const updateItem = (patch: Partial<QuoteItem>) => setNote({
                          items: (note.items || []).map((it, i) => i === index ? { ...it, ...patch } : it),
                        });
                        return (
                          <tr key={item.id || index}>
                            <td className={voucherTdClass} dir="ltr">{index + 1}</td>
                            <td className={`${voucherTdClass} min-w-64 whitespace-normal`}>
                              <input title="وصف بند الإشعار" value={item.description}
                                onChange={e => updateItem({ description: e.target.value })}
                                placeholder={`وصف التعديل — ${note.originalInvoiceNumber || 'الفاتورة الأصلية'}`} className={voucherInputClass} />
                              <input title="تفاصيل بند الإشعار" value={item.details || ''}
                                onChange={e => updateItem({ details: e.target.value })}
                                placeholder="تفاصيل إضافية (اختياري)" className={`${voucherInputClass} mt-1`} />
                            </td>
                            <td className={`${voucherTdClass} w-20`}><input title="كمية بند الإشعار" type="number" min="0.01" step="any" dir="ltr"
                              value={item.quantity} onChange={e => updateItem({ quantity: parseFloat(e.target.value) || 0 })} className={voucherInputClass} /></td>
                            <td className={`${voucherTdClass} w-24`}><input title="وحدة بند الإشعار" value={item.unit || ''}
                              onChange={e => updateItem({ unit: e.target.value })} className={voucherInputClass} /></td>
                            <td className={`${voucherTdClass} w-32`}><input title="سعر وحدة بند الإشعار" type="number" min="0" step="any" dir="ltr"
                              value={item.unitPrice} onChange={e => updateItem({ unitPrice: parseFloat(e.target.value) || 0 })} className={voucherInputClass} /></td>
                            <td className={`${voucherTdClass} w-28`}><input title="خصم بند الإشعار" type="number" min="0" step="any" dir="ltr"
                              value={item.discount || 0} onChange={e => updateItem({ discount: parseFloat(e.target.value) || 0 })} className={voucherInputClass} /></td>
                            <td className={voucherTdClass} dir="ltr"><span className="whitespace-nowrap">{money(line.taxable)}</span></td>
                            <td className={voucherTdClass} dir="ltr"><span className="whitespace-nowrap">{money(line.taxAmount)}</span></td>
                            <td className={`${voucherTdClass} font-black`} dir="ltr"><span className="whitespace-nowrap">{money(line.total)}</span></td>
                            <td className={voucherTdClass}>
                              <button type="button" title="حذف بند الإشعار" disabled={(note.items || []).length === 1}
                                onClick={() => setNote({ items: (note.items || []).filter((_, i) => i !== index) })}
                                className={`${voucherIconBtnClass} text-red-600 disabled:opacity-40`}><Trash2 size={15} /></button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <button type="button" onClick={() => setNote({ items: [...(note.items || []), emptyItem()] })}
                  className={`${voucherBtnClass} mt-3`}><Plus size={15} /> إضافة بند</button>
                <div className="mt-3 flex justify-end">
                  <table className="w-full max-w-[420px] border-collapse"><tbody>
                    <tr><td className="border border-slate-200 px-3 py-1.5 font-bold text-slate-600">الخاضع للضريبة</td><td className="border border-slate-200 px-3 py-1.5" dir="ltr">{money(noteAmounts.subtotal)}</td></tr>
                    <tr><td className="border border-slate-200 px-3 py-1.5 font-bold text-slate-600">ضريبة القيمة المضافة 15%</td><td className="border border-slate-200 px-3 py-1.5" dir="ltr">{money(noteAmounts.taxAmount)}</td></tr>
                    <tr className="bg-brand-teal font-black text-white"><td className="border border-brand-teal px-3 py-2">إجمالي الإشعار {note.kind === 'credit' ? 'الدائن' : 'المدين'} (ر.س)</td><td className="border border-brand-teal px-3 py-2" dir="ltr">{money(noteAmounts.grandTotal)}</td></tr>
                    {before && (
                      <tr><td className="border border-slate-200 px-3 py-1.5 font-bold text-slate-600">
                        {note.kind === 'credit' ? 'يُخصم من متبقي الفاتورة الأصلية' : 'يُضاف إلى متبقي الفاتورة الأصلية'}
                      </td><td className="border border-slate-200 px-3 py-1.5 font-black" dir="ltr">{money(before.remaining)} ← {money(afterRemaining)}</td></tr>
                    )}
                  </tbody></table>
                </div>
              </section>
            </fieldset>
          </div>
        )}

        <section className="grid gap-2">
          <h2 className="no-print m-0 text-sm font-black text-brand-navy">معاينة الطباعة A4</h2>
          {notePaper(note)}
        </section>
        <p className="no-print rounded border border-emerald-200 bg-emerald-50 p-2.5 text-center font-bold text-emerald-900">
          عند الإصدار يُربط الإشعار بالفاتورة الأصلية، ويعدّل متبقيها ورصيد العميل وضريبة المخرجات، ولا يتجاوز الإشعار الدائن إجمالي الفاتورة المعدّل.
        </p>
      </>
    ));
  }

  return shell(copy('فواتير الضريبة', 'Tax invoices'), (
    <p className="rounded-md border border-slate-300 bg-white p-6 text-center font-bold text-slate-500">اختر فاتورة من القائمة.</p>
  ));
};
