import React, { useEffect, useMemo, useRef, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import {
  ArrowLeft, Building2, CalendarClock, Download, Edit, Eye, FileText, Mail, MapPin,
  MessageSquare, Phone, Plus, Printer, Save, Search, Trash2, UserCheck,
} from 'lucide-react';
import type {
  CompanyConfig, Customer, CustomerContact, CustomerNote, CustomerStatus, InvoiceData, ReceiptData, TaxNoteData,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useSales } from '../contexts/SalesContext.tsx';
import { useMaintenance } from '../contexts/MaintenanceContext';
import { useProject } from '../contexts/ProjectContext';
import { useData } from '../contexts/DataContext.tsx';
import { getSalesInvoiceTotal } from '../lib/financialCalculations';
import { belongsToCustomer } from '../lib/customerMatching.mjs';
import { adjustedInvoiceAmounts, derivedInvoiceStatus } from '../lib/taxNotes.mjs';
import { computeReceivables } from '../lib/managerDashboard.mjs';
import { customerDataQuality } from '../lib/consistency.mjs';
import { displayQuoteStatus } from '../lib/quotes.mjs';
import { CustomerSites } from './CustomerSites';
import { ShareButton } from './ShareButton';
import {
  VoucherBadge, voucherBtnClass, voucherBtnNavyClass, voucherBtnPrimaryClass, voucherFontStyle,
  voucherIconBtnClass, voucherInputClass, voucherLabelClass, voucherSectionClass,
  voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from './VoucherPrint.tsx';
import { ListPager, pageSlice } from './PagedList.tsx';
import { useConfirm } from './AppFeedback.tsx';

/* Approved JEELCO Finance customers design: same layout language as the
   approved vouchers/purchases (Al Amana structure, JEELCO identity). */

const STATUS_LABELS: Record<CustomerStatus, { label: string; tone: 'in' | 'out' | 'ok' | 'draft' | 'neutral' }> = {
  new: { label: 'عميل جديد', tone: 'in' },
  contacted: { label: 'تم التواصل', tone: 'neutral' },
  meeting_scheduled: { label: 'موعد معاينة', tone: 'draft' },
  proposal_sent: { label: 'تم إرسال عرض', tone: 'in' },
  negotiation: { label: 'مفاوضات', tone: 'draft' },
  contracted: { label: 'تم التعاقد', tone: 'ok' },
  lost: { label: 'لم يتم الاتفاق', tone: 'neutral' },
};

const TYPE_LABELS: Record<Customer['type'], string> = {
  individual: 'فرد', company: 'شركة', contractor: 'مقاول',
};

const NOTE_TYPE_LABELS: Record<CustomerNote['type'], string> = {
  note: 'ملاحظة', call: 'مكالمة', meeting: 'اجتماع', email: 'بريد',
};

// Legacy/imported records may carry a status outside the current enum
// (e.g. 'active'); render a neutral badge instead of crashing the screen.
const statusMeta = (status: unknown) =>
  (STATUS_LABELS as Record<string, { label: string; tone: 'in' | 'out' | 'ok' | 'draft' | 'neutral' }>)[String(status)]
  || { label: String(status || 'غير معروف'), tone: 'neutral' as const };
const typeLabel = (type: unknown) =>
  (TYPE_LABELS as Record<string, string>)[String(type)] || String(type || 'غير معروف');
const noteTypeLabel = (type: unknown) =>
  (NOTE_TYPE_LABELS as Record<string, string>)[String(type)] || String(type || 'ملاحظة');

const INVOICE_STATUS: Record<string, { label: string; tone: 'ok' | 'draft' | 'out' | 'neutral' }> = {
  paid: { label: 'مدفوعة', tone: 'ok' },
  partial: { label: 'مدفوعة جزئيًا', tone: 'draft' },
  pending: { label: 'مستحقة', tone: 'draft' },
  overdue: { label: 'متأخرة', tone: 'out' },
  cancelled: { label: 'ملغاة', tone: 'neutral' },
};

const QUOTE_STATUS: Record<string, { label: string; tone: 'in' | 'ok' | 'out' | 'neutral' }> = {
  draft: { label: 'مسودة', tone: 'neutral' },
  sent: { label: 'بانتظار الرد', tone: 'in' },
  accepted: { label: 'مقبول', tone: 'ok' },
  rejected: { label: 'مرفوض', tone: 'out' },
  expired: { label: 'منتهي الصلاحية', tone: 'out' },
  converted: { label: 'محوَّل', tone: 'ok' },
};

type ViewMode = 'list' | 'form' | 'profile' | 'statement';
type ProfileTab = 'summary' | 'invoices' | 'quotes' | 'receipts' | 'statement' | 'contacts' | 'sites' | 'followup';
type ListTab = 'all' | 'due' | 'followup';

interface Transaction {
  date: string;
  type: 'invoice' | 'opening' | 'receipt' | 'tax-note';
  number: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
}

const money = (amount: number) => amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyShort = (amount: number) => amount.toLocaleString('en-US', { maximumFractionDigits: 0 });

function normalized(value = '') {
  return (value || '').normalize('NFKC')
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776))
    .trim().toLowerCase();
}
function phoneKey(value = '') {
  return normalized(value).replace(/[^0-9]/g, '').replace(/^(?:00966|966)(?=5)/, '0');
}
function matchesCustomer(customer: Customer, term: string) {
  const query = normalized(term);
  if (!query) return true;
  const phone = /^[+0-9() -]+$/.test(query) ? phoneKey(query) : '';
  return [customer.fullName, customer.companyName, customer.vatNumber, customer.nationalId,
    customer.nationalAddressShort, customer.primaryContactName, customer.email]
    .some(value => normalized(value || '').includes(query))
    || Boolean(phone && phoneKey(customer.phone).includes(phone))
    || (customer.contacts || []).some(contact => normalized(contact.name).includes(query)
      || Boolean(phone && phoneKey(contact.phone || '').includes(phone)));
}
function isDuplicate(a: Customer, b: Customer) {
  return normalized(a.fullName) === normalized(b.fullName)
    || Boolean(phoneKey(a.phone) && phoneKey(a.phone) === phoneKey(b.phone))
    || Boolean(normalized(a.vatNumber || '') && normalized(a.vatNumber || '') === normalized(b.vatNumber || ''))
    || Boolean(normalized(a.nationalId || '') && normalized(a.nationalId || '') === normalized(b.nationalId || ''));
}

/** Quote belongs by customerId; legacy quotes fall back to a unique name only. */
export function quoteBelongsToCustomer(quote: any, customer: Customer, customers: Customer[]) {
  const linkedId = quote?.details?.customerId || quote?.customerId;
  if (linkedId) return linkedId === customer.id;
  return quote?.details?.customerName?.trim() === customer.fullName.trim()
    && customers.filter(c => c.fullName.trim() === customer.fullName.trim()).length === 1;
}
function quoteTotal(quote: any) {
  const subtotal = (quote?.items || []).reduce((sum: number, item: any) => sum + (Number(item.total) || 0), 0);
  return subtotal * (1 + (Number(quote?.details?.taxRate) || 0) / 100);
}

// Business dates follow Asia/Riyadh regardless of the device timezone.
const riyadhToday = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

function blankCustomer(): Customer {
  return {
    id: `C-${crypto.randomUUID()}`, fullName: '', phone: '', email: '', address: '',
    type: 'individual', status: 'new', companyName: '', vatNumber: '', nationalId: '',
    nationalAddressShort: '', primaryContactName: '', contacts: [],
    createdAt: riyadhToday(), lastContactDate: '', notes: [],
    followUpOwner: '', followUpDate: '',
  };
}
function withDefaults(customer: Customer): Customer {
  return {
    ...blankCustomer(), ...customer,
    contacts: Array.isArray(customer.contacts) ? customer.contacts : [],
    notes: Array.isArray(customer.notes) ? customer.notes : [],
  };
}

