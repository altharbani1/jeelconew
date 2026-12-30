import React, { useState, useEffect } from 'react';
import {
  ShoppingBag, Users, Package, FileText, Banknote,
  Plus, Search, Edit, Trash2, Save, X, Filter,
  ArrowLeft, ArrowDown, ArrowUp, Calendar, Truck, Upload, ImageIcon, Paperclip, Download, Briefcase, Printer, MapPin, Phone, Mail, Globe, CreditCard, BarChart3, Eye, Share2
} from 'lucide-react';
import { Supplier, SupplierProduct, PurchaseInvoice, SupplierPayment, QuoteItem, Attachment, Project, CompanyConfig } from '../types';
import { useData } from '../contexts/DataContext.tsx';
import { useInventory } from '../contexts/InventoryContext.tsx';
import { usePurchase } from '../contexts/PurchaseContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { ShareButton } from './ShareButton';
import {
  voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass,
  voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass,
  voucherIconBtnClass, voucherThClass, voucherTdClass, VoucherBadge, VoucherStats,
  VoucherPrint,
} from './VoucherPrint';

type PurchaseTab = 'suppliers' | 'products' | 'invoices' | 'payments' | 'statement' | 'reports';

const INITIAL_CONFIG: CompanyConfig = {
  taxNumber: '',
  logo: null, stamp: null, headerTitle: 'جيلكو للمصاعد', headerSubtitle: '', footerText: '', contactPhone: '', contactEmail: '', bankAccounts: []
};

// --- Helper: Tafqit ---
const tafqit = (number: number): string => {
  if (number === 0) return "صفر";
  const units = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة"];
  const thousands = ["", "ألف", "ألفان", "ثلاثة آلاف", "أربعة آلاف", "خمسة آلاف", "ستة آلاف", "سبعة آلاف", "ثمانية آلاف", "تسعة آلاف"];
  if (number >= 1000000) return `${number} ريال سعودي`;
  const k = Math.floor(number / 1000);
  const remainder = number % 1000;
  let text = "";
  if (k > 0) {
    if (k === 1) text += "ألف";
    else if (k === 2) text += "ألفان";
    else if (k >= 3 && k <= 10) text += thousands[k];
    else text += `${k} ألف`;
    if (remainder > 0) text += " و ";
  }
  if (remainder > 0 || text === "") text += `${remainder}`;
  return text + " ريال سعودي فقط لا غير";
};

