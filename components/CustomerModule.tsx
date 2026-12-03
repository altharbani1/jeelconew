import { CustomerSites } from './CustomerSites';

import React, { useState, useEffect, useMemo } from 'react';
// Added 'X' to the lucide-react import list
import { Users, Search, Plus, Phone, Mail, MapPin, Calendar, Edit, Trash2, Save, ArrowLeft, Clock, MessageSquare, UserCheck, Building, MoreVertical, PhoneCall, Filter, CheckCircle2, XCircle, FileText, PieChart, Printer, DollarSign, Wallet, FileCheck, X } from 'lucide-react';
import { Customer, CustomerStatus, CustomerNote, InvoiceData, ReceiptData, CompanyConfig } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useSales } from '../contexts/SalesContext.tsx';
import { getSalesInvoiceTotal } from '../lib/financialCalculations';
import { belongsToCustomer } from '../lib/customerMatching.mjs';

const STATUS_LABELS: Record<CustomerStatus, { label: string, color: string }> = {
  new: { label: 'عميل جديد', color: 'bg-blue-100 text-blue-700' },
  contacted: { label: 'تم التواصل', color: 'bg-purple-100 text-purple-700' },
  meeting_scheduled: { label: 'موعد معاينة', color: 'bg-amber-100 text-amber-700' },
  proposal_sent: { label: 'تم إرسال عرض', color: 'bg-indigo-100 text-indigo-700' },
  negotiation: { label: 'مفاوضات', color: 'bg-orange-100 text-orange-700' },
  contracted: { label: 'تم التعاقد', color: 'bg-green-100 text-green-700' },
  lost: { label: 'لم يتم الاتفاق', color: 'bg-gray-100 text-gray-500' },
};

interface Transaction {
  date: string;
  type: 'invoice' | 'opening' | 'receipt';
  number: string;
  description: string;
  debit: number;  // المبلغ المستحق (الفواتير)
  credit: number; // المبلغ المقبوض (السندات)
  balance?: number;
}

function normalized(value = '') {
  return (value || '').normalize('NFKC').replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776)).trim().toLowerCase();
}

function phoneKey(value: string) {
  return normalized(value).replace(/[^0-9]/g, '').replace(/^(?:00966|966)(?=5)/, '0');
}

function matchesCustomer(customer: Customer, term: string) {
  const query = normalized(term);
  const phone = /^[+0-9() -]+$/.test(query) ? phoneKey(query) : '';
  return [customer.fullName, customer.vatNumber, customer.nationalId].some(value => normalized(value).includes(query))
    || Boolean(phone && phoneKey(customer.phone).includes(phone));
}

function isDuplicate(a: Customer, b: Customer) {
  return normalized(a.fullName) === normalized(b.fullName)
    || Boolean(phoneKey(a.phone) && phoneKey(a.phone) === phoneKey(b.phone))
    || Boolean(normalized(a.vatNumber) && normalized(a.vatNumber) === normalized(b.vatNumber))
    || Boolean(normalized(a.nationalId) && normalized(a.nationalId) === normalized(b.nationalId));
}