export const CustomerModule: React.FC<{ statementOnly?: boolean }> = ({ statementOnly = false }) => {
  const confirmAction = useConfirm();
  const { config: globalConfig } = useData();
  const { customers: rawCustomers, quotes, invoices: allInvoices, receipts: allReceipts, taxNotes: allTaxNotes, saveSalesRecord, deleteSalesRecord } = useSales();
  const { contracts: maintenanceContracts, tickets, assets } = useMaintenance();
  const { contracts: projectContracts, claims, warranties, projects } = useProject();
  const { currentUser } = useAuth();

  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [listPage, setListPage] = useState(1);
  const [profileTab, setProfileTab] = useState<ProfileTab>('summary');
  const [listTab, setListTab] = useState<ListTab>('all');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerStatus | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<Customer['type'] | 'all'>('all');
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'due' | 'settled' | 'credit'>('all');
  const [config, setConfig] = useState<CompanyConfig | null>(null);
  // Realtime customer payloads drop contacts/company fields (they ride in
  // notes.__customerMeta and dedicated columns). Merge them back from the
  // payload meta and from the last complete copy instead of losing them
  // until the next reload.
  const completeCustomers = useRef(new Map<string, Customer>());
  const customers = useMemo(() => (rawCustomers as Customer[]).map(raw => {
    const meta: any = ((Array.isArray(raw.notes) ? raw.notes : []) as any[])
      .find((n: any) => n?.__customerMeta)?.__customerMeta || {};
    const cached = completeCustomers.current.get(raw.id);
    const merged: Customer = {
      ...raw,
      companyName: raw.companyName || meta.companyName || cached?.companyName || '',
      nationalAddressShort: raw.nationalAddressShort || meta.nationalAddressShort
        || cached?.nationalAddressShort || '',
      primaryContactName: raw.primaryContactName || meta.primaryContactName
        || cached?.primaryContactName || '',
      contacts: (Array.isArray(raw.contacts) && raw.contacts.length)
        ? raw.contacts
        : (Array.isArray(meta.contacts) && meta.contacts.length)
          ? meta.contacts
          : (cached?.contacts || []),
      notes: (Array.isArray(raw.notes) ? raw.notes : []).filter((n: any) => !n?.__customerMeta),
    };
    completeCustomers.current.set(raw.id, merged);
    return merged;
  }), [rawCustomers]);

  const [formData, setFormData] = useState<Customer>(blankCustomer);
  const [formSnapshot, setFormSnapshot] = useState('');
  const [formSaved, setFormSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newNote, setNewNote] = useState('');
  const [noteType, setNoteType] = useState<CustomerNote['type']>('note');
  const [statementFrom, setStatementFrom] = useState('');
  const [statementTo, setStatementTo] = useState('');
  const customerSaving = useRef(false);

  // Resolved cloud config only; the legacy cache may hold expired
  // signed logo/stamp URLs.
  useEffect(() => {
    if (globalConfig) setConfig(globalConfig);
  }, [globalConfig]);

  const persistCustomer = async (customer: Customer, previous: Customer | null) => {
    if (customerSaving.current) return false;
    customerSaving.current = true;
    setSaving(true);
    try {
      // The stored notes end with a __customerMeta envelope; reconstruct it
      // from the previous customer so the concurrency guard can match after
      // a reload (the UI notes alone never matched the database copy).
      const previousGuard = previous ? {
        status: previous.status,
        notes: [
          ...(Array.isArray(previous.notes) ? previous.notes.filter((n: any) => !n?.__customerMeta) : []),
          { __customerMeta: {
            companyName: previous.companyName || '',
            nationalAddressShort: previous.nationalAddressShort || '',
            primaryContactName: previous.primaryContactName || '',
            contacts: Array.isArray(previous.contacts) ? previous.contacts : [],
          } },
        ],
      } : undefined;
      const saved = await saveSalesRecord('jilco_customers', customer.id, customer, previousGuard);
      if (!saved) alert('تعذر تأكيد الحفظ. تحقق من الاتصال والتحديثات الأخيرة على ملف العميل ثم أعد المحاولة.');
      return saved;
    } finally {
      customerSaving.current = false;
      setSaving(false);
    }
  };

  /* ---- financials ---- */
  const buildStatement = (customer: Customer) => {
    const duplicateName = customers.filter(c => c.fullName === customer.fullName).length > 1;
    const ambiguousRecords = duplicateName
      ? allInvoices.filter((i: InvoiceData) => i.status !== 'cancelled' && !i.customerId && i.customerName === customer.fullName).length
        + allReceipts.filter((r: ReceiptData) => !r.customerId && r.receivedFrom === customer.fullName).length
        + quotes.filter((q: any) => !(q.details?.customerId || q.customerId) && q.details?.customerName?.trim() === customer.fullName.trim()).length
      : 0;
    const invoiceTransactions = allInvoices
      .filter((i: InvoiceData) => i.status !== 'cancelled' && belongsToCustomer(i, customer, customers, 'customerName'))
      .flatMap((invoice: InvoiceData) => {
        const rows: Array<Omit<Transaction, 'balance'>> = [{
          date: invoice.date, type: 'invoice', number: invoice.number,
          description: 'فاتورة مبيعات ضريبية', debit: getSalesInvoiceTotal(invoice), credit: 0,
        }];
        const openingPaid = Number(invoice.openingPaidAmount) || 0;
        if (openingPaid > 0) rows.push({
          date: invoice.date, type: 'opening', number: invoice.number,
          description: 'مدفوعات تاريخية مسجلة على الفاتورة', debit: 0, credit: openingPaid,
        });
        return rows;
      });
    const cancelledInvoiceNumbers = new Set(allInvoices
      .filter((i: InvoiceData) => i.status === 'cancelled').map((i: InvoiceData) => i.number));
    const receiptTransactions = allReceipts
      .filter((r: ReceiptData) => belongsToCustomer(r, customer, customers, 'receivedFrom')
        && !(r.invoiceId && cancelledInvoiceNumbers.has(r.invoiceId)))
      .map((r: ReceiptData) => ({
        date: r.date, type: 'receipt' as const, number: r.number,
        description: `${r.invoiceId ? `دفعة على الفاتورة ${r.invoiceId}` : (r.forReason || 'دفعة غير مخصصة')} — ${r.paymentMethod === 'cash' ? 'نقدًا' : r.paymentMethod === 'check' ? 'شيك' : 'تحويل بنكي'}`,
        debit: 0, credit: Number(r.amount) || 0,
      }));
    const taxNoteTransactions = (allTaxNotes as TaxNoteData[])
      .filter(note => note.status === 'issued' && belongsToCustomer(note, customer, customers, 'customerName')
        && !cancelledInvoiceNumbers.has(note.originalInvoiceNumber))
      .map(note => ({
        date: note.date, type: 'tax-note' as const, number: note.number || note.id,
        description: `${note.kind === 'credit' ? 'إشعار دائن ضريبي' : 'إشعار مدين ضريبي'} على الفاتورة ${note.originalInvoiceNumber} — ${note.reason}`,
        debit: note.kind === 'debit' ? Number(note.grandTotal) || 0 : 0,
        credit: note.kind === 'credit' ? Number(note.grandTotal) || 0 : 0,
      }));
    let running = 0;
    const typeOrder = { invoice: 0, opening: 1, receipt: 2, 'tax-note': 3 };
    const transactions: Transaction[] = [...invoiceTransactions, ...receiptTransactions, ...taxNoteTransactions]
      .sort((a, b) => a.date.localeCompare(b.date) || typeOrder[a.type] - typeOrder[b.type] || a.number.localeCompare(b.number))
      .map(t => ({ ...t, balance: running += t.debit - t.credit }));
    const totalDebit = transactions.reduce((s, t) => s + t.debit, 0);
    const totalCredit = transactions.reduce((s, t) => s + t.credit, 0);
    return { transactions, totalDebit, totalCredit, balance: totalDebit - totalCredit, ambiguousRecords };
  };

  const balances = useMemo(() => {
    const map = new Map<string, number>();
    for (const customer of customers as Customer[]) map.set(customer.id, buildStatement(customer).balance);
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, allInvoices, allReceipts, allTaxNotes, quotes]);

  const customerInvoices = (customer: Customer) => (allInvoices as InvoiceData[])
    .filter(i => belongsToCustomer(i, customer, customers, 'customerName'))
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
  const customerReceipts = (customer: Customer) => (allReceipts as ReceiptData[])
    .filter(r => belongsToCustomer(r, customer, customers, 'receivedFrom'))
    .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
  const customerTaxNotes = (customer: Customer) => (allTaxNotes as TaxNoteData[])
    .filter(note => belongsToCustomer(note, customer, customers, 'customerName'))
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.number || '').localeCompare(String(a.number || '')));
  const customerQuotes = (customer: Customer) => quotes
    .filter((q: any) => quoteBelongsToCustomer(q, customer, customers))
    .sort((a: any, b: any) => String(b.details?.date || '').localeCompare(String(a.details?.date || '')));
  const invoicePaid = (invoice: InvoiceData) =>
    (Number(invoice.openingPaidAmount) || 0)
    + (allReceipts as ReceiptData[]).filter(r => r.invoiceId === invoice.number).reduce((s, r) => s + (Number(r.amount) || 0), 0);

  /** Linked documents that block deleting a customer. */
  const linkedCounts = (customer: Customer) => {
    const uniqueName = customers.filter(c => c.fullName.trim() === customer.fullName.trim()).length === 1;
    const counts: Array<[string, number]> = [
      ['فاتورة', customerInvoices(customer).length],
      ['سند قبض', customerReceipts(customer).length],
      ['إشعار ضريبي', customerTaxNotes(customer).length],
      ['عرض سعر', customerQuotes(customer).length],
      ['عقد صيانة', maintenanceContracts.filter(c => c.customerId === customer.id).length],
      ['بلاغ صيانة', tickets.filter(t => t.customerId === customer.id).length],
      ['مصعد مسجل', assets.filter(a => a.customerId === customer.id).length],
      ['مطالبة مالية', claims.filter((c: any) => c.customerId === customer.id).length],
      ['مشروع', (projects || []).filter((record: any) => {
        const project = record?.data && typeof record.data === 'object' ? record.data : record;
        return project?.customerId === customer.id;
      }).length],
      ['عقد مشروع', projectContracts.filter((c: any) => c.customerId === customer.id
        || (uniqueName && c.secondPartyName?.trim() === customer.fullName.trim())).length],
      ['شهادة ضمان', warranties.filter((w: any) => uniqueName && w.customerName?.trim() === customer.fullName.trim()).length],
    ];
    return counts.filter(([, count]) => count > 0);
  };

  const today = riyadhToday();
  const dueFollowUps = (customers as Customer[]).filter(c => c.followUpDate && c.followUpDate <= today);
  const dueCustomers = (customers as Customer[]).filter(c => (balances.get(c.id) || 0) > 0.005);
  const totalDue = dueCustomers.reduce((s, c) => s + (balances.get(c.id) || 0), 0);
  // Same receivables source as home/manager (package C): the balance
  // column is the invoice statement only; open claims sit on top.
  const receivables = useMemo(() => computeReceivables(
    { invoices: allInvoices, claims, taxNotes: allTaxNotes }, riyadhToday()),
  [allInvoices, claims, allTaxNotes]);
  // Detection only: flags likely test/duplicate/incomplete customer
  // records for the manager. Nothing is edited or deleted from here.
  const dataQuality = useMemo(() => customerDataQuality(customers), [customers]);
  const isManager = ['admin', 'manager'].includes(currentUser?.role || '');

  const filteredCustomers = (customers as Customer[]).filter(customer => {
    const balance = balances.get(customer.id) || 0;
    return matchesCustomer(customer, searchTerm)
      && (statusFilter === 'all' || customer.status === statusFilter)
      && (typeFilter === 'all' || customer.type === typeFilter)
      && (balanceFilter === 'all'
        || (balanceFilter === 'due' && balance > 0.005)
        || (balanceFilter === 'settled' && Math.abs(balance) <= 0.005)
        || (balanceFilter === 'credit' && balance < -0.005))
      && (listTab === 'all'
        || (listTab === 'due' && balance > 0.005)
        || (listTab === 'followup' && Boolean(customer.followUpDate && customer.followUpDate <= today)));
  });

  /* ---- actions ---- */
  const openForm = (customer: Customer | null) => {
    const data = customer ? withDefaults(customer) : blankCustomer();
    setFormData(data);
    setFormSnapshot(JSON.stringify(data));
    setFormSaved(Boolean(customer));
    setSelectedCustomer(customer);
    setViewMode('form');
  };
  const openProfile = (customer: Customer, tab: ProfileTab = 'summary') => {
    setSelectedCustomer(withDefaults(customer));
    setProfileTab(tab);
    setViewMode('profile');
  };
  const formDirty = JSON.stringify(formData) !== formSnapshot;

  // Ctrl+P must not print an unsaved customer form/statement draft.
  useEffect(() => {
    const blockDraftPrint = (event: KeyboardEvent) => {
      if (viewMode === 'form' && formDirty
        && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        alert('احفظ العميل أولًا؛ لا تُطبع المسودة.');
      }
    };
    window.addEventListener('keydown', blockDraftPrint);
    return () => window.removeEventListener('keydown', blockDraftPrint);
  });

  const handleSaveCustomer = async () => {
    if (!formData.fullName.trim() || !formData.phone.trim()) return alert('الاسم ورقم الجوال حقول إلزامية');
    const existing = (customers as Customer[]).find(c => c.id === formData.id) || null;
    if (!existing) {
      const duplicate = (customers as Customer[]).find(c => isDuplicate(c, formData));
      if (duplicate && !(await confirmAction({ title: 'إنشاء ملف عميل مستقل', message: `يوجد ملف مشابه باسم ${duplicate.fullName} (${duplicate.phone}). سيُنشأ ملف مستقل رغم التشابه.`, confirmLabel: 'إنشاء ملف مستقل' }))) return;
    }
    const finalData: Customer = {
      ...formData,
      fullName: formData.fullName.trim(), phone: formData.phone.trim(),
      contacts: (formData.contacts || []).filter(c => c.name.trim() || c.phone?.trim() || c.email?.trim()),
    };
    if (!existing && finalData.notes.length === 0) {
      finalData.notes = [{ id: crypto.randomUUID(), date: new Date().toISOString(), content: 'تم إنشاء ملف العميل', type: 'note', addedBy: currentUser?.name }];
    }
    if (!await persistCustomer(finalData, existing)) return;
    setFormData(finalData);
    setFormSnapshot(JSON.stringify(finalData));
    setFormSaved(true);
    setSelectedCustomer(finalData);
  };

  const handleDeleteCustomer = async (customer: Customer) => {
    const linked = linkedCounts(customer);
    if (linked.length) {
      alert(`لا يمكن حذف ${customer.fullName} لوجود مستندات مرتبطة: ${linked.map(([label, count]) => `${count} ${label}`).join('، ')}. احذف المستندات أو اربطها بعميل آخر أولًا.`);
      return;
    }
    if (!(await confirmAction({ title: `حذف العميل ${customer.fullName}`, message: 'لا توجد مستندات مرتبطة بهذا العميل، وسيُحذف ملفه.', confirmLabel: 'حذف العميل', danger: true }))) return;
    const deleted = await deleteSalesRecord('jilco_customers', customer.id);
    if (!deleted) { alert('تعذر تأكيد الحذف. تحقق من الاتصال ثم أعد المحاولة.'); return; }
    setViewMode('list');
    setSelectedCustomer(null);
  };

  const updateSelected = async (updated: Customer) => {
    if (!selectedCustomer) return false;
    if (!await persistCustomer(updated, selectedCustomer)) return false;
    setSelectedCustomer(updated);
    return true;
  };

  const handleAddNote = async () => {
    if (!newNote.trim() || !selectedCustomer) return;
    const note: CustomerNote = {
      id: crypto.randomUUID(), date: new Date().toISOString(), content: newNote.trim(),
      addedBy: currentUser?.name, type: noteType,
    };
    const updated = {
      ...selectedCustomer,
      lastContactDate: noteType === 'note' ? selectedCustomer.lastContactDate : today,
      notes: [note, ...selectedCustomer.notes],
    };
    if (await updateSelected(updated)) setNewNote('');
  };

  const handleUpdateStatus = async (status: CustomerStatus) => {
    if (!selectedCustomer || selectedCustomer.status === status) return;
    const note: CustomerNote = {
      id: crypto.randomUUID(), date: new Date().toISOString(),
      content: `تم تغيير الحالة من ${statusMeta(selectedCustomer.status).label} إلى ${statusMeta(status).label}`,
      type: 'note', addedBy: currentUser?.name,
    };
    await updateSelected({ ...selectedCustomer, status, notes: [note, ...selectedCustomer.notes] });
  };

  const exportCsv = () => {
    const rows = [['العميل', 'النوع', 'الجوال', 'البريد', 'الرقم الضريبي', 'السجل/الهوية', 'العنوان الوطني المختصر', 'الحالة', 'الرصيد المستحق', 'آخر تواصل', 'المتابعة القادمة']];
    for (const c of filteredCustomers) rows.push([
      c.fullName, typeLabel(c.type), c.phone, c.email || '', c.vatNumber || '', c.nationalId || '',
      c.nationalAddressShort || '', statusMeta(c.status).label, money(balances.get(c.id) || 0),
      c.lastContactDate || '', c.followUpDate || '',
    ]);
    const csv = '﻿' + rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'عملاء-جيلكو-المالية.csv'; link.click();
    URL.revokeObjectURL(url);
  };

  /* ---- shared shell ---- */
  const shell = (children: React.ReactNode) => (
    <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
      <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
        <h1 className="m-0 text-[15px] font-black text-brand-navy">العملاء</h1>
        <div className="hidden max-w-[420px] flex-1 sm:block">
          <input title="بحث العملاء" type="text" placeholder="بحث بالاسم أو الجوال أو الرقم الضريبي أو السجل…"
            value={searchTerm} onChange={e => { setSearchTerm(e.target.value); if (viewMode !== 'list') setViewMode('list'); }}
            className={voucherInputClass} />
        </div>
        {currentUser?.name && (
          <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
            <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-teal font-black text-white">{currentUser.name.trim().charAt(0) || 'م'}</span>
            <span className="hidden sm:inline">{currentUser.name}</span>
          </div>
        )}
      </header>
      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3 [&>*]:min-w-0 print:max-w-none print:gap-0 print:p-0">{children}</div>
      <nav aria-label="تنقل العملاء" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
        {([
          ['العملاء', () => { setListTab('all'); setViewMode('list'); }, viewMode === 'list' && listTab === 'all'],
          ['عليهم مستحقات', () => { setListTab('due'); setViewMode('list'); }, viewMode === 'list' && listTab === 'due'],
          ['متابعات', () => { setListTab('followup'); setViewMode('list'); }, viewMode === 'list' && listTab === 'followup'],
          ['عميل جديد', () => openForm(null), viewMode === 'form' && !selectedCustomer],
        ] as Array<[string, () => void, boolean]>).map(([label, action, active]) => (
          <button key={label} onClick={action} className={`flex-1 px-1 py-3 text-xs font-extrabold ${active ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>{label}</button>
        ))}
      </nav>
    </div>
  );

  const balanceCell = (balance: number) => (
    <b dir="ltr" className={`tabular-nums ${balance > 0.005 ? 'text-red-700' : balance < -0.005 ? 'text-brand-navy' : 'text-green-700'}`}>
      {moneyShort(Math.abs(balance))} ر.س{balance < -0.005 ? ' دائن' : ''}
    </b>
  );
  const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w.charAt(0)).join('');

  /* ---- statement document (profile tab, statement view, reports) ---- */
  const statementDocument = (customer: Customer) => {
    const statement = buildStatement(customer);
    const inPeriod = statement.transactions.filter(t =>
      (!statementFrom || t.date >= statementFrom) && (!statementTo || t.date <= statementTo));
    const opening = statement.transactions.filter(t => statementFrom && t.date < statementFrom)
      .reduce((s, t) => s + t.debit - t.credit, 0);
    let running = opening;
    const rows = inPeriod.map(t => ({ ...t, balance: running += t.debit - t.credit }));
    const periodDebit = rows.reduce((s, t) => s + t.debit, 0);
    const periodCredit = rows.reduce((s, t) => s + t.credit, 0);
    const closing = opening + periodDebit - periodCredit;
    const balanceLabel = (b: number) => b > 0.005 ? 'مدين' : b < -0.005 ? 'دائن' : 'مسدد';
    const periodLabel = statementFrom || statementTo
      ? `الفترة: ${statementFrom || 'البداية'} إلى ${statementTo || 'اليوم'}`
      : 'كل الحركات المسجلة';
    return (
      <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle}
        className="print-document jf-print-doc jf-customer-statement relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0 print:[&_td]:py-1 print:[&_th]:py-1 print:[&_dt]:py-1 print:[&_dd]:py-1">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
          <div className="flex min-w-0 items-center gap-3">
            {config?.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1 print:h-8" />}
            <div>
              <b className="break-words text-[17px] font-black">{config?.headerTitle || 'جيلكو للمصاعد'}</b>
              <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div>
            </div>
          </div>
          {(config?.commercialRegistration || config?.taxNumber) && (
            <div className="shrink-0 text-left text-[11px] font-bold text-brand-navy-soft">
              {config.commercialRegistration && <div>سجل تجاري<br /><b dir="ltr" className="text-[13px] text-white">{config.commercialRegistration}</b></div>}
              {config.taxNumber && <div>الرقم الضريبي<br /><b dir="ltr" className="text-[13px] text-white">{config.taxNumber}</b></div>}
            </div>
          )}
        </header>

        <div className="mt-4 text-center print:mt-3"><h2 className="m-0 text-[22px] font-black text-brand-navy print:text-[19px]">كشف حساب عميل</h2></div>
        <div className="mb-3.5 flex flex-wrap justify-center gap-x-6 gap-y-1 font-extrabold text-slate-600">
          <span>{periodLabel}</span>
          <span>تاريخ الإصدار: <b dir="ltr" className="text-brand-navy">{today}</b></span>
        </div>

        {statement.ambiguousRecords > 0 && (
          <p role="alert" className="no-print mb-3 rounded border border-amber-300 bg-amber-50 p-2.5 text-xs font-bold text-amber-900">
            يوجد {statement.ambiguousRecords} مستند قديم باسم مطابق لأكثر من عميل. لم يُحتسب في الرصيد؛ اربطه بالعميل الصحيح من محرر الفاتورة أو سند القبض أو عرض السعر لاستكمال الكشف.
          </p>
        )}

        <div className="mb-3.5 grid gap-3 sm:grid-cols-2">
          <dl className="m-0 overflow-hidden rounded border border-slate-300">
            {([
              ['العميل', customer.fullName],
              ['الجوال', customer.phone],
              ...(customer.vatNumber ? [['ضريبي', customer.vatNumber]] : []),
              ...(customer.address ? [['العنوان', customer.address]] : []),
              ...(customer.nationalAddressShort ? [['عنوان وطني', customer.nationalAddressShort]] : []),
            ] as Array<[string, string]>).map(([label, value]) => (
              <div key={label} className="grid grid-cols-[110px_1fr] border-b border-slate-200 last:border-b-0">
                <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                <dd className="m-0 break-words px-3 py-2 font-bold" dir={/^[0-9+ ]+$/.test(value) ? 'ltr' : undefined}>{value}</dd>
              </div>
            ))}
          </dl>
          <div className={`flex flex-col items-center justify-center rounded border px-3.5 py-3 text-center ${closing > 0.005 ? 'border-red-300 bg-red-50' : 'border-brand-teal bg-brand-teal-soft'}`}>
            <span className="text-xs font-black text-slate-600">
              {closing > 0.005 ? 'الرصيد الختامي المستحق على العميل' : closing < -0.005 ? 'الرصيد الختامي الدائن للعميل' : 'الحساب مسدد'}
            </span>
            <b dir="ltr" className={`text-2xl font-black tabular-nums ${closing > 0.005 ? 'text-red-800' : 'text-brand-teal-dark'}`}>{money(Math.abs(closing))} ر.س</b>
            <span className="text-[11px] font-bold text-slate-500">
              إجمالي الفواتير {money(periodDebit)} · إجمالي المقبوضات {money(periodCredit)}
              {Math.abs(opening) > 0.005 ? ` · رصيد افتتاحي ${money(Math.abs(opening))} ${balanceLabel(opening)}` : ''}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto print:overflow-visible">
          <table className="w-full min-w-[640px] table-fixed border-collapse text-right text-[11px] print:min-w-0">
            <colgroup>
              <col style={{ width: '4%' }} /><col style={{ width: '11%' }} /><col style={{ width: '11%' }} />
              <col style={{ width: '14%' }} /><col style={{ width: '22%' }} /><col style={{ width: '12%' }} />
              <col style={{ width: '12%' }} /><col style={{ width: '14%' }} />
            </colgroup>
            <thead>
              <tr>
                <th className={voucherThClass}>م</th><th className={voucherThClass}>التاريخ</th>
                <th className={voucherThClass}>الحركة</th><th className={voucherThClass}>رقم المستند</th>
                <th className={voucherThClass}>البيان</th><th className={voucherThClass}>مدين</th>
                <th className={voucherThClass}>دائن</th><th className={voucherThClass}>الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {Math.abs(opening) > 0.005 && (
                <tr>
                  <td className={voucherTdClass}>—</td>
                  <td className={voucherTdClass} dir="ltr">{statementFrom}</td>
                  <td className={voucherTdClass}><VoucherBadge tone="neutral">رصيد افتتاحي</VoucherBadge></td>
                  <td className={voucherTdClass}>—</td>
                  <td className={`${voucherTdClass} whitespace-normal`}>رصيد مرحّل قبل بداية الفترة</td>
                  <td className={voucherTdClass} dir="ltr">{opening > 0 ? money(opening) : '—'}</td>
                  <td className={voucherTdClass} dir="ltr">{opening < 0 ? money(-opening) : '—'}</td>
                  <td className={voucherTdClass}><b dir="ltr" className="tabular-nums">{money(Math.abs(opening))}</b> {balanceLabel(opening)}</td>
                </tr>
              )}
              {rows.map((t, index) => (
                <tr key={`${t.type}-${t.number}-${index}`}>
                  <td className={voucherTdClass}>{index + 1}</td>
                  <td className={voucherTdClass} dir="ltr">{t.date}</td>
                  <td className={voucherTdClass}>
                    <VoucherBadge tone={t.type === 'invoice' ? 'in' : t.type === 'tax-note' ? 'neutral' : 'ok'}>
                      {t.type === 'invoice' ? 'فاتورة' : t.type === 'opening' ? 'رصيد افتتاحي' : t.type === 'tax-note' ? 'إشعار ضريبي' : 'سند قبض'}
                    </VoucherBadge>
                  </td>
                  <td className={`${voucherTdClass} font-extrabold text-brand-navy`} dir="ltr">{t.number}</td>
                  <td className={`${voucherTdClass} whitespace-normal break-words`}>{t.description}</td>
                  <td className={voucherTdClass} dir="ltr">{t.debit > 0 ? money(t.debit) : '—'}</td>
                  <td className={voucherTdClass} dir="ltr">{t.credit > 0 ? money(t.credit) : '—'}</td>
                  <td className={voucherTdClass}><b dir="ltr" className="tabular-nums">{money(Math.abs(t.balance))}</b> {balanceLabel(t.balance)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={8} className="border-b border-slate-200 px-2 py-8 text-center font-bold text-slate-400">لا توجد حركات مسجلة في هذه الفترة</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-black">
                <td className={voucherTdClass} colSpan={5}>إجمالي الفترة</td>
                <td className={voucherTdClass} dir="ltr">{money(periodDebit)}</td>
                <td className={voucherTdClass} dir="ltr">{money(periodCredit)}</td>
                <td className={voucherTdClass}><b dir="ltr" className="tabular-nums">{money(Math.abs(closing))}</b> {balanceLabel(closing)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="jf-keep jf-statement-totals mt-4 grid gap-2 sm:grid-cols-3">
          <div className="rounded border border-slate-300 bg-slate-50 px-3 py-2 text-center">
            <small className="block text-[11px] font-extrabold text-slate-500">إجمالي المدين (فواتير وإشعارات مدينة)</small>
            <b dir="ltr" className="tabular-nums">{money(periodDebit)} ر.س</b>
          </div>
          <div className="rounded border border-slate-300 bg-slate-50 px-3 py-2 text-center">
            <small className="block text-[11px] font-extrabold text-slate-500">إجمالي الدائن (مقبوضات وإشعارات دائنة)</small>
            <b dir="ltr" className="tabular-nums">{money(periodCredit)} ر.س</b>
          </div>
          <div className="rounded border border-brand-navy bg-brand-navy px-3 py-2 text-center text-white">
            <small className="block text-[11px] font-extrabold text-brand-navy-soft">الرصيد الختامي</small>
            <b dir="ltr" className="tabular-nums">{money(Math.abs(closing))} ر.س {balanceLabel(closing)}</b>
          </div>
        </div>

        <div className="jf-keep">
          {config?.stamp && (
            <img src={config.stamp} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-[64px] print:w-[64px]" />
          )}
          <div className="jf-statement-signatures mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 sm:gap-5 print:mt-5">
            {['المحاسب', 'الختم (إن وُجد مرفوعًا)', 'توقيع العميل / المستلم'].map(label => (
              <div key={label} className="border-t border-slate-400 pt-1.5">{label}</div>
            ))}
          </div>
          {(config?.contactPhone || config?.contactEmail || config?.website || config?.footerText) && (
            <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500 print:mt-3">
              <span className="break-words">{config.footerText}</span>
              <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
            </footer>
          )}
        </div>
      </div>
    );
  };

  const statementToolbar = (customer: Customer, back: () => void, backLabel: string) => (
    <div className="no-print flex flex-wrap items-center gap-2">
      <button onClick={back} className={voucherBtnClass}><ArrowLeft size={16} /> {backLabel}</button>
      <div className="flex flex-wrap items-end gap-2">
        <div><label className={voucherLabelClass}>من تاريخ</label>
          <input title="من تاريخ" type="date" value={statementFrom} onChange={e => setStatementFrom(e.target.value)} className={voucherInputClass} /></div>
        <div><label className={voucherLabelClass}>إلى تاريخ</label>
          <input title="إلى تاريخ" type="date" value={statementTo} onChange={e => setStatementTo(e.target.value)} className={voucherInputClass} /></div>
        {(statementFrom || statementTo) && (
          <button onClick={() => { setStatementFrom(''); setStatementTo(''); }} className={voucherBtnClass}>كل الحركات</button>
        )}
      </div>
      <div className="ms-auto flex flex-wrap gap-2">
        <ShareButton elementId="printable-area" fileName={`كشف-حساب-${customer.fullName}`}
          documentTitle={`كشف حساب ${customer.fullName}`} recipientPhone={customer.phone}
          recipientName={customer.fullName} documentType="invoice" documentLabel="كشف الحساب" documentNumber={customer.fullName} className={voucherBtnClass} />
        <button onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={16} /> طباعة الكشف</button>
      </div>
    </div>
  );

  /* ---- reports: statement-only list ---- */
  if (statementOnly && viewMode !== 'statement') {
    const reportCustomers = (customers as Customer[]).filter(c => matchesCustomer(c, searchTerm));
    return shell(
      <>
        <div className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>كشوف حساب العملاء</h2>
          <p className="mb-3 text-xs font-bold text-slate-500">اختر العميل لعرض الفواتير والمقبوضات والرصيد التراكمي وطباعة الكشف.</p>
          <div className="relative max-w-md">
            <Search size={16} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input title="بحث عن عميل" value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
              placeholder="بحث بالاسم أو الجوال أو الرقم الضريبي أو السجل" className={`${voucherInputClass} pr-9`} />
          </div>
        </div>
        <div className={`${voucherSectionClass} overflow-x-auto p-0`}>
          <table className="w-full min-w-[640px] border-collapse text-right">
            <thead><tr>
              <th className={voucherThClass}>العميل</th><th className={voucherThClass}>الجوال</th>
              <th className={voucherThClass}>الرقم الضريبي</th><th className={voucherThClass}>الرصيد المستحق</th>
              <th className={voucherThClass}>التقرير</th>
            </tr></thead>
            <tbody>
              {reportCustomers.map(customer => (
                <tr key={customer.id} className="hover:bg-slate-50">
                  <td className={`${voucherTdClass} font-extrabold text-brand-navy`}>{customer.fullName}</td>
                  <td className={voucherTdClass} dir="ltr">{customer.phone}</td>
                  <td className={voucherTdClass} dir="ltr">{customer.vatNumber || '—'}</td>
                  <td className={voucherTdClass}>{balanceCell(balances.get(customer.id) || 0)}</td>
                  <td className={voucherTdClass}>
                    <button onClick={() => { setSelectedCustomer(withDefaults(customer)); setViewMode('statement'); }} className={voucherBtnClass}>
                      <FileText size={15} /> عرض كشف الحساب
                    </button>
                  </td>
                </tr>
              ))}
              {reportCustomers.length === 0 && (
                <tr><td colSpan={5} className="px-2 py-8 text-center font-bold text-slate-400">لا يوجد عملاء مطابقون</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </>,
    );
  }

  if (viewMode === 'statement' && selectedCustomer) {
    return shell(
      <>
        {statementToolbar(selectedCustomer,
          () => { if (statementOnly) { setSelectedCustomer(null); setViewMode('list'); } else { setProfileTab('statement'); setViewMode('profile'); } },
          statementOnly ? 'رجوع للعملاء' : 'رجوع لملف العميل')}
        {statementDocument(selectedCustomer)}
      </>,
    );
  }

  /* ---- list ---- */
  if (viewMode === 'list') {
    const tabButton = (tab: ListTab, label: string) => (
      <button key={tab} onClick={() => setListTab(tab)} aria-pressed={listTab === tab}
        className={`min-h-10 rounded border px-3.5 py-1.5 font-extrabold transition sm:min-h-8 ${listTab === tab ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
        {label}
      </button>
    );
    return shell(
      <>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5">
            {tabButton('all', 'كل العملاء')}{tabButton('due', 'عليهم مستحقات')}{tabButton('followup', 'متابعات مستحقة')}
          </div>
          <div className="ms-auto flex flex-wrap gap-2">
            <button onClick={exportCsv} className={voucherBtnClass}><Download size={16} /> تصدير</button>
            <button title="ترحيل العملاء من قاعدة البيانات القديمة" onClick={async () => {
              if (await confirmAction({ title: 'نقل العملاء إلى قاعدة البيانات الجديدة', message: 'سيتم نقل العملاء من قاعدة البيانات القديمة إلى الجديدة، ولن تفقد أي بيانات.', confirmLabel: 'نقل العملاء' })) {
                const m = await import('../services/cloudService');
                const count = await m.cloudService.migrateLegacyCustomers();
                alert(`تم ترحيل ${count} ملف عميل بنجاح للجدول الجديد. يرجى تحديث الصفحة.`);
              }
            }} className={voucherBtnClass}><UserCheck size={16} /> ترحيل البيانات</button>
            <button onClick={() => openForm(null)} className={voucherBtnPrimaryClass}><Plus size={16} /> عميل جديد</button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {([
            ['إجمالي العملاء', String(customers.length), 'text-brand-navy'],
            ['أرصدة مدينة مستحقة', `${moneyShort(totalDue)} ر.س`, 'text-red-700'],
            ['عملاء عليهم مستحقات', String(dueCustomers.length), 'text-amber-700'],
            ['متابعات مستحقة اليوم', String(dueFollowUps.length), 'text-brand-teal'],
          ] as Array<[string, string, string]>).map(([label, value, tone]) => (
            <div key={label} className="rounded-md border border-slate-300 bg-white px-3 py-2.5">
              <small className="text-xs font-extrabold text-slate-500">{label}</small>
              <b dir="ltr" className={`mt-0.5 block text-right text-xl font-black tabular-nums ${tone}`}>{value}</b>
            </div>
          ))}
        </div>

        <p className="rounded-md border border-brand-navy/30 bg-white px-3 py-2 text-xs font-black text-brand-navy">
          تفكيك المستحق (نفس مصدر الرئيسية ولوحة المدير): ذمم فواتير {money(receivables.breakdown.invoiceTotal)} ر.س
          {' '}+ مطالبات مفتوحة {money(receivables.breakdown.claimTotal)} ر.س ({receivables.breakdown.claimCount})
          {receivables.breakdown.debitNoteTotal > 0 && <> + إشعارات مدينة {money(receivables.breakdown.debitNoteTotal)} ر.س</>}
          {' '}= إجمالي {money(receivables.breakdown.grossTotal)} ر.س
          {receivables.breakdown.creditBalance > 0 && <> − رصيد دائن {money(receivables.breakdown.creditBalance)} ر.س</>}
          {' '}= صافي {money(receivables.total)} ر.س.
          <span className="block font-bold text-slate-500">عمود «الرصيد المستحق» أدناه وكشف الحساب للفواتير فقط ولا يشمل المطالبات؛ لذلك كان مجموع أرصدة العملاء أقل من مستحق الرئيسية بمقدار المطالبات.</span>
        </p>
        {isManager && dataQuality.flaggedCount > 0 && (
          <section className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900" aria-label="جودة بيانات العملاء">
            <h2 className="mb-1 text-[13px] font-black">⚠ جودة بيانات العملاء — كشف فقط، لا حذف ولا تعديل تلقائي ({dataQuality.flaggedCount} سجل موسوم من {dataQuality.total})</h2>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              <li>أسماء قصيرة/تجريبية محتملة: {dataQuality.counts.shortOrTestName}</li>
              <li>أسماء مكررة: {dataQuality.counts.duplicateName}</li>
              <li>شركات مصنفة «فرد»: {dataQuality.counts.companyAsIndividual}</li>
              <li>هاتف مفقود: {dataQuality.counts.missingPhone}</li>
              <li>هاتف ناقص/غير صالح: {dataQuality.counts.invalidPhone}</li>
              <li>هاتف مكرر: {dataQuality.counts.duplicatePhone}</li>
            </ul>
            <p className="mt-1 font-bold">راجع السجلات الموسومة يدويًا من البحث والتصفية قبل أي تنظيف؛ قد تكون بعضها عملاء حقيقيين ببيانات ناقصة.</p>
          </section>
        )}

        <div className={voucherSectionClass}>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
            <div className="col-span-2 lg:col-span-1">
              <label className={voucherLabelClass}>بحث</label>
              <input title="بحث العملاء" type="text" placeholder="الاسم، الجوال، الرقم الضريبي، السجل…"
                value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={voucherInputClass} />
            </div>
            <div><label className={voucherLabelClass}>الحالة</label>
              <select title="تصفية حسب الحالة" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)} className={voucherInputClass}>
                <option value="all">كل الحالات</option>
                {Object.entries(STATUS_LABELS).map(([key, val]) => <option key={key} value={key}>{val.label}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>النوع</label>
              <select title="تصفية حسب النوع" value={typeFilter} onChange={e => setTypeFilter(e.target.value as any)} className={voucherInputClass}>
                <option value="all">الكل</option>
                {Object.entries(TYPE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>الرصيد</label>
              <select title="تصفية حسب الرصيد" value={balanceFilter} onChange={e => setBalanceFilter(e.target.value as any)} className={voucherInputClass}>
                <option value="all">الكل</option><option value="due">عليهم مستحقات</option>
                <option value="settled">مسددون</option><option value="credit">لهم رصيد دائن</option>
              </select></div>
            <div className="flex items-end">
              <button onClick={() => { setSearchTerm(''); setStatusFilter('all'); setTypeFilter('all'); setBalanceFilter('all'); setListTab('all'); }} className={`${voucherBtnClass} w-full lg:w-auto`}>تصفية</button>
            </div>
          </div>
        </div>

        <div className={`${voucherSectionClass} overflow-x-auto p-0`}>
          <table className="w-full min-w-[860px] border-collapse text-right">
            <thead><tr>
              <th className={voucherThClass}>العميل</th><th className={voucherThClass}>الجوال</th>
              <th className={voucherThClass}>الرقم الضريبي</th><th className={voucherThClass}>الحالة</th>
              <th className={voucherThClass}>الرصيد المستحق</th><th className={voucherThClass}>آخر تواصل</th>
              <th className={voucherThClass}>إجراءات</th>
            </tr></thead>
            <tbody>
              {pageSlice<any>(filteredCustomers, listPage).map(customer => (
                <tr key={customer.id} className="hover:bg-slate-50">
                  <td className={voucherTdClass}>
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#e0f2f1] text-xs font-black text-brand-teal-dark">{initials(customer.fullName)}</span>
                      <span>
                        <button onClick={() => openProfile(customer)} className="block text-right font-extrabold text-brand-navy hover:underline">{customer.fullName}</button>
                        <small className="font-bold text-slate-500">{typeLabel(customer.type)}{customer.companyName ? ` · ${customer.companyName}` : ''}</small>
                      </span>
                    </div>
                  </td>
                  <td className={voucherTdClass} dir="ltr">{customer.phone}</td>
                  <td className={voucherTdClass} dir="ltr">{customer.vatNumber || '—'}</td>
                  <td className={voucherTdClass}><VoucherBadge tone={statusMeta(customer.status).tone}>{statusMeta(customer.status).label}</VoucherBadge></td>
                  <td className={voucherTdClass}>{balanceCell(balances.get(customer.id) || 0)}</td>
                  <td className={voucherTdClass} dir="ltr">{customer.lastContactDate || '—'}</td>
                  <td className={voucherTdClass}>
                    <div className="flex gap-1.5">
                      <button title="فتح ملف العميل" aria-label={`فتح ملف ${customer.fullName}`} onClick={() => openProfile(customer)} className={voucherIconBtnClass}><Eye size={15} /></button>
                      <button title="كشف الحساب" aria-label={`كشف حساب ${customer.fullName}`} onClick={() => openProfile(customer, 'statement')} className={voucherIconBtnClass}><FileText size={15} /></button>
                      <button title="تعديل" aria-label={`تعديل ${customer.fullName}`} onClick={() => openForm(customer)} className={voucherIconBtnClass}><Edit size={15} /></button>
                      <button title="حذف" aria-label={`حذف ${customer.fullName}`} onClick={() => handleDeleteCustomer(customer)} className={`${voucherIconBtnClass} text-red-600`}><Trash2 size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredCustomers.length === 0 && (
                <tr><td colSpan={7} className="px-2 py-10 text-center font-bold text-slate-400">
                  {customers.length === 0 ? 'لا يوجد عملاء بعد. أضف أول عميل.' : 'لا توجد نتائج مطابقة للتصفية.'}
                </td></tr>
              )}
            </tbody>
          </table>
          <ListPager total={filteredCustomers.length} page={listPage} onPage={setListPage} />
        </div>
        <p className="rounded-md border border-brand-teal/40 bg-brand-teal-soft px-3 py-2 text-xs font-bold text-brand-teal-dark">
          الرصيد محسوب من الفواتير غير الملغاة ناقص سندات القبض والمدفوعات التاريخية، كما في كشف الحساب، ولا يشمل المطالبات المالية المفتوحة (تظهر في تفكيك المستحق أعلاه). المستندات القديمة باسم مطابق لأكثر من عميل لا تُحتسب حتى تُربط بمعرّف العميل.
        </p>
      </>,
    );
  }

  /* ---- form ---- */
  if (viewMode === 'form') {
    const set = (patch: Partial<Customer>) => setFormData(prev => ({ ...prev, ...patch }));
    const contacts = formData.contacts || [];
    const setContact = (index: number, patch: Partial<CustomerContact>) =>
      set({ contacts: contacts.map((c, i) => i === index ? { ...c, ...patch } : c) });
    const field = (label: string, node: React.ReactNode, span = '') => (
      <label className={`block ${span}`}><span className={voucherLabelClass}>{label}</span>{node}</label>
    );
    return shell(
      <>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setViewMode('list')} className={voucherBtnClass}><ArrowLeft size={16} /> رجوع للعملاء</button>
          <div className="ms-auto flex flex-wrap gap-2">
            <button disabled={!formSaved || formDirty} title={formDirty || !formSaved ? 'احفظ العميل أولًا' : 'كشف الحساب'}
              onClick={() => { setSelectedCustomer(formData); setProfileTab('statement'); setViewMode('profile'); }}
              className={voucherBtnClass}><FileText size={16} /> كشف حساب</button>
            <button onClick={handleSaveCustomer} disabled={saving} className={`${voucherBtnPrimaryClass} flex-1 sm:flex-none`}>
              <Save size={16} /> {saving ? 'جارٍ الحفظ…' : 'حفظ العميل'}
            </button>
          </div>
        </div>
        <p role="status" className={`rounded border px-2.5 py-1.5 text-xs font-bold ${formDirty || !formSaved ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
          {formDirty || !formSaved
            ? 'الحفظ أعلى النموذج ظاهر دائمًا، وكشف الحساب معطّل حتى ينجح الحفظ. تنبيه التكرار بالاسم والجوال والضريبي والسجل يبقى قبل إنشاء ملف جديد.'
            : 'العميل محفوظ. كشف الحساب وملف العميل متاحان.'}
        </p>

        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>البيانات الأساسية</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {field('الاسم الكامل *', <input id="customer-full-name" title="الاسم الكامل" value={formData.fullName} onChange={e => set({ fullName: e.target.value })} className={voucherInputClass} placeholder="اسم العميل أو الشركة" />)}
            {field('نوع العميل', (
              <select title="نوع العميل" value={formData.type} onChange={e => set({ type: e.target.value as Customer['type'] })} className={voucherInputClass}>
                {Object.entries(TYPE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>))}
            {field('الحالة', (
              <select title="حالة العميل" value={formData.status} onChange={e => set({ status: e.target.value as CustomerStatus })} className={voucherInputClass}>
                {Object.entries(STATUS_LABELS).map(([key, val]) => <option key={key} value={key}>{val.label}</option>)}
              </select>))}
            {field('اسم الشركة', <input title="اسم الشركة" value={formData.companyName || ''} onChange={e => set({ companyName: e.target.value })} className={voucherInputClass} placeholder="إن اختلف عن اسم العميل" />)}
            {field('العنوان / المدينة والحي', <input title="العنوان" value={formData.address} onChange={e => set({ address: e.target.value })} className={voucherInputClass} placeholder="الرياض — حي الملز" />)}
            {field('تاريخ إنشاء الملف', <input title="تاريخ إنشاء الملف" type="date" value={formData.createdAt || ''} onChange={e => set({ createdAt: e.target.value })} className={voucherInputClass} />)}
          </div>
        </section>

        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>بيانات التواصل</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {field('رقم الجوال *', <input id="customer-phone" title="رقم الجوال" dir="ltr" value={formData.phone} onChange={e => set({ phone: e.target.value })} className={`${voucherInputClass} text-right`} placeholder="05xxxxxxxx" />)}
            {field('البريد الإلكتروني', <input title="البريد الإلكتروني" type="email" dir="ltr" value={formData.email} onChange={e => set({ email: e.target.value })} className={`${voucherInputClass} text-right`} placeholder="mail@example.sa" />)}
            {field('جهة الاتصال الرئيسية', <input title="جهة الاتصال الرئيسية" value={formData.primaryContactName || ''} onChange={e => set({ primaryContactName: e.target.value })} className={voucherInputClass} placeholder="اسم المسؤول" />)}
          </div>
          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between">
              <b className="text-xs font-extrabold text-slate-600">جهات اتصال إضافية</b>
              <button onClick={() => set({ contacts: [...contacts, { id: crypto.randomUUID(), name: '', role: '', phone: '', email: '' }] })} className={voucherBtnClass}>
                <Plus size={15} /> إضافة جهة اتصال
              </button>
            </div>
            {contacts.map((contact, index) => (
              <div key={contact.id} className="grid gap-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
                <input title="اسم جهة الاتصال" placeholder="الاسم" value={contact.name} onChange={e => setContact(index, { name: e.target.value })} className={voucherInputClass} />
                <input title="دور جهة الاتصال" placeholder="الدور: مدير مشروع، محاسب…" value={contact.role || ''} onChange={e => setContact(index, { role: e.target.value })} className={voucherInputClass} />
                <input title="جوال جهة الاتصال" placeholder="الجوال" dir="ltr" value={contact.phone || ''} onChange={e => setContact(index, { phone: e.target.value })} className={`${voucherInputClass} text-right`} />
                <input title="بريد جهة الاتصال" placeholder="البريد" type="email" dir="ltr" value={contact.email || ''} onChange={e => setContact(index, { email: e.target.value })} className={`${voucherInputClass} text-right`} />
                <button title="حذف جهة الاتصال" aria-label="حذف جهة الاتصال" onClick={() => set({ contacts: contacts.filter((_, i) => i !== index) })} className={`${voucherIconBtnClass} self-center text-red-600`}><Trash2 size={15} /></button>
              </div>
            ))}
            {contacts.length === 0 && <p className="text-xs font-bold text-slate-400">لا جهات اتصال إضافية. الجوال والبريد الرئيسيان أعلاه هما الأساس.</p>}
          </div>
        </section>

        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>البيانات الضريبية</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {field('الرقم الضريبي (VAT)', <input title="الرقم الضريبي" dir="ltr" value={formData.vatNumber || ''} onChange={e => set({ vatNumber: e.target.value })} className={`${voucherInputClass} text-right`} placeholder="3xxxxxxxxxxxxxxxx" />)}
            {field('رقم الهوية / السجل التجاري', <input title="رقم الهوية أو السجل التجاري" dir="ltr" value={formData.nationalId || ''} onChange={e => set({ nationalId: e.target.value })} className={`${voucherInputClass} text-right`} placeholder="10xxxxxxxx" />)}
            {field('العنوان الوطني المختصر', <input title="العنوان الوطني المختصر" dir="ltr" value={formData.nationalAddressShort || ''} onChange={e => set({ nationalAddressShort: e.target.value.toUpperCase() })} className={`${voucherInputClass} text-right`} placeholder="ABCD1234" />)}
          </div>
        </section>

        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>المتابعة</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {field('مسؤول المتابعة', <input title="مسؤول المتابعة" value={formData.followUpOwner || ''} onChange={e => set({ followUpOwner: e.target.value })} className={voucherInputClass} />)}
            {field('موعد المتابعة القادمة', <input title="موعد المتابعة القادمة" type="date" value={formData.followUpDate || ''} onChange={e => set({ followUpDate: e.target.value })} className={voucherInputClass} />)}
            {field('آخر تواصل', <input title="آخر تواصل" type="date" value={formData.lastContactDate || ''} onChange={e => set({ lastContactDate: e.target.value })} className={voucherInputClass} />)}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={handleSaveCustomer} disabled={saving} className={voucherBtnPrimaryClass}><Save size={16} /> حفظ العميل</button>
            <button disabled={!formSaved || formDirty} onClick={() => openProfile(formData)} className={voucherBtnNavyClass}>فتح ملف العميل</button>
            <button onClick={() => setViewMode('list')} className={voucherBtnClass}>إلغاء والرجوع</button>
          </div>
        </section>
      </>,
    );
  }

  /* ---- profile ---- */
  if (viewMode === 'profile' && selectedCustomer) {
    const customer = selectedCustomer;
    const statement = buildStatement(customer);
    const invoices = customerInvoices(customer);
    const receipts = customerReceipts(customer);
    const quotesForCustomer = customerQuotes(customer);
    const waitingQuotes = quotesForCustomer.filter((q: any) => q.details?.status === 'sent').length;
    const contacts: CustomerContact[] = [
      {
        id: 'primary', name: customer.primaryContactName || customer.fullName,
        role: customer.primaryContactName ? 'جهة الاتصال الرئيسية' : typeLabel(customer.type),
        phone: customer.phone, email: customer.email, isPrimary: true,
      },
      ...(customer.contacts || []),
    ];
    const tabs: Array<[ProfileTab, string]> = [
      ['summary', 'الملخص'], ['invoices', 'الفواتير'], ['quotes', 'عروض الأسعار'],
      ['receipts', 'سندات القبض'], ['statement', 'كشف الحساب'], ['contacts', 'جهات الاتصال'],
      ['sites', 'المواقع والمصاعد'], ['followup', 'المتابعة والملاحظات'],
    ];
    const stats = (
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {([
          ['إجمالي الفواتير', `${moneyShort(statement.totalDebit)} ر.س`, 'text-brand-navy'],
          ['إجمالي المحصل', `${moneyShort(statement.totalCredit)} ر.س`, 'text-brand-teal'],
          ['المتبقي المستحق', `${moneyShort(Math.abs(statement.balance))} ر.س${statement.balance < -0.005 ? ' دائن' : ''}`, statement.balance > 0.005 ? 'text-red-700' : 'text-green-700'],
          ['عروض بانتظار الرد', String(waitingQuotes), 'text-amber-700'],
        ] as Array<[string, string, string]>).map(([label, value, tone]) => (
          <div key={label} className="rounded-md border border-slate-300 bg-white px-3 py-2.5">
            <small className="text-xs font-extrabold text-slate-500">{label}</small>
            <b dir="ltr" className={`mt-0.5 block text-right text-xl font-black tabular-nums ${tone}`}>{value}</b>
          </div>
        ))}
      </div>
    );
    const invoicesTable = (rows: InvoiceData[]) => (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-right">
          <thead><tr>
            <th className={voucherThClass}>رقم الفاتورة</th><th className={voucherThClass}>التاريخ</th>
            <th className={voucherThClass}>الإجمالي شامل الضريبة</th><th className={voucherThClass}>المدفوع</th>
            <th className={voucherThClass}>المتبقي</th><th className={voucherThClass}>الحالة</th>
          </tr></thead>
          <tbody>
            {rows.map(invoice => {
              // paidAmount already includes the historical opening amount.
              const adjusted = adjustedInvoiceAmounts({ ...invoice, openingPaidAmount: 0 }, allTaxNotes);
              const total = adjusted.grandTotal;
              const paid = invoicePaid(invoice);
              const remaining = Math.round((total - paid) * 100) / 100;
              const status = INVOICE_STATUS[derivedInvoiceStatus(
                { ...invoice, openingPaidAmount: 0 }, allTaxNotes, today)] || INVOICE_STATUS.pending;
              return (
                <tr key={invoice.number} className="hover:bg-slate-50">
                  <td className={`${voucherTdClass} font-extrabold text-brand-navy`} dir="ltr">{invoice.number}</td>
                  <td className={voucherTdClass} dir="ltr">{invoice.date}</td>
                  <td className={voucherTdClass} dir="ltr">{money(total)} ر.س</td>
                  <td className={voucherTdClass} dir="ltr">{money(paid)}</td>
                  <td className={voucherTdClass}><b dir="ltr" className={remaining > 0.005 ? 'text-red-700' : 'text-green-700'}>{money(Math.abs(remaining))} ر.س{remaining < -0.005 ? ' دائن' : ''}</b></td>
                  <td className={voucherTdClass}><VoucherBadge tone={status.tone}>{status.label}</VoucherBadge></td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={6} className="px-2 py-8 text-center font-bold text-slate-400">لا فواتير مرتبطة بهذا العميل</td></tr>}
          </tbody>
        </table>
      </div>
    );
    const quotesTable = (rows: any[]) => (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-right">
          <thead><tr>
            <th className={voucherThClass}>رقم العرض</th><th className={voucherThClass}>التاريخ</th>
            <th className={voucherThClass}>المشروع</th><th className={voucherThClass}>الإجمالي شامل الضريبة</th>
            <th className={voucherThClass}>الحالة</th><th className={voucherThClass}>الربط</th>
          </tr></thead>
          <tbody>
            {rows.map(quote => {
              const status = QUOTE_STATUS[displayQuoteStatus(quote.details || {}, allInvoices, projectContracts, quote.id, riyadhToday())] || { label: 'محفوظ', tone: 'neutral' as const };
              return (
                <tr key={quote.id} className="hover:bg-slate-50">
                  <td className={`${voucherTdClass} font-extrabold text-brand-navy`} dir="ltr">{quote.details?.number || '—'}</td>
                  <td className={voucherTdClass} dir="ltr">{quote.details?.date || '—'}</td>
                  <td className={`${voucherTdClass} whitespace-normal`}>{quote.details?.projectName || '—'}</td>
                  <td className={voucherTdClass} dir="ltr">{money(quoteTotal(quote))} ر.س</td>
                  <td className={voucherTdClass}><VoucherBadge tone={status.tone}>{status.label}</VoucherBadge></td>
                  <td className={voucherTdClass}><VoucherBadge tone={(quote.details?.customerId || quote.customerId) ? 'ok' : 'draft'}>{(quote.details?.customerId || quote.customerId) ? 'بمعرّف العميل' : 'بالاسم القديم'}</VoucherBadge></td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={6} className="px-2 py-8 text-center font-bold text-slate-400">لا عروض أسعار مرتبطة بهذا العميل</td></tr>}
          </tbody>
        </table>
      </div>
    );
    const receiptsTable = (rows: ReceiptData[]) => (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-right">
          <thead><tr>
            <th className={voucherThClass}>رقم السند</th><th className={voucherThClass}>التاريخ</th>
            <th className={voucherThClass}>البيان</th><th className={voucherThClass}>طريقة الدفع</th>
            <th className={voucherThClass}>المبلغ</th>
          </tr></thead>
          <tbody>
            {rows.map(receipt => (
              <tr key={receipt.number} className="hover:bg-slate-50">
                <td className={`${voucherTdClass} font-extrabold text-brand-navy`} dir="ltr">{receipt.number}</td>
                <td className={voucherTdClass} dir="ltr">{receipt.date}</td>
                <td className={`${voucherTdClass} whitespace-normal`}>{receipt.invoiceId ? `سداد الفاتورة ${receipt.invoiceId}` : receipt.forReason || 'دفعة غير مخصصة'}</td>
                <td className={voucherTdClass}>{receipt.paymentMethod === 'cash' ? 'نقدًا' : receipt.paymentMethod === 'check' ? 'شيك' : 'تحويل بنكي'}</td>
                <td className={voucherTdClass}><b dir="ltr" className="text-brand-teal-dark">{money(Number(receipt.amount) || 0)} ر.س</b></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="px-2 py-8 text-center font-bold text-slate-400">لا سندات قبض مرتبطة بهذا العميل</td></tr>}
          </tbody>
        </table>
      </div>
    );
    const taxNotesTable = (rows: TaxNoteData[]) => (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-right">
          <thead><tr>
            <th className={voucherThClass}>رقم الإشعار</th><th className={voucherThClass}>النوع</th>
            <th className={voucherThClass}>الفاتورة الأصلية</th><th className={voucherThClass}>التاريخ</th>
            <th className={voucherThClass}>السبب</th><th className={voucherThClass}>الضريبة</th>
            <th className={voucherThClass}>الإجمالي</th><th className={voucherThClass}>الحالة</th>
          </tr></thead>
          <tbody>
            {rows.map(note => (
              <tr key={note.id} className="hover:bg-slate-50">
                <td className={`${voucherTdClass} font-extrabold text-brand-navy`} dir="ltr">{note.number || 'مسودة'}</td>
                <td className={voucherTdClass}><VoucherBadge tone={note.kind === 'credit' ? 'out' : 'in'}>{note.kind === 'credit' ? 'دائن' : 'مدين'}</VoucherBadge></td>
                <td className={voucherTdClass} dir="ltr">{note.originalInvoiceNumber}</td>
                <td className={voucherTdClass} dir="ltr">{note.date}</td>
                <td className={`${voucherTdClass} whitespace-normal`}>{note.reason}</td>
                <td className={voucherTdClass} dir="ltr">{money(note.taxAmount || 0)}</td>
                <td className={voucherTdClass}><b dir="ltr">{money(note.grandTotal || 0)} ر.س</b></td>
                <td className={voucherTdClass}><VoucherBadge tone={note.status === 'issued' ? 'ok' : 'draft'}>{note.status === 'issued' ? 'صادر' : 'مسودة'}</VoucherBadge></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="px-2 py-8 text-center font-bold text-slate-400">لا إشعارات دائنة أو مدينة مرتبطة بهذا العميل</td></tr>}
          </tbody>
        </table>
      </div>
    );
    const contactsCard = (
      <section className={voucherSectionClass}>
        <h2 className={voucherSectionTitleClass}>جهات الاتصال</h2>
        <div className="space-y-2">
          {contacts.map(contact => (
            <div key={contact.id} className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-slate-50 p-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#e0f2f1] text-xs font-black text-brand-teal-dark">{initials(contact.name || '؟')}</span>
              <div className="min-w-0 flex-1">
                <b className="block text-brand-navy">{contact.name}</b>
                <small className="font-bold text-slate-500">{contact.role || 'جهة اتصال'}{contact.isPrimary ? ' · رئيسية' : ''}</small>
                {contact.phone && <div dir="ltr" className="text-right font-bold text-slate-600">{contact.phone}</div>}
                {contact.email && <div dir="ltr" className="break-all text-right text-xs font-bold text-slate-500">{contact.email}</div>}
              </div>
              <div className="flex gap-1.5">
                {contact.phone && <a title="اتصال" aria-label={`اتصال ${contact.name}`} href={`tel:${contact.phone}`} className={voucherIconBtnClass}><Phone size={15} /></a>}
                {contact.email && <a title="بريد" aria-label={`بريد ${contact.name}`} href={`mailto:${contact.email}`} className={voucherIconBtnClass}><Mail size={15} /></a>}
              </div>
            </div>
          ))}
        </div>
        <button onClick={() => openForm(customer)} className={`${voucherBtnClass} mt-3`}><Edit size={15} /> تعديل جهات الاتصال</button>
      </section>
    );
    const followUpCard = (
      <section className={voucherSectionClass}>
        <h2 className={voucherSectionTitleClass}>المتابعة</h2>
        <dl className="m-0 space-y-2">
          {([
            ['مسؤول المتابعة', customer.followUpOwner || '—'],
            ['المتابعة القادمة', customer.followUpDate || '—'],
            ['آخر تواصل', customer.lastContactDate || '—'],
            ['العنوان', customer.address || '—'],
            ['العنوان الوطني المختصر', customer.nationalAddressShort || '—'],
          ] as Array<[string, string]>).map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2 last:border-b-0">
              <dt className="text-xs font-extrabold text-slate-500">{label}</dt>
              <dd className="m-0 font-extrabold text-slate-800">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    );

    return shell(
      <>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setViewMode('list')} className={voucherBtnClass}><ArrowLeft size={16} /> رجوع للعملاء</button>
          <div className="ms-auto flex flex-wrap gap-2">
            <button onClick={() => openForm(customer)} className={voucherBtnClass}><Edit size={16} /> تعديل</button>
            <button onClick={() => setProfileTab('receipts')} className={voucherBtnClass}><Plus size={16} /> سندات القبض</button>
            <button onClick={() => setProfileTab('statement')} className={voucherBtnNavyClass}><FileText size={16} /> كشف حساب</button>
          </div>
        </div>

        <section className={`${voucherSectionClass} flex flex-wrap items-center gap-3`}>
          <span className="grid h-12 w-12 place-items-center rounded-full bg-[#e0f2f1] font-black text-brand-teal-dark">{initials(customer.fullName)}</span>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-lg font-black text-brand-navy">{customer.fullName}</h2>
            <p className="m-0 flex min-w-0 flex-wrap gap-x-2 break-words text-xs font-bold text-slate-500">
              <span>{typeLabel(customer.type)}</span>
              <span dir="ltr">{customer.phone}</span>
              {customer.address && <span className="inline-flex items-center gap-1"><MapPin size={12} /> {customer.address}</span>}
              {customer.vatNumber && <span>ضريبي <span dir="ltr">{customer.vatNumber}</span></span>}
              {customer.nationalAddressShort && <span dir="ltr">{customer.nationalAddressShort}</span>}
            </p>
          </div>
          <VoucherBadge tone={statusMeta(customer.status).tone}>{statusMeta(customer.status).label}</VoucherBadge>
        </section>

        <nav aria-label="أقسام ملف العميل" className="flex flex-wrap gap-1.5">
          {tabs.map(([tab, label]) => (
            <button key={tab} onClick={() => setProfileTab(tab)} aria-pressed={profileTab === tab}
              className={`min-h-10 rounded border px-3.5 py-1.5 font-extrabold transition sm:min-h-8 ${profileTab === tab ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
              {label}
            </button>
          ))}
        </nav>

        {profileTab === 'summary' && (
          <>
            {stats}
            <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="grid min-w-0 gap-3">
                <section className={`${voucherSectionClass} min-w-0`}>
                  <h2 className={voucherSectionTitleClass}>أحدث الفواتير</h2>
                  {invoicesTable(invoices.slice(0, 5))}
                </section>
                <section className={`${voucherSectionClass} min-w-0`}>
                  <h2 className={voucherSectionTitleClass}>عروض الأسعار وسندات القبض</h2>
                  {quotesTable(quotesForCustomer.slice(0, 3))}
                  <div className="mt-3">{receiptsTable(receipts.slice(0, 3))}</div>
                </section>
              </div>
              <div className="grid gap-3">{contactsCard}{followUpCard}</div>
            </div>
          </>
        )}
        {profileTab === 'invoices' && (<>{stats}<section className={voucherSectionClass}><h2 className={voucherSectionTitleClass}>فواتير العميل</h2>{invoicesTable(invoices)}</section><section className={voucherSectionClass}><h2 className={voucherSectionTitleClass}>الإشعارات الدائنة والمدينة</h2>{taxNotesTable(customerTaxNotes(customer))}</section></>)}
        {profileTab === 'quotes' && (<>{stats}<section className={voucherSectionClass}><h2 className={voucherSectionTitleClass}>عروض أسعار العميل</h2>{quotesTable(quotesForCustomer)}</section></>)}
        {profileTab === 'receipts' && (<>{stats}<section className={voucherSectionClass}><h2 className={voucherSectionTitleClass}>سندات قبض العميل</h2>{receiptsTable(receipts)}</section></>)}
        {profileTab === 'statement' && (
          <>
            {statementToolbar(customer, () => setProfileTab('summary'), 'رجوع للملخص')}
            {statementDocument(customer)}
          </>
        )}
        {profileTab === 'contacts' && <div className="grid items-start gap-3 lg:grid-cols-2">{contactsCard}{followUpCard}</div>}
        {profileTab === 'sites' && <CustomerSites customer={customer} />}
        {profileTab === 'followup' && (
          <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>سجل المتابعة والملاحظات</h2>
              <div className="mb-3 flex flex-wrap gap-2">
                <select title="نوع المتابعة" value={noteType} onChange={e => setNoteType(e.target.value as CustomerNote['type'])} className={`${voucherInputClass} !w-32 shrink-0`}>
                  {Object.entries(NOTE_TYPE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
                <input title="ملاحظة جديدة" value={newNote} onChange={e => setNewNote(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleAddNote(); }}
                  placeholder="أضف ملاحظة أو نتيجة مكالمة أو اجتماع…" className={`${voucherInputClass} min-w-[220px] flex-1`} />
                <button onClick={handleAddNote} disabled={!newNote.trim() || saving} className={voucherBtnPrimaryClass}>
                  <MessageSquare size={16} /> إضافة
                </button>
              </div>
              <div className="space-y-2">
                {customer.notes.map(note => (
                  <article key={note.id} className="rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <VoucherBadge tone={note.type === 'call' ? 'in' : note.type === 'meeting' ? 'draft' : 'neutral'}>{noteTypeLabel(note.type)}</VoucherBadge>
                      <small className="font-bold text-slate-500">
                        {note.date.includes('T') ? new Date(note.date).toLocaleString('ar-SA', { calendar: 'gregory' }) : note.date}
                        {note.addedBy ? ` · ${note.addedBy}` : ''}
                      </small>
                      <button title="حذف الملاحظة" className={`${voucherIconBtnClass} ms-auto h-7 w-7 text-red-600`}
                        onClick={async () => {
                          if (await confirmAction({ title: 'حذف الملاحظة', message: 'ستُحذف هذه الملاحظة من ملف العميل.', confirmLabel: 'حذف الملاحظة', danger: true })) {
                            await updateSelected({ ...customer, notes: customer.notes.filter(n => n.id !== note.id) });
                          }
                        }}><Trash2 size={14} /></button>
                    </div>
                    <p className="m-0 font-bold leading-6 text-slate-800">{note.content}</p>
                  </article>
                ))}
                {customer.notes.length === 0 && <p className="py-8 text-center font-bold text-slate-400">لا ملاحظات مسجلة بعد</p>}
              </div>
            </section>
            <div className="grid gap-3">
              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>حالة العميل</h2>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(STATUS_LABELS).map(([key, val]) => (
                    <button key={key} onClick={() => handleUpdateStatus(key as CustomerStatus)} aria-pressed={customer.status === key}
                      className={`min-h-10 rounded-full border px-3 py-1 text-xs font-extrabold transition sm:min-h-8 ${customer.status === key ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
                      {val.label}
                    </button>
                  ))}
                </div>
              </section>
              {followUpCard}
              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>حذف العميل</h2>
                <p className="mb-3 flex items-start gap-2 text-xs font-bold leading-5 text-slate-500">
                  <CalendarClock size={15} className="mt-0.5 shrink-0" />
                  يُمنع الحذف إذا وُجدت فواتير أو سندات أو إشعارات ضريبية أو عروض أو عقود أو بلاغات أو مصاعد أو مطالبات أو ضمانات مرتبطة.
                </p>
                <button onClick={() => handleDeleteCustomer(customer)} className={`${voucherBtnClass} border-red-300 text-red-700 hover:bg-red-50`}>
                  <Trash2 size={16} /> حذف العميل
                </button>
              </section>
            </div>
          </div>
        )}
        <p className="hidden items-center gap-2 text-xs font-bold text-slate-400 lg:flex"><Building2 size={14} /> ملف عميل جيلكو المالية — الفواتير والعروض والسندات مرتبطة بمعرّف العميل، والقديم بالاسم الفريد فقط.</p>
      </>,
    );
  }

  return shell(<p className="rounded-md border border-slate-300 bg-white p-6 text-center font-bold text-slate-500">اختر عميلًا من القائمة.</p>);
};