export const PurchaseModule: React.FC<{ initialTab?: PurchaseTab; reportOnly?: boolean }> = ({ initialTab = 'invoices', reportOnly = false }) => {
  const {
    suppliers,
    purchaseInvoices: invoices,
    supplierPayments: payments,
    savePurchaseRecord: saveRecord,
    deletePurchaseRecord: deleteRecordLocallyAndCloud
  } = usePurchase();

  const { projects } = useProject();
  const { supplierProducts: products, saveInventoryRecord } = useInventory();

  const [activeTab, setActiveTab] = useState<PurchaseTab>(initialTab);

  // --- STATE ---
  const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);

  // Search States
  const [supplierSearch, setSupplierSearch] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');

  // Form States (Modals)
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [currentSupplier, setCurrentSupplier] = useState<Partial<Supplier>>({});

  const [showProductModal, setShowProductModal] = useState(false);
  const [currentProduct, setCurrentProduct] = useState<Partial<SupplierProduct>>({});

  const [showInvoiceEditor, setShowInvoiceEditor] = useState(false);
  const [currentInvoice, setCurrentInvoice] = useState<Partial<PurchaseInvoice>>({ items: [], attachments: [], paymentType: 'credit' });

  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [detailsInvoice, setDetailsInvoice] = useState<PurchaseInvoice | null>(null);
  const [invoiceDirty, setInvoiceDirty] = useState(true);
  const [invoiceSaving, setInvoiceSaving] = useState(false);
  const [supplierFilter, setSupplierFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [newItem, setNewItem] = useState({ description: '', partNumber: '', quantity: '', unit: 'حبة', unitPrice: '' });
  const [currentPayment, setCurrentPayment] = useState<Partial<SupplierPayment>>({ method: 'transfer', date: new Date().toISOString().split('T')[0] });

  // Print State
  const [printingInvoice, setPrintingInvoice] = useState<PurchaseInvoice | null>(null);
  const [printingPayment, setPrintingPayment] = useState<SupplierPayment | null>(null);

  // Statement State
  const [statementSupplierId, setStatementSupplierId] = useState<string>('');
  const [reportStartDate, setReportStartDate] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1).toLocaleDateString('en-CA'));
  const [reportEndDate, setReportEndDate] = useState(new Date().toLocaleDateString('en-CA'));

  // --- PERSISTENCE ---
  useEffect(() => {
    try {
      const conf = localStorage.getItem('jilco_quote_data');
      if (conf) {
        const parsedConf = JSON.parse(conf);
        if (parsedConf.config) setConfig(parsedConf.config);
      }
    } catch (e) { console.error(e); }
  }, []);

  // --- ACTIONS ---

  // Suppliers
  const handleSaveSupplier = async () => {
    if (!currentSupplier.name) return alert('اسم المورد مطلوب');

    if (currentSupplier.id) {
      await saveRecord('jilco_suppliers', currentSupplier.id, currentSupplier);
    } else {
      const newSupplier: Supplier = { ...currentSupplier as Supplier, id: Date.now().toString() };
      await saveRecord('jilco_suppliers', newSupplier.id, newSupplier);
    }
    setShowSupplierModal(false);
    setCurrentSupplier({});
  };

  const handleDeleteSupplier = async (id: string) => {
    if (window.confirm('حذف المورد سيؤثر على الفواتير المرتبطة. هل أنت متأكد؟')) {
      await deleteRecordLocallyAndCloud('jilco_suppliers', id);
    }
  };

  // Products
  const handleSaveProduct = async () => {
    if (!currentProduct.name) return;
    if (currentProduct.id) {
      await saveRecord('jilco_supplier_products', currentProduct.id, currentProduct);
    } else {
      const newProd: SupplierProduct = {
        ...currentProduct as SupplierProduct,
        id: Date.now().toString(),
        supplierId: currentProduct.supplierId || ''
      };
      await saveRecord('jilco_supplier_products', newProd.id, newProd);
    }
    setShowProductModal(false);
    setCurrentProduct({});
  };

  // Invoices
  const updateInvoice = (patch: Partial<PurchaseInvoice>) => {
    setCurrentInvoice(prev => ({ ...prev, ...patch }));
    setInvoiceDirty(true);
  };

  const handleSaveInvoice = async () => {
    if (!currentInvoice.supplierId || !currentInvoice.items?.length) return alert('اختر المورد وأضف منتجات');
    if (invoiceSaving) return;
    setInvoiceSaving(true);
    try {
      const subtotal = currentInvoice.items.reduce((sum, i) => sum + i.total, 0);
      const tax = subtotal * 0.15;
      const grandTotal = subtotal + tax;
      const proj = projects.find(pr => pr.id === currentInvoice.projectId);
      const status = currentInvoice.status || 'approved';
      const existing = currentInvoice.id ? invoices.find(i => i.id === currentInvoice.id) : undefined;
      // Legacy invoices (no flag) already had stock applied when created.
      const alreadyStocked = existing ? (existing.stockApplied ?? existing.status !== 'draft') : false;
      const shouldStock = status !== 'draft' && !alreadyStocked;
      const invoiceData: PurchaseInvoice = {
        ...currentInvoice as PurchaseInvoice,
        id: currentInvoice.id || `PINV-${Date.now()}`,
        number: currentInvoice.number || `PINV-${Date.now().toString().slice(-6)}`,
        date: currentInvoice.date || new Date().toISOString().split('T')[0],
        totalAmount: subtotal,
        taxAmount: tax,
        grandTotal,
        paidAmount: currentInvoice.paidAmount || 0,
        status,
        paymentType: currentInvoice.paymentType || 'credit',
        attachments: currentInvoice.attachments || [],
        projectName: proj ? proj.name : undefined,
        stockApplied: alreadyStocked || shouldStock,
      };
      await saveRecord('jilco_purchase_invoices', invoiceData.id, invoiceData);
      if (shouldStock) {
        for (const item of invoiceData.items) {
          const product = products.find(pr => pr.name === item.description);
          if (product) {
            const updatedProduct = { ...product, currentQuantity: (product.currentQuantity || 0) + item.quantity };
            const trx = {
              id: `INV-TRX-${invoiceData.id}-${Date.now()}-${Math.random()}`,
              productId: product.id, productName: product.name,
              date: new Date().toISOString().split('T')[0], type: 'in' as const,
              quantity: item.quantity, referenceSource: 'purchase' as const,
              referenceId: invoiceData.number, referenceName: getSupplierName(invoiceData.supplierId),
              notes: `شراء آلي فاتورة ${invoiceData.number}`,
            };
            await saveInventoryRecord('jilco_supplier_products', updatedProduct.id, updatedProduct);
            await saveInventoryRecord('jilco_inventory_transactions', trx.id, trx);
          }
        }
      }
      setCurrentInvoice(invoiceData);
      setInvoiceDirty(false);
    } catch (e) {
      console.error(e);
      alert('تعذر حفظ فاتورة الشراء. حاول مرة أخرى.');
    } finally {
      setInvoiceSaving(false);
    }
  };

  // Payments
  const handleSavePayment = async () => {
    if (!currentPayment.supplierId || !currentPayment.amount) return alert('بيانات ناقصة');

    const paymentData: SupplierPayment = {
      ...currentPayment as SupplierPayment,
      id: currentPayment.id || Date.now().toString(),
    };

    await saveRecord('jilco_supplier_payments', paymentData.id, paymentData);

    // ======= ربط الدفعة بالفاتورة وتحديث حالتها =======
    if (paymentData.invoiceId) {
      const invoice = invoices.find(inv => inv.id === paymentData.invoiceId);
      if (invoice) {
        // جمع كل الدفعات المرتبطة بهذه الفاتورة (بما فيها الجديدة)
        const allPaymentsForInvoice = [
          ...payments.filter(p => p.invoiceId === invoice.id && p.id !== paymentData.id),
          paymentData
        ];
        const totalPaidForInvoice = allPaymentsForInvoice.reduce((s, p) => s + (p.amount || 0), 0);
        let newStatus: PurchaseInvoice['status'];
        if (totalPaidForInvoice >= invoice.grandTotal) {
          newStatus = 'paid';
        } else if (totalPaidForInvoice > 0) {
          newStatus = 'partial';
        } else {
          newStatus = invoice.status === 'approved' ? 'approved' : 'pending';
        }
        const updatedInvoice = { ...invoice, paidAmount: totalPaidForInvoice, status: newStatus };
        await saveRecord('jilco_purchase_invoices', invoice.id, updatedInvoice);
      }
    }
    // ====================================================

    setShowPaymentModal(false);
    setCurrentPayment({ method: 'transfer', date: new Date().toISOString().split('T')[0] });
  };

  // --- FILE HANDLING ---
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.size > 2 * 1024 * 1024) return alert('حجم الملف كبير جداً (الحد الأقصى 2 ميجا)');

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
          setCurrentInvoice(prev => ({ ...prev, attachments: [...(prev.attachments || []), newAttachment] })); setInvoiceDirty(true);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const removeAttachment = (id: string) => {
setCurrentInvoice(prev => ({ ...prev, attachments: (prev.attachments || []).filter(a => a.id !== id) })); setInvoiceDirty(true);
  };

  // --- RENDER HELPERS ---

  const getSupplierName = (id: string) => suppliers.find(s => s.id === id)?.name || 'غير معروف';

  const money = (n?: number) => `${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
  const paidOf = (inv: PurchaseInvoice) => payments.filter(pay => pay.invoiceId === inv.id).reduce((sum, pay) => sum + (pay.amount || 0), 0) || inv.paidAmount || 0;
  const statusMeta = (status: PurchaseInvoice['status']) => ({
    draft: { label: 'مسودة', tone: 'neutral' as const },
    approved: { label: 'معتمدة / مستحقة', tone: 'draft' as const },
    pending: { label: 'معتمدة / مستحقة', tone: 'draft' as const },
    partial: { label: 'مدفوعة جزئيًا', tone: 'in' as const },
    paid: { label: 'مدفوعة', tone: 'ok' as const },
  }[status]);
  const openNewInvoice = () => {
    setDetailsInvoice(null);
    setCurrentInvoice({ date: new Date().toISOString().split('T')[0], items: [], status: 'draft', paymentType: 'credit', attachments: [], paidAmount: 0, stockApplied: false });
    setInvoiceDirty(true); setShowInvoiceEditor(true);
  };
  const openInvoice = (inv: PurchaseInvoice) => { setDetailsInvoice(null); setCurrentInvoice(inv); setInvoiceDirty(false); setShowInvoiceEditor(true); };

  const renderPurchaseSheet = (inv: Partial<PurchaseInvoice>, draftUnsaved = false) => {
    const supplier = suppliers.find(sup => sup.id === inv.supplierId);
    const items = inv.items || [];
    const subtotal = inv.totalAmount ?? items.reduce((sum, i) => sum + i.total, 0);
    const tax = inv.taxAmount ?? subtotal * 0.15;
    const grand = inv.grandTotal ?? subtotal + tax;
    const paid = inv.id ? paidOf(inv as PurchaseInvoice) : (inv.paidAmount || 0);
    const linked = inv.id ? payments.filter(pay => pay.invoiceId === inv.id) : [];
    return (
      <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className="mx-auto w-full max-w-[900px] rounded-md border border-slate-400 bg-white p-3.5 text-[#14202e] print:max-w-none print:border-0 print:p-0">
        {draftUnsaved && <div className="mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900 print:hidden">مسودة غير محفوظة</div>}
        <header className="flex items-center justify-between gap-4 rounded border-b-[3px] border-[#087474] bg-[#1b2b5b] px-3.5 py-2.5 text-white">
          <div className="flex items-center gap-3">
            {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1" />}
            <div><b className="text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
            <div className="text-[11px] font-bold text-[#b9c6e4]">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div></div>
          </div>
          {(config.commercialRegistration || config.taxNumber) && <div className="text-left text-[11px] font-bold text-[#b9c6e4]">
            {config.commercialRegistration && <div>سجل تجاري<br /><b dir="ltr" className="text-[13px] text-white">{config.commercialRegistration}</b></div>}
            {config.taxNumber && <div>الرقم الضريبي<br /><b dir="ltr" className="text-[13px] text-white">{config.taxNumber}</b></div>}
          </div>}
        </header>
        <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-[#1b2b5b]">فاتورة شراء</h2></div>
        <div className="mb-3.5 flex flex-wrap justify-center gap-x-6 gap-y-1 font-extrabold text-slate-600">
          <span>رقم الفاتورة: <b dir="ltr" className="text-[#1b2b5b]">{inv.number || '—'}</b></span>
          <span>التاريخ: <b dir="ltr" className="text-[#1b2b5b]">{inv.date || '—'}</b></span>
          <span>الحالة: <b>{statusMeta(inv.status || 'draft').label}</b></span>
        </div>
        <dl className="m-0 mb-3 overflow-hidden rounded border border-slate-300">
          {[['المورد', `${supplier?.name || '—'}${supplier?.vatNumber ? ` — ضريبي ${supplier.vatNumber}` : ''}`],
            ['المشروع', inv.projectName || 'عام (مخزون)'],
            ['طريقة الدفع', inv.paymentType === 'cash' ? 'نقدًا' : inv.paymentType === 'transfer' ? 'تحويل بنكي' : 'آجل'],
            ...(inv.attachments?.length ? [['المرفقات', inv.attachments.map(a => a.name).join('، ')] as [string, string]] : []),
            ...(inv.notes ? [['ملاحظات', inv.notes] as [string, string]] : []),
          ].map(([label, value]) => (
            <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr]">
              <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt><dd className="m-0 px-3 py-2 font-bold">{value}</dd>
            </div>))}
        </dl>
        <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse">
          <thead><tr>{['الصنف', 'رقم القطعة', 'الكمية', 'سعر الوحدة قبل الضريبة', 'الإجمالي قبل الضريبة'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
          <tbody>{items.map((item, idx) => <tr key={item.id || idx}>
            <td className={`${voucherTdClass} font-bold`}>{item.description}</td>
            <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{(item as any).partNumber || item.details || '—'}</td>
            <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{item.quantity} {item.unit || ''}</td>
            <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(item.unitPrice)}</td>
            <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{money(item.total)}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="ms-auto mt-3 w-full max-w-[340px] overflow-hidden rounded-md border border-slate-300">
          {[['المجموع قبل الضريبة', subtotal], ['ضريبة القيمة المضافة 15%', tax]].map(([label, value]) => (
            <div key={label as string} className="flex justify-between border-b border-slate-200 px-3 py-2 font-extrabold"><span>{label}</span><b dir="ltr" className="tabular-nums">{money(value as number)}</b></div>))}
          <div className="flex justify-between bg-[#1b2b5b] px-3 py-2 text-base font-black text-white"><span>الإجمالي شامل الضريبة</span><b dir="ltr" className="tabular-nums">{money(grand)}</b></div>
          <div className="flex justify-between border-b border-slate-200 px-3 py-2 font-extrabold"><span>المدفوع</span><b dir="ltr" className="tabular-nums">{money(paid)}</b></div>
          <div className="flex justify-between bg-red-50 px-3 py-2 font-extrabold text-red-800"><span>المتبقي للمورد</span><b dir="ltr" className="tabular-nums">{money(Math.max(0, grand - paid))}</b></div>
        </div>
        {linked.length > 0 && <>
          <h3 className={voucherSectionTitleClass + ' mt-4'}>الدفعات وسندات الصرف المرتبطة</h3>
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] border-collapse">
            <thead><tr>{['سند الصرف', 'التاريخ', 'طريقة الدفع', 'المرجع', 'المبلغ', 'إجراء'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
            <tbody>{linked.map(pay => <tr key={pay.id}>
              <td className={voucherTdClass}><VoucherBadge tone="in">PV-{pay.id.slice(-6)}</VoucherBadge></td>
              <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{pay.date}</td>
              <td className={voucherTdClass}>{pay.method === 'cash' ? 'نقدًا' : pay.method === 'check' ? 'شيك' : 'تحويل بنكي'}</td>
              <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{pay.referenceNumber || pay.notes || '—'}</td>
              <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{money(pay.amount)}</td>
              <td className={`${voucherTdClass} print:hidden`}><button title="طباعة سند الصرف" onClick={() => setPrintingPayment(pay)} className={voucherIconBtnClass}><Printer size={15} /></button></td>
            </tr>)}</tbody>
          </table></div>
        </>}
        <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600">
          {['المستلم', 'المحاسب', 'المعتمِد'].map(x => <div key={x} className="border-t border-slate-400 pt-1.5">{x}</div>)}
        </div>
      </div>
    );
  };

  // --- PRINTABLE PAYMENT VOUCHER (approved voucher design) ---
  const renderPrintablePayment = () => {
    if (!printingPayment) return null;
    const supplier = suppliers.find(sup => sup.id === printingPayment.supplierId);
    const linkedInvoice = printingPayment.invoiceId ? invoices.find(i => i.id === printingPayment.invoiceId) : undefined;
    return (
      <div className="fixed inset-0 z-[200] overflow-auto bg-[#eef1f3] p-3 print:static print:bg-white print:p-0" style={voucherFontStyle}>
        <div className="no-print mx-auto mb-3 flex max-w-[860px] flex-wrap gap-2">
          <button onClick={() => setPrintingPayment(null)} className={voucherBtnClass}><X size={15} /> إغلاق</button>
          <span className="flex-1" />
          <ShareButton elementId="printable-area" fileName={`سند-صرف-PV-${printingPayment.id.slice(-6)}`} documentTitle={`سند صرف PV-${printingPayment.id.slice(-6)}`} recipientPhone={supplier?.phone} recipientName={supplier?.name} documentType="receipt" className={voucherBtnClass} />
          <button onClick={() => window.print()} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة</button>
        </div>
        <VoucherPrint config={config} kind="payment" number={`PV-${printingPayment.id.slice(-6)}`} date={printingPayment.date}
          party={supplier?.name || ''} amount={printingPayment.amount} amountInWords={tafqit(printingPayment.amount)}
          reason={printingPayment.notes || 'دفعة من الحساب'} paymentMethod={printingPayment.method}
          reference={printingPayment.referenceNumber} referenceLabel="رقم المرجع"
          details={linkedInvoice ? [{ label: 'فاتورة الشراء المرتبطة', value: linkedInvoice.number }] : []}
          signatures={['المستلم', 'المحاسب', 'المعتمِد']} showStamp draft={false} />
      </div>
    );
  };

  // --- PRINTABLE PURCHASE INVOICE / DETAILS ---
  const renderPrintableInvoice = () => {
    if (!printingInvoice) return null;
    const supplier = suppliers.find(sup => sup.id === printingInvoice.supplierId);
    return (
      <div className="fixed inset-0 z-[200] overflow-auto bg-[#eef1f3] p-3 print:static print:bg-white print:p-0" style={voucherFontStyle}>
        <div className="no-print mx-auto mb-3 flex max-w-[900px] flex-wrap gap-2">
          <button onClick={() => setPrintingInvoice(null)} className={voucherBtnClass}><X size={15} /> إغلاق</button>
          <span className="flex-1" />
          <ShareButton elementId="printable-area" fileName={`فاتورة-شراء-${printingInvoice.number}`} documentTitle={`فاتورة شراء ${printingInvoice.number}`} recipientPhone={supplier?.phone} recipientName={supplier?.name} documentType="invoice" className={voucherBtnClass} />
          <button onClick={() => window.print()} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة / PDF</button>
        </div>
        {renderPurchaseSheet(printingInvoice)}
      </div>
    );
  };

  // --- TAB CONTENT ---

  const renderSuppliers = () => (
    <div className="space-y-4">
      <div className={voucherSectionClass + " flex flex-wrap items-center gap-2"}>
        <div className="relative flex-1 max-w-md">
          <Search className="absolute right-3 top-2.5 text-gray-400" size={18} />
          <input
            title="Search Suppliers"
            type="text" placeholder="بحث عن مورد..."
            value={supplierSearch} onChange={e => setSupplierSearch(e.target.value)}
            className={voucherInputClass + " pr-9"}
          />
        </div>
        <button
          onClick={() => { setCurrentSupplier({}); setShowSupplierModal(true); }}
          className={voucherBtnPrimaryClass}
        >
          <Plus size={18} /> إضافة مورد
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {suppliers.filter(s => s.name.includes(supplierSearch)).map(supplier => (
          <div key={supplier.id} className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm hover:shadow-md transition-shadow relative group">
            <div className="flex justify-between items-start mb-2">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center font-bold">
                  {supplier.name.charAt(0)}
                </div>
                <div>
                  <h3 className="font-bold text-gray-800">{supplier.name}</h3>
                  <p className="text-xs text-gray-500 font-bold">{supplier.contactPerson}</p>
                </div>
              </div>
              <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button title="Edit Supplier" onClick={() => { setCurrentSupplier(supplier); setShowSupplierModal(true); }} className="p-1 text-blue-600 hover:bg-blue-50 rounded"><Edit size={16} /></button>
                <button title="Delete Supplier" onClick={() => handleDeleteSupplier(supplier.id)} className="p-1 text-red-500 hover:bg-red-50 rounded"><Trash2 size={16} /></button>
              </div>
            </div>
            <div className="space-y-1 text-sm text-gray-600 mt-3 border-t pt-3 border-gray-50 font-bold">
              <p className="flex items-center gap-2"><span className="font-bold text-xs">هاتف:</span> {supplier.phone}</p>
              <p className="flex items-center gap-2"><span className="font-bold text-xs">ضريبي:</span> {supplier.vatNumber || '-'}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  const renderProducts = () => (
    <div className="space-y-4">
      <div className="flex justify-end mb-4">
        <button
          onClick={() => { setCurrentProduct({}); setShowProductModal(true); }}
          className={voucherBtnPrimaryClass}
        >
          <Plus size={18} /> إضافة منتج
        </button>
      </div>
      <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
        <table className="w-full text-sm text-right">
          <thead className="bg-gray-50 text-gray-500 font-medium">
            <tr>
              <th className="p-4">اسم المنتج</th>
              <th className="p-4">المورد</th>
              <th className="p-4">سعر الشراء</th>
              <th className="p-4">الوحدة</th>
              <th className="p-4 w-24 text-center">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {products.map(product => (
              <tr key={product.id} className="hover:bg-gray-50">
                <td className="p-4 font-bold text-gray-800">{product.name}</td>
                <td className="p-4 text-gray-600 font-bold">{getSupplierName(product.supplierId)}</td>
                <td className="p-4 text-gray-800 font-black">{product.purchasePrice.toLocaleString()}</td>
                <td className="p-4 text-gray-500 font-bold">{product.unit}</td>
                <td className="p-4 text-center">
                  <div className="flex justify-center gap-2">
                    <button
                      onClick={() => { setCurrentProduct(product); setShowProductModal(true); }}
                      className="text-blue-500 hover:text-blue-700 hover:bg-blue-50 p-1.5 rounded transition-colors"
                      title="تعديل المنتج"
                    >
                      <Edit size={16} />
                    </button>
                    <button
                      onClick={async () => { await deleteRecordLocallyAndCloud('jilco_supplier_products', product.id); }}
                      className="text-red-400 hover:text-red-600 hover:bg-red-50 p-1.5 rounded transition-colors"
                      title="حذف المنتج"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {products.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-gray-400">لا توجد منتجات مسجلة</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderInvoices = () => {
    const now = new Date();
    const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const active = invoices.filter(inv => inv.status !== 'draft');
    const monthInvoices = active.filter(inv => (inv.date || '').startsWith(monthPrefix));
    const due = active.filter(inv => inv.status !== 'paid');
    const filtered = invoices.filter(inv => {
      const q = invoiceSearch.trim().toLowerCase();
      const hay = `${inv.number} ${getSupplierName(inv.supplierId)} ${inv.items?.map(i => i.description).join(' ')}`.toLowerCase();
      return (!q || hay.includes(q))
        && (!supplierFilter || inv.supplierId === supplierFilter)
        && (!statusFilter || inv.status === statusFilter || (statusFilter === 'approved' && inv.status === 'pending'))
        && (!dateFrom || inv.date >= dateFrom) && (!dateTo || inv.date <= dateTo);
    });
    return (
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1" />
          <button onClick={() => { setCurrentSupplier({}); setShowSupplierModal(true); }} className={voucherBtnClass}><Plus size={15} /> مورد جديد</button>
          <button onClick={openNewInvoice} className={voucherBtnPrimaryClass}><Plus size={15} /> فاتورة شراء جديدة</button>
        </div>
        <VoucherStats items={[
          { label: 'مشتريات هذا الشهر شامل الضريبة', value: money(monthInvoices.reduce((sum, i) => sum + i.grandTotal, 0)), tone: 'teal' },
          { label: 'مستحق للموردين', value: money(due.reduce((sum, i) => sum + Math.max(0, i.grandTotal - paidOf(i)), 0)), tone: 'red' },
          { label: 'فواتير مستحقة / جزئيًا', value: String(due.length) },
          { label: 'ضريبة مشتريات الشهر 15%', value: money(monthInvoices.reduce((sum, i) => sum + (i.taxAmount || 0), 0)) },
        ]} />
        <div className={voucherSectionClass}>
          <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1.2fr_1fr_1fr_1fr_auto]">
            <div className="col-span-2 lg:col-span-1"><label className={voucherLabelClass}>بحث</label>
              <input title="بحث فواتير الشراء" type="text" placeholder="رقم الفاتورة، المورد، الصنف…" value={invoiceSearch} onChange={e => setInvoiceSearch(e.target.value)} className={voucherInputClass} /></div>
            <div><label className={voucherLabelClass}>المورد</label>
              <select title="تصفية بالمورد" value={supplierFilter} onChange={e => setSupplierFilter(e.target.value)} className={voucherInputClass}>
                <option value="">كل الموردين</option>{suppliers.map(sup => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>الحالة</label>
              <select title="تصفية بالحالة" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className={voucherInputClass}>
                <option value="">الكل</option><option value="draft">مسودة</option><option value="approved">معتمدة / مستحقة</option>
                <option value="partial">مدفوعة جزئيًا</option><option value="paid">مدفوعة</option>
              </select></div>
            <div><label className={voucherLabelClass}>من تاريخ</label><input title="من تاريخ" type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className={voucherInputClass} /></div>
            <div><label className={voucherLabelClass}>إلى تاريخ</label><input title="إلى تاريخ" type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className={voucherInputClass} /></div>
            <button onClick={() => { setInvoiceSearch(''); setSupplierFilter(''); setStatusFilter(''); setDateFrom(''); setDateTo(''); }} className={voucherBtnClass}>تصفية</button>
          </div>
        </div>
        <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
          <div className="overflow-x-auto"><table className="w-full min-w-[980px] border-collapse">
            <thead><tr>{['رقم الفاتورة', 'التاريخ', 'المورد', 'المشروع', 'الإجمالي شامل الضريبة', 'المدفوع', 'المتبقي', 'الحالة', 'سند الصرف', 'إجراءات'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
            <tbody>
              {filtered.map(inv => {
                const paid = paidOf(inv);
                const linked = payments.filter(pay => pay.invoiceId === inv.id);
                const meta = statusMeta(inv.status);
                return <tr key={inv.id} className="hover:bg-[#f4f8f8]">
                  <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{inv.number}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{inv.date}</td>
                  <td className={`${voucherTdClass} font-bold`}>{getSupplierName(inv.supplierId)}</td>
                  <td className={voucherTdClass}>{inv.projectName || 'عام (مخزون)'}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{money(inv.grandTotal)}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(paid)}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{money(Math.max(0, inv.grandTotal - paid))}</td>
                  <td className={voucherTdClass}><VoucherBadge tone={meta.tone}>{meta.label}</VoucherBadge></td>
                  <td className={voucherTdClass}>{linked.length ? linked.map(pay => <button key={pay.id} title="طباعة سند الصرف" onClick={() => setPrintingPayment(pay)} className="me-1"><VoucherBadge tone="in">PV-{pay.id.slice(-6)}</VoucherBadge></button>) : '—'}</td>
                  <td className={voucherTdClass}><div className="flex gap-1">
                    <button title="تفاصيل فاتورة الشراء" onClick={() => setDetailsInvoice(inv)} className={voucherIconBtnClass}><Eye size={15} /></button>
                    <button title="تعديل فاتورة الشراء" onClick={() => openInvoice(inv)} className={voucherIconBtnClass}><Edit size={15} /></button>
                    <button title="طباعة فاتورة الشراء" onClick={() => setPrintingInvoice(inv)} className={voucherIconBtnClass}><Printer size={15} /></button>
                    <button title="حذف فاتورة الشراء" onClick={async () => { if (window.confirm('حذف فاتورة الشراء؟')) await deleteRecordLocallyAndCloud('jilco_purchase_invoices', inv.id); }} className={`${voucherIconBtnClass} text-red-600`}><Trash2 size={15} /></button>
                  </div></td>
                </tr>;
              })}
              {filtered.length === 0 && <tr><td colSpan={10} className="p-8 text-center font-bold text-slate-400">لا توجد فواتير شراء مطابقة</td></tr>}
            </tbody>
          </table></div>
        </div>
      </div>
    );
  };

  const renderInvoiceEditor = () => {
    const items = currentInvoice.items || [];
    const subtotal = items.reduce((sum, i) => sum + i.total, 0);
    const tax = subtotal * 0.15;
    const grand = subtotal + tax;
    const paid = currentInvoice.id ? paidOf(currentInvoice as PurchaseInvoice) : 0;
    const supplier = suppliers.find(sup => sup.id === currentInvoice.supplierId);
    const preview: Partial<PurchaseInvoice> = { ...currentInvoice, totalAmount: subtotal, taxAmount: tax, grandTotal: grand, paidAmount: paid, projectName: projects.find(pr => pr.id === currentInvoice.projectId)?.name };
    const addItem = (fromProduct = false) => {
      const qty = parseFloat(newItem.quantity); const price = parseFloat(newItem.unitPrice);
      if (!newItem.description.trim() || !(qty > 0) || !(price >= 0)) return alert('أدخل الصنف والكمية والسعر');
      const product = products.find(pr => pr.name === newItem.description.trim());
      updateInvoice({ items: [...items, { id: Date.now().toString(), description: newItem.description.trim(), details: newItem.partNumber || product?.partNumber || '', quantity: qty, unit: newItem.unit || product?.unit || 'حبة', unitPrice: price, total: qty * price }] });
      setNewItem({ description: '', partNumber: '', quantity: '', unit: 'حبة', unitPrice: '' });
      void fromProduct;
    };
    return (
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setShowInvoiceEditor(false)} className={voucherBtnClass}>→ رجوع للمشتريات</button>
          <VoucherBadge tone={invoiceDirty ? 'neutral' : 'ok'}>{invoiceDirty ? 'مسودة غير محفوظة' : 'محفوظة'}</VoucherBadge>
          <span className="flex-1" />
          <button disabled={invoiceDirty || invoiceSaving} title={invoiceDirty ? 'احفظ فاتورة الشراء أولًا' : 'طباعة'} onClick={() => setPrintingInvoice(preview as PurchaseInvoice)} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
          <ShareButton disabled={invoiceDirty || invoiceSaving} disabledTitle="احفظ فاتورة الشراء أولًا" elementId="printable-area" fileName={`فاتورة-شراء-${currentInvoice.number || 'جديدة'}`} documentTitle={`فاتورة شراء ${currentInvoice.number || ''}`} recipientPhone={supplier?.phone} recipientName={supplier?.name} documentType="invoice" className={voucherBtnClass} />
          <button disabled={invoiceSaving} onClick={handleSaveInvoice} className={voucherBtnPrimaryClass}><Save size={15} /> {invoiceSaving ? 'جارٍ الحفظ…' : 'حفظ فاتورة الشراء'}</button>
        </div>
        {invoiceDirty && <p role="status" className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900">احفظ فاتورة الشراء أولًا لتفعيل الطباعة والمشاركة وتسجيل الدفعة.</p>}
        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>بيانات المورد والفاتورة</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <div><label className={voucherLabelClass}>المورد *</label>
              <select title="مورد فاتورة الشراء" className={voucherInputClass} value={currentInvoice.supplierId || ''} onChange={e => updateInvoice({ supplierId: e.target.value })}>
                <option value="">-- اختر المورد --</option>{suppliers.map(sup => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>رقم فاتورة المورد *</label>
              <input title="رقم فاتورة المورد" type="text" className={voucherInputClass} value={currentInvoice.number || ''} onChange={e => updateInvoice({ number: e.target.value })} /></div>
            <div><label className={voucherLabelClass}>تاريخ الفاتورة *</label>
              <input title="تاريخ فاتورة الشراء" type="date" className={voucherInputClass} value={currentInvoice.date || ''} onChange={e => updateInvoice({ date: e.target.value })} /></div>
            <div><label className={voucherLabelClass}>الرقم الضريبي للمورد</label>
              <input title="الرقم الضريبي للمورد" type="text" disabled className={voucherInputClass} value={supplier?.vatNumber || ''} /></div>
            <div><label className={voucherLabelClass}>المشروع</label>
              <select title="مشروع فاتورة الشراء" className={voucherInputClass} value={currentInvoice.projectId || ''} onChange={e => updateInvoice({ projectId: e.target.value })}>
                <option value="">عام (مخزون)</option>{projects.map(pr => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>طريقة الدفع</label>
              <select title="طريقة دفع فاتورة الشراء" className={voucherInputClass} value={currentInvoice.paymentType || 'credit'} onChange={e => updateInvoice({ paymentType: e.target.value as PurchaseInvoice['paymentType'] })}>
                <option value="credit">آجل</option><option value="transfer">تحويل بنكي</option><option value="cash">نقدًا</option>
              </select></div>
          </div>
        </section>
        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>بنود الشراء</h2>
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] border-collapse">
            <thead><tr>{['الصنف / الوصف', 'رقم القطعة', 'الكمية', 'الوحدة', 'سعر الوحدة قبل الضريبة', 'الإجمالي قبل الضريبة', ''].map((h, i) => <th key={i} className={voucherThClass}>{h}</th>)}</tr></thead>
            <tbody>
              {items.map((item, idx) => <tr key={item.id || idx}>
                <td className="p-1"><input title="وصف الصنف" className={voucherInputClass} value={item.description} onChange={e => updateInvoice({ items: items.map((it, i) => i === idx ? { ...it, description: e.target.value } : it) })} /></td>
                <td className="p-1"><input title="رقم القطعة" className={voucherInputClass} value={(item as any).partNumber || item.details || ''} onChange={e => updateInvoice({ items: items.map((it, i) => i === idx ? { ...it, details: e.target.value } : it) })} /></td>
                <td className="p-1"><input title="كمية الصنف" type="number" min="0" className={voucherInputClass} value={item.quantity} onChange={e => { const q = parseFloat(e.target.value) || 0; updateInvoice({ items: items.map((it, i) => i === idx ? { ...it, quantity: q, total: q * it.unitPrice } : it) }); }} /></td>
                <td className="p-1"><input title="وحدة الصنف" className={voucherInputClass} value={item.unit || 'حبة'} onChange={e => updateInvoice({ items: items.map((it, i) => i === idx ? { ...it, unit: e.target.value } : it) })} /></td>
                <td className="p-1"><input title="سعر وحدة الصنف" type="number" min="0" step="0.01" className={voucherInputClass} value={item.unitPrice} onChange={e => { const price = parseFloat(e.target.value) || 0; updateInvoice({ items: items.map((it, i) => i === idx ? { ...it, unitPrice: price, total: it.quantity * price } : it) }); }} /></td>
                <td dir="ltr" className="p-1 text-right font-black tabular-nums">{money(item.total)}</td>
                <td className="p-1"><button title="حذف البند" onClick={() => updateInvoice({ items: items.filter((_, i) => i !== idx) })} className={`${voucherIconBtnClass} text-red-600`}><X size={15} /></button></td>
              </tr>)}
              <tr>
                <td className="p-1"><input title="صنف جديد" list="purchaseProdList" className={voucherInputClass} placeholder="اسم الصنف" value={newItem.description} onChange={e => { const product = products.find(pr => pr.name === e.target.value); setNewItem({ ...newItem, description: e.target.value, partNumber: product?.partNumber || newItem.partNumber, unit: product?.unit || newItem.unit, unitPrice: product ? String(product.purchasePrice) : newItem.unitPrice }); }} />
                  <datalist id="purchaseProdList">{products.filter(pr => !currentInvoice.supplierId || !pr.supplierId || pr.supplierId === currentInvoice.supplierId).map(pr => <option key={pr.id} value={pr.name} />)}</datalist></td>
                <td className="p-1"><input title="رقم قطعة الصنف الجديد" className={voucherInputClass} value={newItem.partNumber} onChange={e => setNewItem({ ...newItem, partNumber: e.target.value })} /></td>
                <td className="p-1"><input title="كمية الصنف الجديد" type="number" min="0" className={voucherInputClass} value={newItem.quantity} onChange={e => setNewItem({ ...newItem, quantity: e.target.value })} /></td>
                <td className="p-1"><input title="وحدة الصنف الجديد" className={voucherInputClass} value={newItem.unit} onChange={e => setNewItem({ ...newItem, unit: e.target.value })} /></td>
                <td className="p-1"><input title="سعر الصنف الجديد" type="number" min="0" step="0.01" className={voucherInputClass} value={newItem.unitPrice} onChange={e => setNewItem({ ...newItem, unitPrice: e.target.value })} /></td>
                <td dir="ltr" className="p-1 text-right font-black tabular-nums">{money((parseFloat(newItem.quantity) || 0) * (parseFloat(newItem.unitPrice) || 0))}</td>
                <td className="p-1"><button title="إضافة البند" onClick={() => addItem()} className={voucherIconBtnClass}><Plus size={15} /></button></td>
              </tr>
            </tbody>
          </table></div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button onClick={() => addItem(true)} className={voucherBtnClass}><Plus size={15} /> إضافة بند من منتجات المورد</button>
            <button onClick={() => addItem()} className={voucherBtnClass}><Plus size={15} /> بند يدوي</button>
          </div>
          <p className="mt-2.5 rounded border border-[#99d5cf] bg-[#eef6f6] px-2.5 py-1.5 text-xs font-bold text-[#065f5b]">المسودة لا تدخل المخزون أو المستحقات. عند اعتماد الفاتورة، تُضاف كميات الأصناف المطابقة لمنتجات المورد إلى المخزون مرة واحدة فقط.</p>
        </section>
        <div className="grid gap-3 lg:grid-cols-2">
          <section className={voucherSectionClass}>
            <h2 className={voucherSectionTitleClass}>الحالة والمرفقات</h2>
            <label className={voucherLabelClass}>حالة الفاتورة</label>
            <select title="حالة فاتورة الشراء" className={voucherInputClass} value={currentInvoice.status || 'draft'} onChange={e => updateInvoice({ status: e.target.value as PurchaseInvoice['status'] })}>
              <option value="draft">مسودة</option><option value="approved">معتمدة / مستحقة</option>
              <option value="partial">مدفوعة جزئيًا</option><option value="paid">مدفوعة</option>
            </select>
            <label className={`${voucherLabelClass} mt-2.5`}>المرفقات</label>
            <div className="flex flex-wrap gap-2">
              {(currentInvoice.attachments || []).map(att => <span key={att.id} className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-extrabold"><Paperclip size={14} /> {att.name}
                <button title="حذف المرفق" onClick={() => removeAttachment(att.id)} className="text-red-600"><X size={14} /></button></span>)}
              <label className={`${voucherBtnClass} cursor-pointer`}><Paperclip size={15} /> إرفاق ملف
                <input title="إرفاق ملف فاتورة الشراء" type="file" className="hidden" onChange={handleFileUpload} /></label>
            </div>
            <label className={`${voucherLabelClass} mt-2.5`}>ملاحظات</label>
            <textarea title="ملاحظات فاتورة الشراء" rows={2} className={voucherInputClass} value={currentInvoice.notes || ''} onChange={e => updateInvoice({ notes: e.target.value })} />
          </section>
          <section className={voucherSectionClass}>
            <h2 className={voucherSectionTitleClass}>الإجماليات</h2>
            <div className="ms-auto w-full max-w-[340px] overflow-hidden rounded-md border border-slate-300">
              <div className="flex justify-between border-b border-slate-200 px-3 py-2 font-extrabold"><span>المجموع قبل الضريبة</span><b dir="ltr" className="tabular-nums">{money(subtotal)}</b></div>
              <div className="flex justify-between border-b border-slate-200 px-3 py-2 font-extrabold"><span>ضريبة القيمة المضافة 15%</span><b dir="ltr" className="tabular-nums">{money(tax)}</b></div>
              <div className="flex justify-between bg-[#1b2b5b] px-3 py-2 text-base font-black text-white"><span>الإجمالي شامل الضريبة</span><b dir="ltr" className="tabular-nums">{money(grand)}</b></div>
              <div className="flex justify-between border-b border-slate-200 px-3 py-2 font-extrabold"><span>المدفوع</span><b dir="ltr" className="tabular-nums">{money(paid)}</b></div>
              <div className="flex justify-between bg-red-50 px-3 py-2 font-extrabold text-red-800"><span>المتبقي للمورد</span><b dir="ltr" className="tabular-nums">{money(Math.max(0, grand - paid))}</b></div>
            </div>
          </section>
        </div>
        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>معاينة الطباعة</h2>
          {renderPurchaseSheet(preview, invoiceDirty)}
        </section>
      </div>
    );
  };

  const renderInvoiceDetails = () => {
    if (!detailsInvoice) return null;
    const inv = invoices.find(i => i.id === detailsInvoice.id) || detailsInvoice;
    const paid = paidOf(inv);
    const remain = Math.max(0, inv.grandTotal - paid);
    const pct = inv.grandTotal > 0 ? Math.min(100, Math.round(paid / inv.grandTotal * 100)) : 0;
    const supplier = suppliers.find(sup => sup.id === inv.supplierId);
    return (
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setDetailsInvoice(null)} className={voucherBtnClass}>→ رجوع للمشتريات</button>
          <VoucherBadge tone={statusMeta(inv.status).tone}>{statusMeta(inv.status).label}</VoucherBadge>
          <span className="flex-1" />
          <button disabled={inv.status === 'draft' || inv.status === 'paid'} title={inv.status === 'draft' ? 'اعتمد الفاتورة أولًا' : 'تسجيل دفعة'} onClick={() => { setCurrentPayment({ supplierId: inv.supplierId, invoiceId: inv.id, amount: remain, method: 'transfer', date: new Date().toISOString().split('T')[0] }); setShowPaymentModal(true); }} className={voucherBtnNavyClass}><Plus size={15} /> تسجيل دفعة / سند صرف</button>
          <ShareButton elementId="printable-area" fileName={`فاتورة-شراء-${inv.number}`} documentTitle={`فاتورة شراء ${inv.number}`} recipientPhone={supplier?.phone} recipientName={supplier?.name} documentType="invoice" className={voucherBtnClass} />
          <button onClick={() => setPrintingInvoice(inv)} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة / PDF</button>
        </div>
        <VoucherStats items={[
          { label: 'إجمالي الفاتورة شامل الضريبة', value: money(inv.grandTotal) },
          { label: 'المدفوع بسندات صرف', value: money(paid), tone: 'teal' },
          { label: 'المتبقي للمورد', value: money(remain), tone: 'red' },
          { label: 'نسبة السداد', value: `${pct}%` },
        ]} />
        <div className="h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-[#087474]" style={{ width: `${pct}%` }} /></div>
        {renderPurchaseSheet(inv)}
      </div>
    );
  };

  const renderPayments = () => (
    <div className="space-y-4">
      <div className="flex justify-end mb-4">
        <button
          onClick={() => { setCurrentPayment({ method: 'transfer', date: new Date().toISOString().split('T')[0] }); setShowPaymentModal(true); }}
          className={voucherBtnNavyClass}
        >
          <Plus size={18} /> تسجيل دفعة جديدة
        </button>
      </div>
      <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
        <table className="w-full text-sm text-right">
          <thead className="bg-gray-50 text-gray-500 font-medium">
            <tr>
              <th className="p-4">رقم السند</th>
              <th className="p-4">المورد</th>
              <th className="p-4">التاريخ</th>
              <th className="p-4">المبلغ</th>
              <th className="p-4">طريقة الدفع</th>
              <th className="p-4 text-center">طباعة</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {payments.map(pay => (
              <tr key={pay.id} className="hover:bg-gray-50">
                <td className="p-4 font-mono font-bold text-gray-800">PV-{pay.id.slice(-6)}</td>
                <td className="p-4 font-bold text-gray-600">{getSupplierName(pay.supplierId)}</td>
                <td className="p-4 font-mono text-xs font-bold">{pay.date}</td>
                <td className="p-4 font-black text-red-600">{pay.amount.toLocaleString()}</td>
                <td className="p-4 text-xs font-bold">
                  {pay.method === 'cash' ? 'نقد' : pay.method === 'check' ? 'شيك' : 'تحويل'}
                </td>
                <td className="p-4 text-center">
                  <button title="Print Payment" onClick={() => setPrintingPayment(pay)} className="text-jilco-600 hover:bg-jilco-50 p-2 rounded-full transition-colors">
                    <Printer size={16} />
                  </button>
                </td>
              </tr>
            ))}
            {payments.length === 0 && <tr><td colSpan={6} className="p-8 text-center text-gray-400 font-bold">لا توجد دفعات مسجلة</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderPurchaseReport = () => {
    const periodInvoices = invoices.filter(i => i.status !== 'draft' && i.date >= reportStartDate && i.date <= reportEndDate);
    const periodPayments = payments.filter(p => p.date >= reportStartDate && p.date <= reportEndDate);
    const totalPurchases = periodInvoices.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0);
    const totalPaid = periodPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
    const supplierRows = suppliers.map(supplier => {
      const supplierInvoices = periodInvoices.filter(i => i.supplierId === supplier.id);
      const supplierPayments = periodPayments.filter(p => p.supplierId === supplier.id);
      const invoiced = supplierInvoices.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0);
      const paid = supplierPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      return { supplier, invoices: supplierInvoices.length, invoiced, paid, balance: invoiced - paid };
    }).filter(row => row.invoices > 0 || row.paid > 0).sort((a, b) => b.invoiced - a.invoiced);

    return (
      <div className="space-y-5 text-right">
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex flex-wrap items-end gap-4 print:hidden">
          <div><label className={voucherLabelClass}>من تاريخ</label><input type="date" title="بداية التقرير" value={reportStartDate} onChange={e => setReportStartDate(e.target.value)} className="p-2 border rounded-lg font-bold" /></div>
          <div><label className={voucherLabelClass}>إلى تاريخ</label><input type="date" title="نهاية التقرير" value={reportEndDate} onChange={e => setReportEndDate(e.target.value)} className="p-2 border rounded-lg font-bold" /></div>
          <button onClick={() => window.print()} className="bg-jilco-900 text-white px-5 py-2 rounded-lg font-bold flex items-center gap-2"><Printer size={18} /> طباعة التقرير</button>
        </div>
        <div className="print-document bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden print:border-0 print:shadow-none">
          <div className="px-8 py-5 border-b-2 border-jilco-900 flex justify-between items-center">
            <div><h1 className="text-xl font-black text-jilco-900">{config.headerTitle}</h1><p className="text-xs text-gray-500 font-bold">{config.headerSubtitle || 'Jilco Elevators Co.'}</p></div>
            <div className="text-center"><h2 className="text-2xl font-black text-jilco-900 border-2 border-jilco-900 px-5 py-1 rounded-lg">تقرير المشتريات</h2><p className="text-[10px] text-gray-400 mt-1">PURCHASES MANAGEMENT REPORT</p></div>
            <div className="text-left text-xs font-bold text-gray-500">{reportStartDate}<br />{reportEndDate}</div>
          </div>
          <div className="grid grid-cols-3 gap-4 p-6 bg-gray-50 border-b">
            <div className="bg-white border rounded-xl p-4 text-center"><p className="text-xs text-gray-500 font-bold">إجمالي المشتريات</p><p className="text-2xl font-black text-jilco-900">{totalPurchases.toLocaleString()}</p></div>
            <div className="bg-white border rounded-xl p-4 text-center"><p className="text-xs text-gray-500 font-bold">المدفوع خلال الفترة</p><p className="text-2xl font-black text-green-700">{totalPaid.toLocaleString()}</p></div>
            <div className="bg-white border rounded-xl p-4 text-center"><p className="text-xs text-gray-500 font-bold">صافي حركة الفترة</p><p className={`text-2xl font-black ${totalPurchases - totalPaid > 0 ? 'text-red-600' : 'text-green-700'}`}>{Math.abs(totalPurchases - totalPaid).toLocaleString()}</p></div>
          </div>
          <div className="p-6">
            <table className="w-full text-xs text-right border-collapse">
              <thead><tr className="bg-jilco-900 text-white"><th className="p-3 border">#</th><th className="p-3 border">المورد</th><th className="p-3 border text-center">عدد الفواتير</th><th className="p-3 border text-center">المشتريات</th><th className="p-3 border text-center">المدفوع</th><th className="p-3 border text-center">الرصيد</th></tr></thead>
              <tbody>{supplierRows.map((row, idx) => <tr key={row.supplier.id} className="border-b"><td className="p-3 border text-center">{idx + 1}</td><td className="p-3 border font-bold">{row.supplier.name}</td><td className="p-3 border text-center">{row.invoices}</td><td className="p-3 border text-center font-mono font-bold">{row.invoiced.toLocaleString()}</td><td className="p-3 border text-center font-mono text-green-700 font-bold">{row.paid.toLocaleString()}</td><td className={`p-3 border text-center font-mono font-black ${row.balance > 0 ? 'text-red-600' : 'text-green-700'}`}>{Math.abs(row.balance).toLocaleString()}</td></tr>)}</tbody>
              <tfoot><tr className="bg-gray-100 font-black"><td colSpan={3} className="p-3 border">الإجمالي</td><td className="p-3 border text-center">{totalPurchases.toLocaleString()}</td><td className="p-3 border text-center">{totalPaid.toLocaleString()}</td><td className="p-3 border text-center">{Math.abs(totalPurchases - totalPaid).toLocaleString()}</td></tr></tfoot>
            </table>
          </div>
          <div className="px-8 py-6 border-t flex justify-between text-center text-xs font-bold"><div>إعداد المحاسب<br /><span className="inline-block w-32 border-b mt-8" /></div><div>اعتماد المدير المالي<br /><span className="inline-block w-32 border-b mt-8" /></div><div>اعتماد المدير العام<br /><span className="inline-block w-32 border-b mt-8" /></div></div>
        </div>
      </div>
    );
  };

  const renderStatement = () => {
    const supplier = suppliers.find(s => s.id === statementSupplierId);
    const supplierInvoices = invoices.filter(i => i.supplierId === statementSupplierId && i.status !== 'draft');
    const supplierPayments = payments.filter(p => p.supplierId === statementSupplierId);
    const totalInvoices = supplierInvoices.reduce((s, i) => s + i.grandTotal, 0);
    const totalPaid = supplierPayments.reduce((s, p) => s + p.amount, 0);
    const balance = totalInvoices - totalPaid;

    // Merge all transactions sorted by date
    const allTransactions = [
      ...supplierInvoices.map(inv => ({
        date: inv.date, ref: inv.number, desc: `فاتورة شراء${inv.projectName ? ' - ' + inv.projectName : ''}`,
        debit: inv.grandTotal, credit: 0, type: 'invoice' as const
      })),
      ...supplierPayments.map(pay => ({
        date: pay.date, ref: `PV-${pay.id.slice(-6)}`, desc: `دفعة ${pay.method === 'cash' ? 'نقدية' : pay.method === 'check' ? 'شيك' : 'تحويل بنكي'}${pay.notes ? ' - ' + pay.notes : ''}`,
        debit: 0, credit: pay.amount, type: 'payment' as const
      }))
    ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    // Running balance
    let running = 0;
    const txWithBalance = allTransactions.map(tx => {
      running += tx.debit - tx.credit;
      return { ...tx, balance: running };
    });

    return (
      <div className="space-y-4 print:space-y-0 print:p-0 print:m-0 print:bg-white text-right">
        {/* Controls Bar */}
        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex items-center gap-4 print:hidden">
          <label className="font-bold text-gray-700 shrink-0">اختر المورد:</label>
          <select
            title="اختر المورد لعرض كشف حسابه"
            value={statementSupplierId}
            onChange={e => setStatementSupplierId(e.target.value)}
            className="flex-1 max-w-md p-2 border border-gray-400 rounded-lg font-bold bg-white text-black"
          >
            <option value="">-- اختر مورداً --</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>

          {statementSupplierId && supplier && (
            <button
              onClick={() => window.print()}
              className="bg-jilco-900 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-800 shadow-sm"
            >
              <Printer size={18} /> طباعة الكشف
            </button>
          )}
        </div>

        {statementSupplierId && supplier && (
          <>
            {/* Summary Cards — screen only */}
            <div className="grid grid-cols-3 gap-4 print:hidden">
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm text-center">
                <p className="text-xs font-bold text-gray-500 mb-1">إجمالي المشتريات</p>
                <p className="text-2xl font-black text-jilco-900">{totalInvoices.toLocaleString()}</p>
                <p className="text-xs text-gray-400">ريال</p>
              </div>
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm text-center">
                <p className="text-xs font-bold text-gray-500 mb-1">إجمالي المدفوعات</p>
                <p className="text-2xl font-black text-green-600">{totalPaid.toLocaleString()}</p>
                <p className="text-xs text-gray-400">ريال</p>
              </div>
              <div className={`p-4 rounded-xl border shadow-sm text-center ${balance > 0 ? 'bg-red-50 border-red-200' : 'bg-green-50 border-green-200'}`}>
                <p className="text-xs font-bold text-gray-500 mb-1">الرصيد المستحق</p>
                <p className={`text-2xl font-black ${balance > 0 ? 'text-red-600' : 'text-green-600'}`}>{Math.abs(balance).toLocaleString()}</p>
                <p className="text-xs text-gray-400">{balance > 0 ? 'مستحق للمورد' : 'دفع زائد'}</p>
              </div>
            </div>

            {/* ===== PRINTABLE A4 STATEMENT ===== */}
            <div id="supplier-statement-print" className="print-document bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden print:shadow-none print:border-0 print:rounded-none">

              {/* Header */}
              <div className="px-8 py-5 border-b-2 border-jilco-900 flex justify-between items-center">
                <div className="text-right">
                  <h1 className="text-xl font-black text-jilco-900">{config.headerTitle}</h1>
                  <p className="text-xs font-bold text-gray-500">{config.headerSubtitle || 'Jilco Elevators Co.'}</p>
                </div>
                <div className="text-center">
                  <h2 className="text-2xl font-black text-jilco-900 border-2 border-jilco-900 px-4 py-1 inline-block rounded-lg">كشف حساب مورد</h2>
                </div>
                <div className="text-left">
                  <p className="text-xs font-bold text-gray-500">تاريخ الطباعة</p>
                  <p className="font-mono text-sm">{new Date().toLocaleDateString('en-GB')}</p>
                </div>
              </div>

              {/* Supplier Info */}
              <div className="px-8 py-4 bg-gray-50 border-b border-gray-200 flex justify-between items-center">
                <div>
                  <p className="text-xs text-gray-500 font-bold mb-1">المورد</p>
                  <h3 className="text-lg font-black text-jilco-900">{supplier.name}</h3>
                  {supplier.phone && <p className="text-xs text-gray-600 font-bold">هاتف: {supplier.phone}</p>}
                  {supplier.vatNumber && <p className="text-xs text-gray-600 font-bold">رقم ضريبي: {supplier.vatNumber}</p>}
                </div>
                <div className="text-left grid grid-cols-3 gap-6">
                  <div className="text-center">
                    <p className="text-xs text-gray-500 font-bold mb-1">إجمالي المشتريات</p>
                    <p className="text-lg font-black text-jilco-900 font-mono">{totalInvoices.toLocaleString()}</p>
                  </div>
                  <div className="text-center">
                    <p className="text-xs text-gray-500 font-bold mb-1">إجمالي المدفوعات</p>
                    <p className="text-lg font-black text-green-600 font-mono">{totalPaid.toLocaleString()}</p>
                  </div>
                  <div className="text-center">
                    <p className="text-xs text-gray-500 font-bold mb-1">الرصيد المستحق</p>
                    <p className={`text-lg font-black font-mono ${balance > 0 ? 'text-red-600' : 'text-green-600'}`}>{Math.abs(balance).toLocaleString()}</p>
                  </div>
                </div>
              </div>

              {/* Transactions Table */}
              <div className="px-8 py-4">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="bg-jilco-900 text-white">
                      <th className="p-2 border border-jilco-900 w-8 text-center">#</th>
                      <th className="p-2 border border-jilco-900 w-24">التاريخ</th>
                      <th className="p-2 border border-jilco-900 w-28">المرجع</th>
                      <th className="p-2 border border-jilco-900">البيان</th>
                      <th className="p-2 border border-jilco-900 w-24 text-center">مدين (عليه)</th>
                      <th className="p-2 border border-jilco-900 w-24 text-center">دائن (له)</th>
                      <th className="p-2 border border-jilco-900 w-24 text-center">الرصيد</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txWithBalance.length === 0 && (
                      <tr><td colSpan={7} className="p-6 text-center text-gray-400">لا توجد حركات مسجلة</td></tr>
                    )}
                    {txWithBalance.map((tx, idx) => (
                      <tr key={idx} className={`border-b border-gray-200 ${tx.type === 'invoice' ? 'bg-red-50/30' : 'bg-green-50/30'}`}>
                        <td className="p-2 border border-gray-200 text-center">{idx + 1}</td>
                        <td className="p-2 border border-gray-200 font-mono">{tx.date}</td>
                        <td className="p-2 border border-gray-200 font-mono font-bold">{tx.ref}</td>
                        <td className="p-2 border border-gray-200">{tx.desc}</td>
                        <td className="p-2 border border-gray-200 text-center font-mono font-bold text-red-700">
                          {tx.debit > 0 ? tx.debit.toLocaleString() : '-'}
                        </td>
                        <td className="p-2 border border-gray-200 text-center font-mono font-bold text-green-700">
                          {tx.credit > 0 ? tx.credit.toLocaleString() : '-'}
                        </td>
                        <td className={`p-2 border border-gray-200 text-center font-mono font-bold ${tx.balance > 0 ? 'text-red-600' : 'text-green-600'}`}>
                          {Math.abs(tx.balance).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-jilco-900 text-white font-black">
                      <td colSpan={4} className="p-2 border border-jilco-900">الإجمالي</td>
                      <td className="p-2 border border-jilco-900 text-center font-mono">{totalInvoices.toLocaleString()}</td>
                      <td className="p-2 border border-jilco-900 text-center font-mono">{totalPaid.toLocaleString()}</td>
                      <td className={`p-2 border border-jilco-900 text-center font-mono ${balance > 0 ? 'text-red-300' : 'text-green-300'}`}>
                        {Math.abs(balance).toLocaleString()} {balance > 0 ? '(مستحق)' : '(زائد)'}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Signatures */}
              <div className="px-8 py-6 flex justify-between items-end border-t border-gray-200">
                <div className="text-center">
                  <p className="text-xs font-bold text-gray-400 mb-6 uppercase tracking-wider">المحاسب</p>
                  <div className="w-32 border-b-2 border-gray-300"></div>
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-gray-400 mb-6 uppercase tracking-wider">المدير المالي</p>
                  <div className="w-32 border-b-2 border-gray-300"></div>
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-gray-400 mb-6 uppercase tracking-wider">المدير العام</p>
                  <div className="w-32 border-b-2 border-gray-300"></div>
                </div>
              </div>

              {/* Print Button (bottom, screen only) */}
              <div className="px-8 py-4 bg-gray-50 border-t border-gray-200 flex justify-end print:hidden">
                <button
                  onClick={() => window.print()}
                  className="bg-jilco-900 text-white px-6 py-2.5 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-800"
                >
                  <Printer size={18} /> طباعة كشف الحساب
                </button>
              </div>
            </div>
          </>
        )}

        {!statementSupplierId && (
          <div className="text-center text-gray-400 p-12 bg-white rounded-xl border border-gray-200">
            اختر مورداً من القائمة أعلاه لعرض كشف حسابه
          </div>
        )}
      </div>
    );
  };


  const purchaseTabs: Array<{ id: PurchaseTab; label: string }> = [
    { id: 'invoices', label: 'فواتير الشراء' }, { id: 'payments', label: 'المدفوعات' },
    { id: 'suppliers', label: 'الموردون' }, { id: 'products', label: 'المنتجات' },
    { id: 'statement', label: 'كشف مورد' }, { id: 'reports', label: 'التقارير' },
  ];
  return (
    <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-[#eef1f3] text-[13px] text-[#14202e] print:overflow-visible print:bg-white">
      <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
        <h1 className="m-0 text-[15px] font-black text-[#1b2b5b]">{showInvoiceEditor ? (currentInvoice.id ? 'تعديل فاتورة شراء' : 'فاتورة شراء جديدة') : detailsInvoice ? 'تفاصيل فاتورة شراء' : 'المشتريات'}</h1>
        <div className="hidden max-w-[420px] flex-1 sm:block">
          <input title="بحث المشتريات" type="text" placeholder="بحث برقم الفاتورة أو المورد أو الصنف…" value={invoiceSearch} onChange={e => setInvoiceSearch(e.target.value)} className={voucherInputClass} />
        </div>
        <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
          <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-[#087474] font-black text-white">م</span>
          <span className="hidden sm:inline">Mohammed</span>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
        {!reportOnly && !showInvoiceEditor && !detailsInvoice && (
          <div className="no-print flex flex-wrap gap-1.5">
            {purchaseTabs.map(tab => (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)} className={`min-h-10 rounded border px-3.5 py-1.5 font-extrabold transition sm:min-h-8 ${activeTab === tab.id ? 'border-[#1b2b5b] bg-[#1b2b5b] text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>{tab.label}</button>
            ))}
          </div>
        )}

        {/* Content */}
        {showInvoiceEditor ? renderInvoiceEditor() : detailsInvoice ? renderInvoiceDetails() : <>
          {activeTab === 'suppliers' && renderSuppliers()}
          {activeTab === 'products' && renderProducts()}
          {activeTab === 'invoices' && renderInvoices()}
          {activeTab === 'payments' && renderPayments()}
          {activeTab === 'statement' && renderStatement()}
          {activeTab === 'reports' && renderPurchaseReport()}
        </>}
      </div>
      {!reportOnly && <nav aria-label="تنقل المشتريات" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-[#1b2b5b] sm:hidden">
        {purchaseTabs.slice(0, 4).map(tab => (
          <button key={tab.id} onClick={() => { setShowInvoiceEditor(false); setDetailsInvoice(null); setActiveTab(tab.id); }} className={`flex-1 px-1 py-3 text-xs font-extrabold ${activeTab === tab.id && !showInvoiceEditor && !detailsInvoice ? 'bg-[#087474]/40 text-white' : 'text-[#d7e0f2]'}`}>{tab.label}</button>
        ))}
        <button onClick={() => { setShowInvoiceEditor(false); setDetailsInvoice(null); setActiveTab('reports'); }} className="flex-1 px-1 py-3 text-xs font-extrabold text-[#d7e0f2]">المزيد</button>
      </nav>}

      {/* Modals */}
      {/* Supplier Modal */}
      {showSupplierModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md border border-slate-300 bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-base font-black text-[#1b2b5b]">بيانات المورد</h3>
            <div className="space-y-3">
              <input title="Supplier Name" type="text" className={voucherInputClass} placeholder="اسم المورد / الشركة" value={currentSupplier.name || ''} onChange={e => setCurrentSupplier({ ...currentSupplier, name: e.target.value })} />
              <input title="Contact Person" type="text" className={voucherInputClass} placeholder="الشخص المسؤول" value={currentSupplier.contactPerson || ''} onChange={e => setCurrentSupplier({ ...currentSupplier, contactPerson: e.target.value })} />
              <input title="Phone Number" type="text" className={voucherInputClass} placeholder="رقم الهاتف" value={currentSupplier.phone || ''} onChange={e => setCurrentSupplier({ ...currentSupplier, phone: e.target.value })} />
              <input title="VAT Number" type="text" className={voucherInputClass} placeholder="الرقم الضريبي" value={currentSupplier.vatNumber || ''} onChange={e => setCurrentSupplier({ ...currentSupplier, vatNumber: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2 mt-6">
              <button onClick={() => setShowSupplierModal(false)} className={voucherBtnClass}>إلغاء</button>
              <button onClick={handleSaveSupplier} className={voucherBtnPrimaryClass}>حفظ</button>
            </div>
          </div>
        </div>
      )}

      {/* Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md border border-slate-300 bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-base font-black text-[#1b2b5b]">بيانات المنتج</h3>
            <div className="space-y-3">
              <select title="Supplier ID" className={voucherInputClass} value={currentProduct.supplierId || ''} onChange={e => setCurrentProduct({ ...currentProduct, supplierId: e.target.value })}>
                <option value="">-- اختر المورد --</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input title="Product Name" type="text" className={voucherInputClass} placeholder="اسم المنتج / الصنف" value={currentProduct.name || ''} onChange={e => setCurrentProduct({ ...currentProduct, name: e.target.value })} />
              <input title="Purchase Price" type="number" className={voucherInputClass} placeholder="سعر الشراء" value={currentProduct.purchasePrice || ''} onChange={e => setCurrentProduct({ ...currentProduct, purchasePrice: parseFloat(e.target.value) })} />
              <input title="Unit" type="text" className={voucherInputClass} placeholder="الوحدة (قطعة, متر...)" value={currentProduct.unit || ''} onChange={e => setCurrentProduct({ ...currentProduct, unit: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2 mt-6">
              <button onClick={() => setShowProductModal(false)} className={voucherBtnClass}>إلغاء</button>
              <button onClick={handleSaveProduct} className={voucherBtnPrimaryClass}>حفظ</button>
            </div>
          </div>
        </div>
      )}

      {/* Payment Modal */}
      {showPaymentModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md border border-slate-300 bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-base font-black text-[#1b2b5b]">تسجيل دفعة لمورد</h3>
            <div className="space-y-3">
              <div>
                <label className={voucherLabelClass}>المورد</label>
                <select title="اختر المورد" className={voucherInputClass} value={currentPayment.supplierId || ''} onChange={e => setCurrentPayment({ ...currentPayment, supplierId: e.target.value, invoiceId: '' })}>
                  <option value="">-- اختر المورد --</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>

              {/* ربط الدفعة بفاتورة محددة */}
              {currentPayment.supplierId && (
                <div>
                  <label className={voucherLabelClass}>
                    ربط بفاتورة <span className="text-gray-400 font-normal">(اختياري)</span>
                  </label>
                  <select
                    title="اختر الفاتورة المرتبطة بهذه الدفعة"
                    className={voucherInputClass}
                    value={(currentPayment as any).invoiceId || ''}
                    onChange={e => setCurrentPayment({ ...currentPayment, invoiceId: e.target.value } as any)}
                  >
                    <option value="">-- دفعة عامة (غير مرتبطة) --</option>
                    {invoices
                      .filter(inv => inv.supplierId === currentPayment.supplierId && inv.status !== 'paid' && inv.status !== 'draft')
                      .map(inv => {
                        const paid = inv.paidAmount || 0;
                        const remaining = inv.grandTotal - paid;
                        return (
                          <option key={inv.id} value={inv.id}>
                            {inv.number} — متبقي {remaining.toLocaleString()} ريال
                          </option>
                        );
                      })}
                  </select>
                </div>
              )}

              <div>
                <label className={voucherLabelClass}>المبلغ</label>
                <input type="number" title="مبلغ الدفعة" placeholder="0.00" className={voucherInputClass} value={currentPayment.amount || ''} onChange={e => setCurrentPayment({ ...currentPayment, amount: parseFloat(e.target.value) })} />
              </div>
              <div>
                <label className={voucherLabelClass}>التاريخ</label>
                <input type="date" title="تاريخ الدفعة" className={voucherInputClass} value={currentPayment.date || ''} onChange={e => setCurrentPayment({ ...currentPayment, date: e.target.value })} />
              </div>
              <div>
                <label className={voucherLabelClass}>طريقة الدفع</label>
                <select title="طريقة الدفع" className={voucherInputClass} value={currentPayment.method || 'transfer'} onChange={e => setCurrentPayment({ ...currentPayment, method: e.target.value as any })}>
                  <option value="transfer">تحويل بنكي</option>
                  <option value="cash">نقد</option>
                  <option value="check">شيك</option>
                </select>
              </div>
              <div>
                <label className={voucherLabelClass}>ملاحظات / مرجع</label>
                <input type="text" title="ملاحظات أو رقم مرجعي" placeholder="رقم العملية أو ملاحظة" className={voucherInputClass} value={currentPayment.notes || ''} onChange={e => setCurrentPayment({ ...currentPayment, notes: e.target.value })} />
              </div>

            </div>
            <div className="flex justify-end gap-2 mt-6">
              <button onClick={() => setShowPaymentModal(false)} className={voucherBtnClass}>إلغاء</button>
              <button onClick={handleSavePayment} className={voucherBtnPrimaryClass}>حفظ الدفعة</button>
            </div>
          </div>
        </div>
      )}

      {/* Printables */}
      {printingPayment && renderPrintablePayment()}
      {printingInvoice && renderPrintableInvoice()}
    </div>
  );
};