export const CustomerModule: React.FC<{ statementOnly?: boolean }> = ({ statementOnly = false }) => {
  const {
    customers, invoices: allInvoices, receipts: allReceipts,
    saveSalesRecord, deleteSalesRecord
  } = useSales();

  const { currentUser } = useAuth();
  const customerSaving = React.useRef(false);
  const persistCustomer = async (customer: Customer, previous: Customer | null) => {
    if (customerSaving.current) return false;
    customerSaving.current = true;
    try {
      const saved = await saveSalesRecord('jilco_customers', customer.id, customer, previous || undefined);
      if (!saved) alert('تعذر تأكيد الحفظ. تحقق من الاتصال والتحديثات الأخيرة على ملف العميل ثم أعد المحاولة.');
      return saved;
    } finally {
      customerSaving.current = false;
    }
  };

  const [viewMode, setViewMode] = useState<'list' | 'form' | 'details' | 'sites' | 'statement'>('list');
  const [dueOnly, setDueOnly] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerStatus | 'all'>('all');
  const [config, setConfig] = useState<CompanyConfig | null>(null);

  // Form State
  const [formData, setFormData] = useState<Customer>({
    id: '', fullName: '', phone: '', email: '', address: '', type: 'individual', status: 'new',
    vatNumber: '', nationalId: '', createdAt: '', lastContactDate: '', notes: []
  });

  // Note State
  const [newNote, setNewNote] = useState('');
  const [noteType, setNoteType] = useState<'note' | 'call' | 'meeting'>('note');

  // Load Config (No need to load customers or invoices from LS manually)
  useEffect(() => {
    const savedGlobal = localStorage.getItem('jilco_quote_data');
    if (savedGlobal) try {
      const parsed = JSON.parse(savedGlobal);
      if (parsed.config) setConfig(parsed.config);
    } catch (e) { }
  }, []);

  // --- Actions ---

  const handleCreateNew = () => {
    setFormData({
      id: `C-${crypto.randomUUID()}`, fullName: '', phone: '', email: '', address: '', type: 'individual', status: 'new',
      vatNumber: '', nationalId: '', createdAt: new Date().toISOString().split('T')[0],
      lastContactDate: '', notes: []
    });
    setSelectedCustomer(null);
    setViewMode('form');
  };

  const handleViewDetails = (customer: Customer) => {
    setSelectedCustomer(customer);
    setViewMode('details');
  };

  const handleEdit = (customer: Customer) => {
    setFormData(customer);
    setSelectedCustomer(customer);
    setViewMode('form');
  };

  const handleSaveCustomer = async () => {
    if (!formData.fullName.trim() || !formData.phone.trim()) return alert('الاسم ورقم الهاتف حقول إلزامية');
    if (!selectedCustomer) {
      const duplicate = customers.find(customer => isDuplicate(customer, formData));
      if (duplicate && !window.confirm(`يوجد ملف مشابه باسم ${duplicate.fullName} (${duplicate.phone}). هل تريد إنشاء ملف مستقل؟`)) return;
    }
    const finalData = { ...formData, fullName: formData.fullName.trim(), phone: formData.phone.trim() };

    if (!selectedCustomer && finalData.notes.length === 0) {
      finalData.notes = [{ id: crypto.randomUUID(), date: new Date().toISOString(), content: 'تم إنشاء ملف العميل', type: 'note', addedBy: currentUser?.name }];
    }

    if (!await persistCustomer(finalData, selectedCustomer)) return;

    setViewMode('list');
    setSelectedCustomer(null);
  };

  const handleAddNote = async () => {
    if (!newNote.trim() || !selectedCustomer) return;
    const note: CustomerNote = { id: crypto.randomUUID(), date: new Date().toISOString(), content: newNote.trim(), addedBy: currentUser?.name, type: noteType };
    const updatedCustomer = { ...selectedCustomer, lastContactDate: noteType === 'note' ? selectedCustomer.lastContactDate : new Date().toLocaleDateString('en-CA'), notes: [note, ...selectedCustomer.notes] };

    if (!await persistCustomer(updatedCustomer, selectedCustomer)) return;
    setSelectedCustomer(updatedCustomer);
    setNewNote('');
  };

  const handleUpdateStatus = async (newStatus: CustomerStatus) => {
    if (!selectedCustomer) return;
    const note: CustomerNote = { id: crypto.randomUUID(), date: new Date().toISOString(), content: `تم تغيير الحالة من ${STATUS_LABELS[selectedCustomer.status].label} إلى ${STATUS_LABELS[newStatus].label}`, type: 'note', addedBy: currentUser?.name };
    const updatedCustomer = { ...selectedCustomer, status: newStatus, notes: [note, ...selectedCustomer.notes] };

    if (!await persistCustomer(updatedCustomer, selectedCustomer)) return;
    setSelectedCustomer(updatedCustomer);
  };

  // --- Statement Generation ---
  const customerStatement = useMemo(() => {
    if (!selectedCustomer) return { transactions: [], totalDebit: 0, totalCredit: 0, balance: 0, ambiguousRecords: 0 };
    const duplicateName = customers.filter(customer => customer.fullName === selectedCustomer.fullName).length > 1;
    const ambiguousRecords = duplicateName
      ? allInvoices.filter(invoice => invoice.status !== 'cancelled' && !invoice.customerId && invoice.customerName === selectedCustomer.fullName).length
        + allReceipts.filter(receipt => !receipt.customerId && receipt.receivedFrom === selectedCustomer.fullName).length
      : 0;

    const invoiceTransactions = allInvoices.filter(i => i.status !== 'cancelled' && belongsToCustomer(i, selectedCustomer, customers, 'customerName')).flatMap((invoice): Transaction[] => {
      const transactions: Transaction[] = [{
        date: invoice.date, type: 'invoice', number: invoice.number, description: 'فاتورة مبيعات ضريبية',
        debit: getSalesInvoiceTotal(invoice), credit: 0,
      }];
      const openingPaid = Number(invoice.openingPaidAmount) || 0;
      if (openingPaid > 0) transactions.push({
        date: invoice.date, type: 'opening', number: invoice.number,
        description: 'مدفوعات تاريخية مسجلة على الفاتورة',
        debit: 0, credit: openingPaid,
      });
      return transactions;
    });

    const receipts = allReceipts.filter(r => belongsToCustomer(r, selectedCustomer, customers, 'receivedFrom')).map(r => ({
      date: r.date, type: 'receipt' as const, number: r.number,
      description: `${r.invoiceId ? `دفعة على الفاتورة ${r.invoiceId}` : (r.forReason || 'دفعة غير مخصصة')} — ${r.paymentMethod === 'cash' ? 'نقداً' : r.paymentMethod === 'check' ? 'شيك' : 'تحويل بنكي'}`,
      debit: 0, credit: r.amount
    }));

    let runningBalance = 0;
    const typeOrder = { invoice: 0, opening: 1, receipt: 2 };
    const transactions: Transaction[] = [...invoiceTransactions, ...receipts]
      .sort((a, b) => a.date.localeCompare(b.date) || typeOrder[a.type] - typeOrder[b.type] || a.number.localeCompare(b.number))
      .map(transaction => ({ ...transaction, balance: runningBalance += transaction.debit - transaction.credit }));

    const totalDebit = transactions.reduce((s, t) => s + t.debit, 0);
    const totalCredit = transactions.reduce((s, t) => s + t.credit, 0);
    const balance = totalDebit - totalCredit;

    return { transactions, totalDebit, totalCredit, balance, ambiguousRecords };
  }, [selectedCustomer, customers, allInvoices, allReceipts]);

  const formatStatementAmount = (amount: number) => amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const balanceLabel = (balance: number) => balance > 0 ? 'مدين' : balance < 0 ? 'دائن' : 'مسدد';

  // --- Views ---

  if (statementOnly && viewMode !== 'statement') {
    const reportCustomers = customers.filter(c => matchesCustomer(c, searchTerm));
    return (
      <div className="min-w-0 w-full bg-white rounded-xl border border-gray-200 shadow-sm p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center mb-5"><div><h2 className="text-xl font-black text-jilco-900">كشوف حساب العملاء</h2><p className="text-xs text-gray-500 mt-1">اختر العميل لعرض الفواتير والمقبوضات والرصيد التراكمي</p></div><input title="بحث عن عميل" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="بحث بالاسم أو الجوال أو الرقم الضريبي أو السجل" className="p-2 border rounded-lg text-sm font-bold w-full sm:w-72" /></div>
        <div className="overflow-x-auto rounded-lg border"><table className="min-w-[36rem] w-full text-sm text-right"><thead className="bg-jilco-900 text-white"><tr><th className="p-3">العميل</th><th className="p-3">الهاتف</th><th className="p-3">الرقم الضريبي</th><th className="p-3 text-center">التقرير</th></tr></thead><tbody>{reportCustomers.map(customer => <tr key={customer.id} className="border-b hover:bg-gray-50"><td className="p-3 font-bold">{customer.fullName}</td><td className="p-3 font-mono">{customer.phone}</td><td className="p-3 font-mono">{customer.vatNumber || '-'}</td><td className="p-3 text-center"><button onClick={() => { setSelectedCustomer(customer); setViewMode('statement'); }} className="bg-jilco-50 text-jilco-800 px-4 py-2 rounded-lg font-bold">عرض كشف الحساب</button></td></tr>)}</tbody></table></div>
      </div>
    );
  }

  if (viewMode === 'statement' && selectedCustomer) {
    return (
      <div className="flex-1 bg-gray-200 p-8 overflow-auto flex flex-col items-center print:bg-white print:p-0 print:block">
        <div className="mb-6 flex justify-between w-[210mm] print:hidden">
          <button onClick={() => { if (statementOnly) { setSelectedCustomer(null); setViewMode('list'); } else setViewMode('details'); }} className="bg-white px-4 py-2 rounded-lg font-bold border border-gray-300 flex items-center gap-2"><ArrowLeft size={18} /> رجوع</button>
          <button onClick={() => window.print()} className="bg-jilco-900 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2"><Printer size={18} /> طباعة الكشف</button>
        </div>

        <div id="printable-area" className="print-document bg-white shadow-2xl w-[210mm] min-h-[297mm] relative flex flex-col p-0 print:shadow-none print:w-full print:m-0">
          {customerStatement.ambiguousRecords > 0 && <p role="alert" className="m-4 p-3 border border-amber-500 text-sm text-amber-900">يوجد {customerStatement.ambiguousRecords} مستند قديم باسم مطابق لأكثر من عميل. لم يُحتسب في الرصيد؛ اربطه بالعميل الصحيح من محرر الفاتورة أو سند القبض لاستكمال الكشف.</p>}
          <div className="flex flex-col flex-1 bg-white">
            <header className="px-10 py-6 border-b-2 border-jilco-900 flex justify-between items-center bg-white shrink-0">
              <div className="w-1/3 text-right">
                <h1 className="text-2xl font-black text-jilco-900 mb-0.5">{config?.headerTitle || 'جيلكو للمصاعد'}</h1>
                <p className="text-[10px] font-bold text-gray-500">{config?.headerSubtitle || 'JILCO ELEVATORS'}</p>
              </div>
              <div className="w-1/3 flex justify-center">
                {config?.logo && <img src={config.logo} alt="Logo" className="h-20 w-auto object-contain" />}
              </div>
              <div className="w-1/3 text-left">
                <h2 className="text-2xl font-black text-jilco-900 border-2 border-jilco-900 px-4 py-1 inline-block rounded-lg">كشف حساب عميل</h2>
                <p className="text-[10px] text-gray-400 font-bold mt-1">CUSTOMER ACCOUNT STATEMENT</p>
              </div>
            </header>

            <div className="px-10 py-6 flex-1 flex flex-col">
              <div className="grid grid-cols-2 gap-6 mb-6 bg-gray-50 p-5 border-b border-gray-200">
                <div>
                  <p className="text-xs font-bold text-gray-400 mb-1 uppercase tracking-widest">بيانات العميل</p>
                  <h3 className="text-xl font-black text-black mb-1">{selectedCustomer.fullName}</h3>
                  <p className="text-xs font-bold text-gray-600">{selectedCustomer.phone}</p>
                  <p className="text-xs text-gray-500 mt-1">{selectedCustomer.address}</p>
                </div>
                <div className="text-left flex flex-col items-end justify-center">
                  <div className="bg-white px-6 py-3 rounded-xl border-2 border-jilco-900 text-center">
                    <p className="text-[10px] font-black text-gray-500 uppercase mb-1">الرصيد الختامي / Closing Balance</p>
                    <span className="text-2xl font-black text-jilco-900 font-mono tabular-nums" dir="ltr">{formatStatementAmount(Math.abs(customerStatement.balance))}</span>
                    <p className="text-[9px] text-gray-700 font-black">{customerStatement.balance > 0 ? 'مستحق على العميل' : customerStatement.balance < 0 ? 'رصيد دائن للعميل' : 'الحساب مسدد'} — SAR</p>
                  </div>
                </div>
              </div>

              <table className="w-full table-fixed text-[10px] text-right border-collapse mb-5 print:text-[9px]">
                <thead className="print:table-header-group">
                  <tr className="bg-jilco-900 text-white font-black uppercase">
                    <th className="p-2 border border-gray-500 w-[4%] text-center">م</th>
                    <th className="p-2 border border-gray-500 w-[11%]">التاريخ</th>
                    <th className="p-2 border border-gray-500 w-[11%] text-center">الحركة</th>
                    <th className="p-2 border border-gray-500 w-[14%]">رقم المستند</th>
                    <th className="p-2 border border-gray-500 w-[24%]">البيان</th>
                    <th className="p-2 border border-gray-500 w-[12%] text-center">مدين</th>
                    <th className="p-2 border border-gray-500 w-[12%] text-center">دائن</th>
                    <th className="p-2 border border-gray-500 w-[12%] text-center">الرصيد</th>
                  </tr>
                </thead>
                <tbody>
                  {customerStatement.transactions.map((t, idx) => (
                    <tr key={`${t.type}-${t.number}`} className="border-b border-gray-400 even:bg-slate-50 break-inside-avoid">
                      <td className="p-2 border border-gray-400 text-center font-bold">{idx + 1}</td>
                      <td className="p-2 border border-gray-400 font-mono whitespace-nowrap" dir="ltr">{t.date}</td>
                      <td className="p-2 border border-gray-400 text-center"><span className={`inline-block px-1.5 py-0.5 rounded font-black ${t.type === 'invoice' ? 'bg-blue-100 text-blue-900' : 'bg-emerald-100 text-emerald-900'} print:bg-transparent print:text-black`}>{t.type === 'invoice' ? 'فاتورة' : t.type === 'opening' ? 'رصيد افتتاحي' : 'سند قبض'}</span></td>
                      <td className="p-2 border border-gray-400 font-mono font-bold text-jilco-900 whitespace-nowrap" dir="ltr">{t.number}</td>
                      <td className="p-2 border border-gray-400 font-bold text-gray-800 leading-4">{t.description}</td>
                      <td className="p-2 border border-gray-400 text-center font-mono font-black tabular-nums whitespace-nowrap print:text-black" dir="ltr">{t.debit > 0 ? formatStatementAmount(t.debit) : '-'}</td>
                      <td className="p-2 border border-gray-400 text-center font-mono font-black tabular-nums whitespace-nowrap text-green-800 print:text-black" dir="ltr">{t.credit > 0 ? formatStatementAmount(t.credit) : '-'}</td>
                      <td className="p-2 border border-gray-400 text-center font-mono font-black tabular-nums whitespace-nowrap" dir="ltr"><span>{formatStatementAmount(Math.abs(t.balance || 0))}</span><span className="block text-[8px] font-bold text-gray-600">{balanceLabel(t.balance || 0)}</span></td>
                    </tr>
                  ))}
                  {customerStatement.transactions.length === 0 && <tr><td colSpan={8} className="p-12 text-center text-gray-400 font-bold italic border border-gray-400">لا توجد عمليات مسجلة لهذا العميل</td></tr>}
                </tbody>
              </table>

              <div className="grid grid-cols-3 gap-3 mb-5 break-inside-avoid">
                <div className="border border-gray-400 bg-gray-50 p-3 text-center"><p className="text-[9px] font-bold text-gray-500">إجمالي الفواتير</p><p className="font-mono font-black tabular-nums" dir="ltr">{formatStatementAmount(customerStatement.totalDebit)} SAR</p></div>
                <div className="border border-gray-400 bg-gray-50 p-3 text-center"><p className="text-[9px] font-bold text-gray-500">إجمالي المقبوضات</p><p className="font-mono font-black tabular-nums" dir="ltr">{formatStatementAmount(customerStatement.totalCredit)} SAR</p></div>
                <div className="border-2 border-jilco-900 bg-white p-3 text-center"><p className="text-[9px] font-bold text-gray-500">الرصيد الختامي</p><p className="font-mono font-black tabular-nums" dir="ltr">{formatStatementAmount(Math.abs(customerStatement.balance))} SAR</p><p className="text-[8px] font-black">{balanceLabel(customerStatement.balance)}</p></div>
              </div>

              {/* Signature & Stamp */}
              <div className="mt-8 pb-4 flex justify-between items-end px-4">
                <div className="text-center w-1/3">
                  <p className="text-sm font-bold text-gray-800 mb-10">المحاسب</p>
                  <div className="border-b-2 border-dashed border-gray-400 w-2/3 mx-auto"></div>
                </div>
                <div className="text-center w-1/3 relative flex justify-center items-center min-h-[120px]">
                  {config?.stamp && (
                    <img src={config.stamp} alt="Stamp" className="w-32 object-contain opacity-90 mix-blend-multiply" />
                  )}
                  {!config?.stamp && (
                    <div className="w-24 h-24 border-2 border-dashed border-gray-300 rounded-full flex items-center justify-center text-gray-400 text-xs font-bold">الختم</div>
                  )}
                </div>
                <div className="text-center w-1/3">
                  <p className="text-sm font-bold text-gray-800 mb-10">توقيع العميل / المستلم</p>
                  <div className="border-b-2 border-dashed border-gray-400 w-2/3 mx-auto"></div>
                </div>
              </div>
            </div>

            <footer className="w-full bg-jilco-900 text-white py-3 px-10 flex justify-between items-center text-[10px] font-bold h-[45px]">
              <span>{config?.footerText || 'جيلكو للمصاعد - الإدارة المالية'}</span>
              <span dir="ltr">www.jilco-elevators.com</span>
            </footer>
          </div>
        </div>
      </div>
    );
  }

  if (viewMode === 'list') {
    const today = new Date().toLocaleDateString("sv-SE");
    const filteredCustomers = customers.filter(c => {
      const matchesSearch = matchesCustomer(c, searchTerm);
      const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
      return matchesSearch && matchesStatus && (!dueOnly || Boolean(c.followUpDate && c.followUpDate <= today));
    });

    return (
      <div className="flex-1 bg-gray-100 p-8 overflow-auto h-full animate-fade-in">
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-wrap gap-3 justify-between items-center mb-8">
            <div>
              <h1 className="text-2xl font-bold text-jilco-900 flex items-center gap-2"><Users className="text-gold-500" /> إدارة العملاء</h1>
              <p className="text-gray-500 text-sm mt-1">قاعدة بيانات العملاء ومتابعة الحالات</p>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={async () => {
                if(window.confirm('هل أنت متأكد من نقل العملاء من قاعدة البيانات القديمة للجديدة؟ لن تفقد أي بيانات.')) {
                  import('../services/cloudService').then(async m => {
                    const count = await m.cloudService.migrateLegacyCustomers();
                    alert(`✅ تم ترحيل ${count} ملف عميل بنجاح للجدول الجديد! يرجى تحديث الصفحة.`);
                  });
                }
              }} className="bg-orange-500 text-white px-4 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-orange-600 shadow-sm text-sm"><CheckCircle2 size={16} /> ترحيل البيانات للجدول الجديد</button>
              <button onClick={handleCreateNew} className="bg-jilco-600 text-white px-6 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-700 shadow-md"><Plus size={20} /> عميل جديد</button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
            <div className="p-4 border-b border-gray-100 flex flex-wrap gap-4 items-center bg-gray-50">
              <div className="relative flex-1 min-w-[250px]">
                <Search className="absolute right-3 top-2.5 text-gray-400" size={18} />
                <input type="text" placeholder="بحث بالاسم أو الجوال أو الرقم الضريبي أو السجل" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full pr-10 pl-4 py-2 border border-gray-400 rounded-lg text-sm outline-none bg-white text-black font-bold" />
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={dueOnly} onChange={e => setDueOnly(e.target.checked)} />المتابعات المستحقة حتى اليوم</label>
              <select title="تصفية حسب الحالة" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)} className="p-2 border border-gray-400 rounded-lg text-sm outline-none bg-white text-black font-bold w-48">
                <option value="all">جميع الحالات</option>
                {Object.entries(STATUS_LABELS).map(([key, val]) => <option key={key} value={key}>{val.label}</option>)}
              </select>
            </div>

            <table className="w-full text-sm text-right">
              <thead className="bg-white text-gray-500 font-medium border-b border-gray-200">
                <tr><th className="p-4">الاسم</th><th className="p-4">معلومات الاتصال</th><th className="p-4">الحالة</th><th className="p-4 text-center">إجراءات</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {filteredCustomers.map((customer) => (
                  <tr key={customer.id} className="hover:bg-gray-50 group transition-colors">
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-jilco-100 text-jilco-700 flex items-center justify-center font-bold text-xs">{customer.fullName.charAt(0)}</div>
                        <div>
                          <p className="font-bold text-gray-900 cursor-pointer hover:text-jilco-600" onClick={() => handleViewDetails(customer)}>{customer.fullName}</p>
                          <p className="text-[10px] text-gray-400">{customer.type === 'individual' ? 'فرد' : 'شركة'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="p-4 text-xs">
                      <p className="flex items-center gap-1 text-gray-600 font-bold"><Phone size={12} /> <span dir="ltr">{customer.phone}</span></p>
                      {(customer.followUpDate || customer.followUpOwner) && <p>المتابعة: {customer.followUpDate} {customer.followUpOwner}</p>}
                      {customer.email && <p className="flex items-center gap-1 text-gray-500 font-bold"><Mail size={12} /> {customer.email}</p>}
                    </td>
                    <td className="p-4"><span className={`px-2 py-1 rounded-full text-[10px] font-bold border ${STATUS_LABELS[customer.status].color}`}>{STATUS_LABELS[customer.status].label}</span></td>
                    <td className="p-4">
                      <div className="flex justify-center gap-2">
                        <button onClick={() => handleViewDetails(customer)} className="p-2 text-jilco-600 hover:bg-jilco-50 rounded-full" title="عرض التفاصيل"><UserCheck size={16} /></button>
                        <button title="تعديل" onClick={() => handleEdit(customer)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-full"><Edit size={16} /></button>
                        <button title="حذف" onClick={async () => { if (window.confirm('حذف العميل؟')) await deleteSalesRecord('jilco_customers', customer.id) }} className="p-2 text-red-500 hover:bg-red-50 rounded-full"><Trash2 size={16} /></button>
                      </div>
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

  if ((viewMode === 'details' || viewMode === 'sites') && selectedCustomer) {
    return (
      <div className="flex-1 bg-gray-100 p-4 sm:p-6 h-full min-h-0 flex flex-col animate-fade-in overflow-y-auto lg:overflow-hidden">
        <div className="mb-6 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <button title="رجوع" onClick={() => setViewMode('list')} className="p-2 bg-white rounded-full shadow-sm hover:bg-gray-50 text-gray-600"><ArrowLeft size={20} /></button>
            <div><h1 className="text-2xl font-bold text-jilco-900">{selectedCustomer.fullName}</h1><p className="text-sm text-gray-500">{selectedCustomer.phone}</p></div>
          </div>
        </div>

        <nav aria-label="أقسام ملف العميل" className="mb-4 flex flex-wrap gap-2">
          {([['details', 'ملخص العميل'], ['sites', 'المواقع والمصاعد']] as const).map(([mode, title]) =>
            <button key={mode} aria-pressed={viewMode === mode} onClick={() => setViewMode(mode)} className={`rounded-lg px-4 py-2 font-bold ${viewMode === mode ? 'bg-jilco-900 text-white' : 'bg-white text-gray-700'}`}>{title}</button>)}
        </nav>
        {viewMode === 'sites' ? <CustomerSites customer={selectedCustomer} /> :
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-6 lg:min-h-0 lg:overflow-hidden pb-8">
          <div className="space-y-6 lg:overflow-y-auto pr-1">
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200">
              <h3 className="font-bold text-gray-700 mb-4 flex items-center gap-2"><DollarSign size={18} className="text-gold-600" /> ملخص مالي سريع</h3>
              <div className="space-y-3">
                <div className="bg-red-50 p-3 rounded-xl border border-red-100"><p className="text-[10px] text-red-800 font-bold uppercase">إجمالي الفواتير</p><p className="text-xl font-black text-red-700">{customerStatement.totalDebit.toLocaleString()} SAR</p></div>
                <div className="bg-green-50 p-3 rounded-xl border border-green-100"><p className="text-[10px] text-green-800 font-bold uppercase">إجمالي المحصل</p><p className="text-xl font-black text-green-700">{customerStatement.totalCredit.toLocaleString()} SAR</p></div>
                <div className="bg-jilco-900 p-3 rounded-xl"><p className="text-[10px] text-blue-100 font-bold uppercase">المتبقي (المديونية)</p><p className="text-xl font-black text-white">{customerStatement.balance.toLocaleString()} SAR</p></div>
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200">
              <h3 className="font-bold text-gray-700 mb-4 flex items-center gap-2"><Calendar size={18} className="text-blue-600" /> حالة العميل</h3>
              <div className="flex flex-wrap gap-2">
                {Object.entries(STATUS_LABELS).map(([key, val]) => (
                  <button key={key} onClick={() => handleUpdateStatus(key as CustomerStatus)} className={`px-3 py-1.5 rounded-full text-[10px] font-bold border transition-all ${selectedCustomer.status === key ? 'bg-jilco-900 text-white border-jilco-900' : 'bg-white text-gray-400 border-gray-200 hover:border-jilco-300'}`}>{val.label}</button>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-2 bg-white rounded-2xl shadow-sm border border-gray-200 flex flex-col overflow-hidden">
            <div className="p-4 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
              <h3 className="font-bold text-gray-800 flex items-center gap-2"><MessageSquare size={18} className="text-jilco-600" /> سجل المتابعة والملاحظات</h3>
              <span className="text-xs text-gray-400 font-bold">آخر تواصل: {selectedCustomer.lastContactDate}</span>
            </div>
            <div className="p-4 border-b flex flex-wrap gap-2">
              <input type="text" value={newNote} onChange={e => setNewNote(e.target.value)} placeholder="أضف ملاحظة أو نتيجة اتصال جديدة..." className="min-w-0 flex-1 p-2.5 border border-gray-300 rounded-xl text-black bg-white font-bold outline-none focus:ring-2 focus:ring-jilco-500" />
              <button onClick={handleAddNote} className="bg-jilco-900 text-white px-6 rounded-xl font-bold hover:bg-black transition-colors">إضافة</button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {selectedCustomer.notes.map(note => (
                <div key={note.id} className="p-4 bg-gray-50 rounded-2xl border border-gray-100 relative group shadow-sm">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-[10px] text-gray-400 font-mono">{note.date.includes('T') ? new Date(note.date).toLocaleString('ar-SA', { calendar: 'gregory' }) : note.date} {note.addedBy}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[8px] font-black uppercase ${note.type === 'call' ? 'bg-blue-100 text-blue-600' : 'bg-gray-200 text-gray-600'}`}>{note.type}</span>
                  </div>
                  <p className="text-sm text-gray-700 font-bold leading-relaxed">{note.content}</p>
                  <button title="حذف الملاحظة" onClick={async () => {
                    if (window.confirm('حذف؟')) {
                      const updated = { ...selectedCustomer, notes: selectedCustomer.notes.filter(n => n.id !== note.id) };
                      if (!await persistCustomer(updated, selectedCustomer)) return;
                      setSelectedCustomer(updated);
                    }
                  }} className="absolute top-2 left-2 text-red-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          </div>
        </div>}
      </div>
    );
  }

  // Edit/New Form View
  if (viewMode === 'form') {
    return (
      <div className="flex-1 bg-gray-100 p-8 overflow-auto h-full flex justify-center items-start animate-fade-in">
        <div className="w-full max-w-2xl bg-white rounded-3xl shadow-xl border border-gray-200 overflow-hidden">
          <div className="p-6 bg-jilco-900 text-white flex justify-between items-center">
            <h2 className="text-xl font-bold flex items-center gap-2">{formData.id ? <Edit size={20} /> : <Plus size={20} />} {formData.id ? 'تحديث ملف العميل' : 'تسجيل عميل جديد'}</h2>
            <button title="إغلاق" onClick={() => setViewMode('list')} className="text-white/70 hover:text-white"><X size={24} /></button>
          </div>
          <div className="p-8 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="md:col-span-2">
                <label htmlFor="customer-full-name" className="block text-xs font-black text-gray-500 mb-2 uppercase">الاسم الكامل <span className="text-red-500">*</span></label>
                <input id="customer-full-name" type="text" value={formData.fullName} onChange={e => setFormData({ ...formData, fullName: e.target.value })} className="w-full p-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-jilco-500 outline-none font-bold text-black" placeholder="اسم العميل أو الشركة" />
              </div>
              <div>
                <label htmlFor="customer-phone" className="block text-xs font-black text-gray-500 mb-2 uppercase">رقم الجوال <span className="text-red-500">*</span></label>
                <input id="customer-phone" type="text" value={formData.phone} onChange={e => setFormData({ ...formData, phone: e.target.value })} className="w-full p-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-jilco-500 outline-none font-mono font-bold text-black" dir="ltr" placeholder="05xxxxxxxx" />
              </div>
              <div>
                <label htmlFor="customer-email" className="block text-xs font-black text-gray-500 mb-2 uppercase">البريد الإلكتروني</label>
                <input id="customer-email" type="email" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })} className="w-full p-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-jilco-500 outline-none font-bold text-black" dir="ltr" placeholder="mail@example.com" />
              </div>
              <div className="md:col-span-2">
                <label htmlFor="customer-address" className="block text-xs font-black text-gray-500 mb-2 uppercase">العنوان / الموقع</label>
                <input id="customer-address" type="text" value={formData.address} onChange={e => setFormData({ ...formData, address: e.target.value })} className="w-full p-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-jilco-500 outline-none font-bold text-black" placeholder="المدينة، الحي" />
              </div>
              <label className="text-sm font-bold">مسؤول المتابعة<input value={formData.followUpOwner || ""} onChange={e => setFormData({ ...formData, followUpOwner: e.target.value })} className="block w-full rounded-lg border p-3" /></label>
              <label className="text-sm font-bold">موعد المتابعة القادمة<input type="date" value={formData.followUpDate || ""} onChange={e => setFormData({ ...formData, followUpDate: e.target.value })} className="block w-full rounded-lg border p-3" /></label>
              <div><label htmlFor="customer-national-id" className="block text-xs font-black text-gray-500 mb-2 uppercase">رقم الهوية / السجل التجاري</label><input id="customer-national-id" placeholder="رقم الهوية أو السجل التجاري" type="text" value={formData.nationalId || ''} onChange={e => setFormData({ ...formData, nationalId: e.target.value })} className="w-full p-3 border border-gray-300 rounded-xl font-bold text-black" /></div>
              <div><label htmlFor="customer-vat-number" className="block text-xs font-black text-gray-500 mb-2 uppercase flex items-center gap-1">الرقم الضريبي (VAT)</label><input id="customer-vat-number" placeholder="مثال: 300xxxxxxxxx" type="text" dir="ltr" value={formData.vatNumber || ''} onChange={e => setFormData({ ...formData, vatNumber: e.target.value })} className="w-full p-3 border border-amber-300 bg-amber-50 rounded-xl font-mono font-bold text-black focus:ring-2 focus:ring-amber-400 outline-none" /></div>
              <div><label htmlFor="customer-status" className="block text-xs font-black text-gray-500 mb-2 uppercase">الحالة</label>
                <select id="customer-status" title="حالة العميل" value={formData.status} onChange={e => setFormData({ ...formData, status: e.target.value as any })} className="w-full p-3 border border-gray-300 rounded-xl font-bold text-black bg-white outline-none">
                  {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-6 border-t">
              <button onClick={() => setViewMode('list')} className="px-6 py-2.5 rounded-xl font-bold text-gray-500 hover:bg-gray-100">إلغاء</button>
              <button onClick={handleSaveCustomer} className="bg-jilco-600 text-white px-8 py-2.5 rounded-xl font-bold flex items-center gap-2 hover:bg-jilco-700 shadow-lg"><Save size={20} /> حفظ الملف</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
