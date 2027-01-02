import React, { useState, useEffect } from 'react';
import { printDocument } from '../lib/pdfShareService';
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
import { useManager } from '../contexts/ManagerContext.tsx';
import { ShareButton } from './ShareButton';
import { useConfirm } from './AppFeedback.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  derivedPurchaseStatus, matchPurchaseProduct, purchaseDueAmount,
  purchasePaidAmount, purchaseStockPlan, riyadhDateString,
} from '../lib/projectFinance.mjs';
import { amountInArabicWords } from '../lib/invoiceCalculations.mjs';
import { purchaseTaxAmounts, friendlyError } from '../lib/governance.mjs';
import { useApprovalGate } from '../lib/useApprovalGate.ts';
import { purchaseBalance, validateSupplierPayment } from '../lib/consistency.mjs';
import {
  voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass,
  voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass,
  voucherIconBtnClass, voucherThClass, voucherTdClass, VoucherBadge, VoucherStats,
  VoucherPrint,
} from './VoucherPrint';
import { ListPager, pageSlice } from './PagedList.tsx';

type PurchaseTab = 'suppliers' | 'products' | 'invoices' | 'payments' | 'statement' | 'reports';

const INITIAL_CONFIG: CompanyConfig = {
  taxNumber: '',
  logo: null, stamp: null, headerTitle: 'جيلكو للمصاعد', headerSubtitle: '', footerText: '', contactPhone: '', contactEmail: '', bankAccounts: []
};


export const PurchaseModule: React.FC<{ initialTab?: PurchaseTab; reportOnly?: boolean }> = ({ initialTab = 'invoices', reportOnly = false }) => {
  const confirmAction = useConfirm();
  const {
    suppliers,
    purchaseInvoices: invoices,
    supplierPayments: payments,
    savePurchaseRecord: saveRecord,
    deletePurchaseRecord: deleteRecordLocallyAndCloud
  } = usePurchase();

  const { projects } = useProject();
  const { config: globalConfig } = useData();
  const { bankAccounts: ledgerAccounts } = useManager();
  const { supplierProducts: products, inventoryTransactions, saveInventoryRecord } = useInventory();
  const { currentUser, hasPermission } = useAuth();
  const { checkApproval, recordApproval } = useApprovalGate();
  // Action permissions, not just screen visibility: view-only users are
  // read-only; approval/payment needs approve_payments, delete needs
  // delete_records (admin/manager hold both by role).
  const canEditPurchases = hasPermission('view_purchases')
    && (['admin', 'manager', 'accountant'].includes(currentUser?.role || '')
      || hasPermission('approve_payments'));
  const canApprovePurchases = hasPermission('approve_payments');
  const canDeletePurchases = hasPermission('delete_records');
  const deny = (allowed: boolean) => {
    if (!allowed) alert('لا تتوفر لك صلاحية تنفيذ هذا الإجراء في المشتريات.');
    return !allowed;
  };

  const [activeTab, setActiveTab] = useState<PurchaseTab>(initialTab);
  const [listPage, setListPage] = useState(1);

  // --- STATE ---
  const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);

  // Search States
  const [supplierSearch, setSupplierSearch] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentSupplierFilter, setPaymentSupplierFilter] = useState('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('');
  const [paymentDateFrom, setPaymentDateFrom] = useState('');
  const [paymentDateTo, setPaymentDateTo] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [productSupplierFilter, setProductSupplierFilter] = useState('');
  const [showMoreTabs, setShowMoreTabs] = useState(false);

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
  const [currentPayment, setCurrentPayment] = useState<Partial<SupplierPayment>>({ method: 'transfer', date: riyadhDateString() });

  // Print State
  const [printingInvoice, setPrintingInvoice] = useState<PurchaseInvoice | null>(null);
  const [printingPayment, setPrintingPayment] = useState<SupplierPayment | null>(null);

  // Statement State
  const [statementSupplierId, setStatementSupplierId] = useState<string>('');
  const [reportStartDate, setReportStartDate] = useState(riyadhDateString().slice(0, 8) + '01');
  const [reportEndDate, setReportEndDate] = useState(riyadhDateString());

  // --- PERSISTENCE ---
  // Resolved cloud config only; the legacy cache may hold expired
  // signed logo/stamp URLs.
  useEffect(() => {
    if (globalConfig) setConfig({ ...INITIAL_CONFIG, ...globalConfig });
  }, [globalConfig]);

  // --- ACTIONS ---

  // Suppliers
  const handleSaveSupplier = async () => {
    if (deny(canEditPurchases)) return;
    if (!currentSupplier.name) return alert('اسم المورد مطلوب');

    const supplierToSave: Supplier = {
      ...currentSupplier as Supplier, id: currentSupplier.id || Date.now().toString(),
    };
    const savedSupplier = await saveRecord('jilco_suppliers', supplierToSave.id, supplierToSave);
    if (!savedSupplier) return alert('تعذر حفظ المورد. تحقق من الاتصال ثم أعد المحاولة.');
    setShowSupplierModal(false);
    setCurrentSupplier({});
  };

  const handleDeleteSupplier = async (id: string) => {
    if (deny(canDeletePurchases)) return;
    const linked = invoices.filter(inv => inv.supplierId === id).length
      + payments.filter(pay => pay.supplierId === id).length;
    if (linked) return alert('لا يمكن حذف مورد له فواتير أو دفعات مرتبطة؛ أرشفه بدل الحذف حتى لا تنكسر الذمم.');
    if (await confirmAction({ title: 'حذف المورد', message: 'سيُحذف المورد نهائيًا.', confirmLabel: 'حذف المورد', danger: true })) {
      if (!await deleteRecordLocallyAndCloud('jilco_suppliers', id)) {
        alert('تعذر حذف المورد في السحابة؛ لم يُحذف. تحقق من الاتصال ثم أعد المحاولة.');
      }
    }
  };

  // Products
  const handleSaveProduct = async () => {
    if (deny(canEditPurchases)) return;
    if (!currentProduct.name) return;
    const productToSave: SupplierProduct = currentProduct.id
      ? currentProduct as SupplierProduct
      : { ...currentProduct as SupplierProduct, id: Date.now().toString(), supplierId: currentProduct.supplierId || '' };
    const savedProduct = await saveRecord('jilco_supplier_products', productToSave.id, productToSave);
    if (!savedProduct) return alert('تعذر حفظ المنتج في السحابة. بقيت البيانات في النموذج؛ تحقق من الاتصال ثم أعد المحاولة.');
    setShowProductModal(false);
    setCurrentProduct({});
  };

  // Invoices
  const updateInvoice = (patch: Partial<PurchaseInvoice>) => {
    setCurrentInvoice(prev => ({ ...prev, ...patch }));
    setInvoiceDirty(true);
  };

  // Apply a stock delta (positive = receipt, negative = reversal) with a
  // per-product sync key so a retry after a partial failure is detected
  // and never double-counts. Returns false when any write fails.
  const applyStockDelta = async (
    invoice: PurchaseInvoice,
    deltaByProduct: Map<string, number>,
    syncKey: string,
  ) => {
    for (const [productId, delta] of deltaByProduct) {
      if (!delta) continue;
      const product = products.find(pr => pr.id === productId);
      if (!product) return false;
      const key = `${syncKey}:${productId}:${delta}`;
      const appliedKeys: string[] = (product as any).stockSyncKeys || [];
      if (!appliedKeys.includes(key)) {
        const lineCost = delta > 0
          ? (invoice.items || []).filter((i: any) => matchPurchaseProduct(i, products, invoice.supplierId)?.id === productId)
            .reduce((s: number, i: any) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0) / delta
          : 0;
        const qtyBefore = Math.max(0, product.currentQuantity || 0);
        const costBefore = Number((product as any).averageCost ?? product.purchasePrice) || 0;
        const updatedProduct = {
          ...product,
          currentQuantity: (product.currentQuantity || 0) + delta,
          averageCost: delta > 0
            ? Math.round(((qtyBefore * costBefore + delta * lineCost) / Math.max(1e-9, qtyBefore + delta)) * 100) / 100
            : (product as any).averageCost,
          stockSyncKeys: [...appliedKeys, key].slice(-50),
        };
        if (!await saveInventoryRecord('jilco_supplier_products', product.id, updatedProduct)) return false;
      }
      const trxId = `INV-TRX-${key}`.replace(/[^A-Za-z0-9:_-]/g, '-');
      if (!inventoryTransactions.some(trx => trx.id === trxId)) {
        const trx = {
          id: trxId,
          productId: product.id, productName: product.name,
          date: riyadhDateString(), type: delta > 0 ? 'in' as const : 'out' as const,
          quantity: Math.abs(delta), referenceSource: 'purchase' as const,
          referenceId: invoice.id, referenceName: getSupplierName(invoice.supplierId),
          notes: delta > 0
            ? `شراء آلي فاتورة ${invoice.number}`
            : `عكس مخزون فاتورة شراء ${invoice.number} (تعديل/حذف)`,
        };
        if (!await saveInventoryRecord('jilco_inventory_transactions', trx.id, trx)) return false;
      }
    }
    return true;
  };

  const stockSnapshotOf = (invoice?: PurchaseInvoice) => {
    if (!invoice) return new Map<string, number>();
    const stored = (invoice as any).stockAppliedItems as Array<{ productId: string; quantity: number }> | undefined;
    if (Array.isArray(stored)) {
      return new Map(stored.map(entry => [entry.productId, Number(entry.quantity) || 0]));
    }
    // Legacy approved invoices had stock applied from their items.
    if (invoice.stockApplied ?? invoice.status !== 'draft') {
      return new Map(purchaseStockPlan(invoice.items || [], products, invoice.supplierId)
        .matched.map(entry => [entry.product.id, entry.quantity]));
    }
    return new Map<string, number>();
  };

  const handleSaveInvoice = async () => {
    if (deny(canEditPurchases)) return;
    if (!currentInvoice.supplierId || !currentInvoice.items?.length) return alert('اختر المورد وأضف منتجات');
    if (currentInvoice.number && invoices.some(inv => inv.id !== currentInvoice.id
      && inv.supplierId === currentInvoice.supplierId
      && String(inv.number).trim().toLowerCase() === String(currentInvoice.number).trim().toLowerCase())) {
      return alert('رقم فاتورة المورد مكرر لهذا المورد. تحقق من الفاتورة الأصلية قبل الحفظ.');
    }
    if (invoiceSaving) return;
    const requestedStatus = currentInvoice.status || 'draft';
    if (requestedStatus !== 'draft' && deny(canApprovePurchases)) return;
    if (requestedStatus !== 'draft') {
      const enteredTotal = currentInvoice.items.reduce((sum, i) => sum + i.total, 0);
      const gateError = checkApproval(
        purchaseTaxAmounts(enteredTotal, (currentInvoice as any).taxTreatment || 'exclusive').grandTotal,
        (currentInvoice as any).createdBy || '');
      if (gateError) return alert(gateError);
    }
    const plan = purchaseStockPlan(currentInvoice.items, products, currentInvoice.supplierId);
    if (requestedStatus !== 'draft' && plan.unmatched.length) {
      return alert(`لا يمكن اعتماد الفاتورة: بنود غير مطابقة لمنتجات المورد (بالهوية/رقم القطعة) ولن تدخل المخزون: ${plan.unmatched.map(i => i.description).join('، ')}. أضف المنتج أو صحّح رقم القطعة، أو احفظها مسودة.`);
    }
    setInvoiceSaving(true);
    try {
      const enteredTotal = currentInvoice.items.reduce((sum, i) => sum + i.total, 0);
      const taxTreatment = (currentInvoice as any).taxTreatment || 'exclusive';
      const vat = purchaseTaxAmounts(enteredTotal, taxTreatment, 0.15,
        (currentInvoice as any).recoverablePercent ?? 100);
      const subtotal = vat.baseAmount;
      const tax = vat.taxAmount;
      const grandTotal = vat.grandTotal;
      const proj = projects.find(pr => pr.id === currentInvoice.projectId);
      const existing = currentInvoice.id ? invoices.find(i => i.id === currentInvoice.id) : undefined;
      const paidActual = existing ? purchasePaidAmount(existing, payments) : 0;
      if (grandTotal + 0.005 < paidActual) {
        alert(`إجمالي الفاتورة الجديد (${grandTotal.toFixed(2)}) أقل من المدفوع فعليًا للمورد (${paidActual.toFixed(2)}). عالج الدفعة أولًا.`);
        return;
      }
      const invoiceId = currentInvoice.id || `PINV-${Date.now()}`;
      const targetSnapshot = requestedStatus === 'draft'
        ? new Map<string, number>()
        : new Map(plan.matched.map(entry => [entry.product.id, entry.quantity]));
      const previousSnapshot = stockSnapshotOf(existing);
      const deltaByProduct = new Map<string, number>();
      new Set([...previousSnapshot.keys(), ...targetSnapshot.keys()]).forEach(productId => {
        deltaByProduct.set(productId,
          (targetSnapshot.get(productId) || 0) - (previousSnapshot.get(productId) || 0));
      });
      const stockAppliedItems = [...targetSnapshot].map(([productId, quantity]) => ({ productId, quantity }));
      const invoiceData: PurchaseInvoice = {
        ...currentInvoice as PurchaseInvoice,
        id: invoiceId,
        number: currentInvoice.number || `PINV-${Date.now().toString().slice(-6)}`,
        date: currentInvoice.date || riyadhDateString(),
        // Enterable due date for expected cash flow; defaults to the
        // invoice date when left blank (A-08).
        dueDate: currentInvoice.dueDate || currentInvoice.date || riyadhDateString(),
        totalAmount: subtotal,
        taxAmount: tax,
        recoverableTaxAmount: vat.recoverableTax,
        taxTreatment,
        grandTotal,
        paidAmount: paidActual,
        // Paid/partial are derived from actual supplier payments, never
        // set manually.
        status: requestedStatus === 'draft' ? 'draft'
          : derivedPurchaseStatus({ id: invoiceId, grandTotal, status: 'approved' }, payments),
        paymentType: currentInvoice.paymentType || 'credit',
        attachments: currentInvoice.attachments || [],
        projectName: proj ? proj.name : undefined,
        stockApplied: requestedStatus !== 'draft',
        ...({ stockAppliedItems } as any),
      };
      // Stock first, invoice flag last (A-02): a partial failure leaves
      // the invoice unapproved and sync keys let a retry complete the
      // remainder without double-counting.
      const syncKey = `${invoiceId}:${JSON.stringify(stockAppliedItems)}:${requestedStatus}`;
      if (!await applyStockDelta(invoiceData, deltaByProduct, syncKey)) {
        setCurrentInvoice(invoiceData);
        setInvoiceDirty(true);
        alert('إدخال/عكس المخزون لم يكتمل ولم تُعتمد الفاتورة. أعد الضغط على «حفظ فاتورة الشراء» لإكماله؛ لن تتكرر الكميات المحفوظة.');
        return;
      }
      if (!await saveRecord('jilco_purchase_invoices', invoiceData.id, invoiceData)) {
        throw new Error('purchase save failed');
      }
      if (requestedStatus !== 'draft' && existing?.status === 'draft') {
        await recordApproval({
          documentType: 'purchase_invoice', documentId: invoiceData.id,
          title: `فاتورة شراء ${invoiceData.number}`, amount: grandTotal,
          record: invoiceData, requestedById: (invoiceData as any).createdBy || '',
        });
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

  const handleDeleteInvoice = async (inv: PurchaseInvoice) => {
    if (deny(canDeletePurchases)) return;
    const linkedPayments = payments.filter(pay => pay.invoiceId === inv.id);
    if (linkedPayments.length) {
      return alert(`لا يمكن حذف فاتورة لها ${linkedPayments.length} دفعة مورد مرتبطة؛ احذف/عالج الدفعات أولًا حتى لا تبقى يتيمة.`);
    }
    if (!(await confirmAction({ title: 'حذف فاتورة الشراء', message: 'ستُحذف فاتورة الشراء وسيُعكس مخزونها إن كانت معتمدة.', confirmLabel: 'حذف الفاتورة', danger: true }))) return;
    const snapshot = stockSnapshotOf(inv);
    const reversal = new Map([...snapshot].map(([productId, quantity]) => [productId, -quantity]));
    if (!await applyStockDelta(inv, reversal, `${inv.id}:delete:${JSON.stringify([...snapshot])}`)) {
      return alert('تعذر عكس مخزون الفاتورة؛ لم تُحذف. تحقق من الاتصال ثم أعد المحاولة.');
    }
    if (!await deleteRecordLocallyAndCloud('jilco_purchase_invoices', inv.id)) {
      alert('عُكس المخزون لكن تعذر حذف الفاتورة؛ أعد المحاولة ولن يتكرر العكس.');
    }
  };

  // Payments
  const handleSavePayment = async () => {
    if (deny(canApprovePurchases)) return;
    if (!currentPayment.supplierId || !currentPayment.amount) return alert('بيانات ناقصة');
    if (!(Number(currentPayment.amount) > 0)) return alert('مبلغ الدفعة يجب أن يكون أكبر من صفر');
    if (currentPayment.invoiceId) { const inv = invoices.find(i => i.id === currentPayment.invoiceId);
      const check = validateSupplierPayment({ amount: Number(currentPayment.amount), invoice: inv, payments, exceptPaymentId: currentPayment.id || '' });
      if (inv && !check.ok) return alert(check.reason);
    }

    const paymentData: SupplierPayment = {
      ...currentPayment as SupplierPayment,
      id: currentPayment.id || Date.now().toString(),
      supplierName: suppliers.find(s => s.id === currentPayment.supplierId)?.name || currentPayment.supplierName,
    };

    if (!await saveRecord('jilco_supplier_payments', paymentData.id, paymentData)) {
      return alert('تعذر حفظ دفعة المورد. تحقق من الاتصال ثم أعد المحاولة.');
    }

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
        const updatedInvoice = {
          ...invoice, paidAmount: totalPaidForInvoice,
          status: derivedPurchaseStatus(invoice, allPaymentsForInvoice),
        };
        if (!await saveRecord('jilco_purchase_invoices', invoice.id, updatedInvoice)) {
          alert('حُفظت الدفعة لكن تعذر تحديث حالة الفاتورة؛ حدّث البيانات للتحقق.');
        }
      }
    }
    // ====================================================

    setShowPaymentModal(false);
    setCurrentPayment({ method: 'transfer', date: riyadhDateString() });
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
            date: riyadhDateString()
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
  const paidOf = (inv: PurchaseInvoice) => purchasePaidAmount(inv, payments);
  const statusMeta = (status: PurchaseInvoice['status']) => ({
    draft: { label: 'مسودة', tone: 'neutral' as const },
    approved: { label: 'معتمدة / مستحقة', tone: 'draft' as const },
    pending: { label: 'معتمدة / مستحقة', tone: 'draft' as const },
    partial: { label: 'مدفوعة جزئيًا', tone: 'in' as const },
    paid: { label: 'مدفوعة', tone: 'ok' as const },
  }[status]);
  const openNewInvoice = () => {
    setDetailsInvoice(null);
    setCurrentInvoice({ date: riyadhDateString(), dueDate: riyadhDateString(), items: [], status: 'draft', paymentType: 'credit', attachments: [], paidAmount: 0, stockApplied: false });
    setInvoiceDirty(true); setShowInvoiceEditor(true);
  };
  const openInvoice = (inv: PurchaseInvoice) => { setDetailsInvoice(null); setCurrentInvoice(inv); setInvoiceDirty(false); setShowInvoiceEditor(true); };

  const renderPurchaseSheet = (inv: Partial<PurchaseInvoice>, draftUnsaved = false, isPrintTarget = true) => {
    const supplier = suppliers.find(sup => sup.id === inv.supplierId);
    const items = inv.items || [];
    const subtotal = inv.totalAmount ?? items.reduce((sum, i) => sum + i.total, 0);
    const tax = inv.taxAmount ?? subtotal * 0.15;
    const grand = inv.grandTotal ?? subtotal + tax;
    const paid = inv.id ? paidOf(inv as PurchaseInvoice) : (inv.paidAmount || 0);
    const linked = inv.id ? payments.filter(pay => pay.invoiceId === inv.id) : [];
    return (
      <div id={isPrintTarget ? 'printable-area' : undefined} lang="ar" dir="rtl" style={voucherFontStyle} className={`${isPrintTarget ? 'jf-print-doc' : 'print:hidden'} mx-auto w-full min-w-0 max-w-[900px] overflow-hidden rounded-md border border-slate-400 bg-white p-3 sm:p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0 print:[&_td]:py-1 print:[&_th]:py-1 print:[&_dt]:py-1 print:[&_dd]:py-1 print:[&_th]:whitespace-normal print:[&_td]:whitespace-normal print:[&_td]:break-words print:[&_table]:table-fixed`}>
        {(draftUnsaved || inv.status === 'draft') && <div className="jf-draft-banner mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">مسودة غير محفوظة — لا تُعتمد للصرف أو القبض</div>}
        <header className="flex flex-wrap items-center justify-between gap-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
          <div className="flex min-w-0 items-center gap-3">
            {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1 print:h-8" />}
            <div className="min-w-0"><b className="break-words text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
            <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div></div>
          </div>
          {(config.commercialRegistration || config.taxNumber) && <div className="shrink-0 text-left text-[11px] font-bold text-brand-navy-soft">
            {config.commercialRegistration && <div>سجل تجاري<br /><b dir="ltr" className="text-[13px] text-white">{config.commercialRegistration}</b></div>}
            {config.taxNumber && <div>الرقم الضريبي<br /><b dir="ltr" className="text-[13px] text-white">{config.taxNumber}</b></div>}
          </div>}
        </header>
        <div className="mt-4 text-center print:mt-2"><h2 className="m-0 text-[22px] font-black text-brand-navy print:text-[19px]">فاتورة شراء</h2></div>
        <div className="mb-3.5 flex flex-wrap justify-center gap-x-6 gap-y-1 font-extrabold text-slate-600 print:mb-2">
          <span>رقم الفاتورة: <b dir="ltr" className="text-brand-navy">{inv.number || '—'}</b></span>
          <span>التاريخ: <b dir="ltr" className="text-brand-navy">{inv.date || '—'}</b></span>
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
              <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt><dd className="m-0 break-words px-3 py-2 font-bold">{value}</dd>
            </div>))}
        </dl>
        <div className="overflow-x-auto print:overflow-visible"><table className="w-full min-w-[560px] border-collapse print:min-w-0 print:table-fixed">
          <colgroup><col style={{ width: '34%' }} /><col style={{ width: '22%' }} /><col style={{ width: '12%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /></colgroup>
          <thead><tr>{['الصنف', 'رقم القطعة', 'الكمية', 'سعر الوحدة قبل الضريبة', 'الإجمالي قبل الضريبة'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
          <tbody>{items.map((item, idx) => <tr key={item.id || idx}>
            <td className={`${voucherTdClass} font-bold`}>{item.description}</td>
            <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{(item as any).partNumber || item.details || '—'}</td>
            <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{item.quantity} {item.unit || ''}</td>
            <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(item.unitPrice)}</td>
            <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{money(item.total)}</td>
          </tr>)}{items.length === 0 && <tr><td colSpan={5} className="border-b border-slate-200 px-2 py-8 text-center font-bold text-slate-400">لا توجد بنود في فاتورة الشراء</td></tr>}</tbody>
        </table></div>
        <div className="jf-keep ms-auto mt-3 w-full max-w-[340px] overflow-hidden rounded-md border border-slate-300">
          {[['المجموع قبل الضريبة', subtotal], ['ضريبة القيمة المضافة 15%', tax]].map(([label, value]) => (
            <div key={label as string} className="flex flex-wrap justify-between gap-x-3 border-b border-slate-200 px-3 py-2 font-extrabold print:py-1"><span>{label}</span><b dir="ltr" className="tabular-nums">{money(value as number)}</b></div>))}
          <div className="flex flex-wrap justify-between gap-x-3 bg-brand-navy px-3 py-2 text-base print:py-1 font-black text-white"><span>الإجمالي شامل الضريبة</span><b dir="ltr" className="tabular-nums">{money(grand)}</b></div>
          <div className="flex flex-wrap justify-between gap-x-3 border-b border-slate-200 px-3 py-2 font-extrabold print:py-1"><span>المدفوع</span><b dir="ltr" className="tabular-nums">{money(paid)}</b></div>
          {paid > grand + 0.005
            ? <div className="flex flex-wrap justify-between gap-x-3 bg-amber-50 px-3 py-2 font-extrabold print:py-1 text-amber-900"><span>⚠ دفع زائد — رصيد دائن لدى المورد</span><b dir="ltr" className="tabular-nums">{money(paid - grand)}</b></div>
            : <div className="flex flex-wrap justify-between gap-x-3 bg-red-50 px-3 py-2 font-extrabold print:py-1 text-red-800"><span>المتبقي للمورد</span><b dir="ltr" className="tabular-nums">{money(Math.max(0, grand - paid))}</b></div>}
        </div>
        {linked.length > 0 && <>
          <h3 className={voucherSectionTitleClass + ' mt-4 print:mt-2'}>الدفعات وسندات الصرف المرتبطة</h3>
          <div className="overflow-x-auto print:overflow-visible"><table className="w-full min-w-[560px] border-collapse print:min-w-0 print:table-fixed">
            <colgroup><col style={{ width: '16%' }} /><col style={{ width: '14%' }} /><col style={{ width: '16%' }} /><col style={{ width: '34%' }} /><col style={{ width: '20%' }} /><col className="print:hidden" style={{ width: '0%' }} /></colgroup>
            <thead><tr>{['سند الصرف', 'التاريخ', 'طريقة الدفع', 'المرجع', 'المبلغ'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}<th className={`${voucherThClass} print:hidden`}>إجراء</th></tr></thead>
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
        <div className="jf-keep">
          {!draftUnsaved && inv.status !== 'draft' && config.stamp && <img src={config.stamp} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-[64px] print:w-[64px]" />}
          <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 print:mt-6">
            {['المستلم', 'المحاسب', 'المعتمِد'].map(x => <div key={x} className="border-t border-slate-400 pt-1.5">{x}</div>)}
          </div>
          {(config.contactPhone || config.contactEmail || config.website || config.footerText) && (
            <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500 print:mt-4">
              <span className="break-words">{config.footerText}</span>
              <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
            </footer>
          )}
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
      <div className="fixed inset-0 z-[200] overflow-auto bg-brand-surface p-3 print:static print:bg-white print:p-0" style={voucherFontStyle}>
        <div className="no-print mx-auto mb-3 flex max-w-[860px] flex-wrap gap-2">
          <button onClick={() => setPrintingPayment(null)} className={voucherBtnClass}><X size={15} /> إغلاق</button>
          <span className="flex-1" />
          <ShareButton elementId="printable-area" fileName={`سند-صرف-PV-${printingPayment.id.slice(-6)}`} documentTitle={`سند صرف PV-${printingPayment.id.slice(-6)}`} recipientPhone={supplier?.phone} recipientName={supplier?.name} documentType="receipt" documentLabel="سند الصرف" documentNumber={`PV-${printingPayment.id.slice(-6)}`} documentReference={printingPayment.id} className={voucherBtnClass} />
          <button onClick={() => { void printDocument(); }} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة</button>
        </div>
        <VoucherPrint config={config} kind="payment" number={`PV-${printingPayment.id.slice(-6)}`} date={printingPayment.date}
          party={supplier?.name || ''} amount={printingPayment.amount} amountInWords={amountInArabicWords(Number.isFinite(printingPayment.amount) ? printingPayment.amount : 0)}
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
      <div className="fixed inset-0 z-[200] overflow-auto bg-brand-surface p-3 print:static print:bg-white print:p-0" style={voucherFontStyle}>
        <div className="no-print mx-auto mb-3 flex max-w-[900px] flex-wrap gap-2">
          <button onClick={() => setPrintingInvoice(null)} className={voucherBtnClass}><X size={15} /> إغلاق</button>
          <span className="flex-1" />
          <ShareButton elementId="printable-area" fileName={`فاتورة-شراء-${printingInvoice.number}`} documentTitle={`فاتورة شراء ${printingInvoice.number}`} recipientPhone={supplier?.phone} recipientName={supplier?.name} documentType="invoice" className={voucherBtnClass} />
          <button onClick={() => { void printDocument(); }} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة / PDF</button>
        </div>
        {renderPurchaseSheet(printingInvoice)}
      </div>
    );
  };

  // --- TAB CONTENT ---

  const renderSuppliers = () => {
    const filtered = suppliers.filter(sup => {
      const q = supplierSearch.trim().toLowerCase();
      return !q || `${sup.name} ${sup.contactPerson || ''} ${sup.phone || ''} ${sup.vatNumber || ''}`.toLowerCase().includes(q);
    });
    const outstanding = (supplierId: string) => invoices
      .filter(inv => inv.supplierId === supplierId && inv.status !== 'draft')
      .reduce((sum, inv) => sum + Math.max(0, inv.grandTotal - paidOf(inv)), 0);
    return (
      <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
        <VoucherStats items={[
          { label: 'عدد الموردين', value: String(suppliers.length) },
          { label: 'مستحق للموردين', value: money(suppliers.reduce((sum, sup) => sum + outstanding(sup.id), 0)), tone: 'red' },
          { label: 'فواتير شراء معتمدة', value: String(invoices.filter(inv => inv.status !== 'draft').length) },
          { label: 'منتجات موردين', value: String(products.length), tone: 'teal' },
        ]} />
        <div className={voucherSectionClass + " flex flex-wrap items-center gap-2"}>
          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute right-3 top-2.5 text-slate-400" size={16} />
            <input title="بحث الموردين" type="text" placeholder="بحث بالاسم أو المسؤول أو الهاتف أو الرقم الضريبي…" value={supplierSearch} onChange={e => setSupplierSearch(e.target.value)} className={voucherInputClass + " pr-9"} />
          </div>
          <button title={canEditPurchases ? 'إضافة مورد' : 'صلاحيتك للعرض فقط في المشتريات'} disabled={!canEditPurchases} onClick={() => { setCurrentSupplier({}); setShowSupplierModal(true); }} className={`${voucherBtnPrimaryClass} disabled:opacity-40`}><Plus size={15} /> إضافة مورد</button>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {pageSlice<any>(filtered, listPage).map(supplier => (
            <div key={supplier.id} className="rounded-md border border-slate-300 bg-white p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded bg-[#e0f2f1] font-black text-brand-teal-dark">{supplier.name.charAt(0)}</span>
                  <div className="min-w-0">
                    <h3 className="truncate text-[13px] font-black text-brand-navy">{supplier.name}</h3>
                    <p className="truncate text-xs font-bold text-slate-500">{supplier.contactPerson || '—'}</p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button title="كشف حساب المورد" onClick={() => { setStatementSupplierId(supplier.id); setActiveTab('statement'); }} className={voucherIconBtnClass}><FileText size={15} /></button>
                  <button title="تعديل المورد" onClick={() => { setCurrentSupplier(supplier); setShowSupplierModal(true); }} className={voucherIconBtnClass}><Edit size={15} /></button>
                  <button title="حذف المورد" onClick={() => handleDeleteSupplier(supplier.id)} className={`${voucherIconBtnClass} text-red-600`}><Trash2 size={15} /></button>
                </div>
              </div>
              <dl className="mt-2.5 grid gap-1 border-t border-slate-200 pt-2.5 text-xs font-bold text-slate-600">
                <div className="flex justify-between gap-2"><dt>الهاتف</dt><dd dir="ltr" className="tabular-nums">{supplier.phone || '—'}</dd></div>
                <div className="flex justify-between gap-2"><dt>الرقم الضريبي</dt><dd dir="ltr" className="tabular-nums">{supplier.vatNumber || '—'}</dd></div>
                <div className="flex justify-between gap-2"><dt>المستحق له</dt><dd dir="ltr" className="font-black tabular-nums text-red-700">{money(outstanding(supplier.id))}</dd></div>
              </dl>
            </div>
          ))}
          {filtered.length === 0 && <div className="rounded-md border border-slate-300 bg-white p-8 text-center font-bold text-slate-400 sm:col-span-2 lg:col-span-3">لا يوجد موردون مطابقون</div>}
        </div>
        <ListPager total={filtered.length} page={listPage} onPage={setListPage} />
      </div>
    );
  };

  const renderProducts = () => {
    const filtered = products.filter(product => {
      const q = productSearch.trim().toLowerCase();
      const hay = `${product.name} ${product.partNumber || ''} ${getSupplierName(product.supplierId)}`.toLowerCase();
      return (!q || hay.includes(q)) && (!productSupplierFilter || product.supplierId === productSupplierFilter);
    });
    return (
      <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
        <VoucherStats items={[
          { label: 'عدد المنتجات', value: String(products.length) },
          { label: 'إجمالي الكمية بالمخزون', value: String(products.reduce((sum, pr) => sum + (pr.currentQuantity || 0), 0)), tone: 'teal' },
          { label: 'قيمة المخزون بسعر الشراء', value: money(products.reduce((sum, pr) => sum + (pr.currentQuantity || 0) * (pr.purchasePrice || 0), 0)) },
          { label: 'منتجات بلا كمية', value: String(products.filter(pr => !(pr.currentQuantity || 0)).length), tone: 'red' },
        ]} />
        <div className={voucherSectionClass}>
          <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1.2fr_auto_auto]">
            <div className="col-span-2 lg:col-span-1"><label className={voucherLabelClass}>بحث</label>
              <input title="بحث المنتجات" type="text" placeholder="اسم المنتج، رقم القطعة، المورد…" value={productSearch} onChange={e => setProductSearch(e.target.value)} className={voucherInputClass} /></div>
            <div><label className={voucherLabelClass}>المورد</label>
              <select title="تصفية المنتجات بالمورد" value={productSupplierFilter} onChange={e => setProductSupplierFilter(e.target.value)} className={voucherInputClass}>
                <option value="">كل الموردين</option>{suppliers.map(sup => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
              </select></div>
            <button onClick={() => { setProductSearch(''); setProductSupplierFilter(''); }} className={voucherBtnClass}>تصفية</button>
            <button title={canEditPurchases ? 'إضافة منتج' : 'صلاحيتك للعرض فقط في المشتريات'} disabled={!canEditPurchases} onClick={() => { setCurrentProduct({}); setShowProductModal(true); }} className={`${voucherBtnPrimaryClass} disabled:opacity-40`}><Plus size={15} /> إضافة منتج</button>
          </div>
        </div>
        <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] border-collapse">
            <thead><tr>{['اسم المنتج', 'رقم القطعة', 'المورد', 'سعر الشراء', 'الوحدة', 'الكمية', 'إجراءات'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
            <tbody>
              {pageSlice<any>(filtered, listPage).map(product => (
                <tr key={product.id} className="hover:bg-[#f4f8f8]">
                  <td className={`${voucherTdClass} font-bold`}>{product.name}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{product.partNumber || '—'}</td>
                  <td className={voucherTdClass}>{getSupplierName(product.supplierId)}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{money(product.purchasePrice)}</td>
                  <td className={voucherTdClass}>{product.unit}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{product.currentQuantity || 0}</td>
                  <td className={voucherTdClass}><div className="flex gap-1">
                    <button title="تعديل المنتج" onClick={() => { setCurrentProduct(product); setShowProductModal(true); }} className={voucherIconBtnClass}><Edit size={15} /></button>
                    <button title="حذف المنتج" disabled={!canDeletePurchases} onClick={async () => { if (deny(canDeletePurchases)) return; if (await confirmAction({ title: 'حذف المنتج', message: 'سيُحذف المنتج نهائيًا.', confirmLabel: 'حذف المنتج', danger: true })) { if (!await deleteRecordLocallyAndCloud('jilco_supplier_products', product.id)) alert('تعذر حذف المنتج في السحابة؛ لم يُحذف.'); } }} className={`${voucherIconBtnClass} text-red-600 disabled:opacity-40`}><Trash2 size={15} /></button>
                  </div></td>
                </tr>
              ))}
              {filtered.length === 0 && <tr><td colSpan={7} className="p-8 text-center font-bold text-slate-400">لا توجد منتجات مطابقة</td></tr>}
            </tbody>
          </table></div>
        <ListPager total={filtered.length} page={listPage} onPage={setListPage} />
        </div>
      </div>
    );
  };

  const renderInvoices = () => {
    const monthPrefix = riyadhDateString().slice(0, 7);
    const active = invoices.filter(inv => inv.status !== 'draft');
    const monthInvoices = active.filter(inv => (inv.date || '').startsWith(monthPrefix));
    const due = active.filter(inv => purchaseDueAmount(inv, payments) > 0);
    const filtered = invoices.filter(inv => {
      const q = invoiceSearch.trim().toLowerCase();
      const hay = `${inv.number} ${getSupplierName(inv.supplierId)} ${inv.items?.map((i: any) => i.description).join(' ')}`.toLowerCase();
      return (!q || hay.includes(q))
        && (!supplierFilter || inv.supplierId === supplierFilter)
        && (!statusFilter || inv.status === statusFilter || (statusFilter === 'approved' && inv.status === 'pending'))
        && (!dateFrom || inv.date >= dateFrom) && (!dateTo || inv.date <= dateTo);
    });
    return (
      <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1" />
          <button disabled={!canEditPurchases} onClick={() => { setCurrentSupplier({}); setShowSupplierModal(true); }} className={`${voucherBtnClass} disabled:opacity-40`}><Plus size={15} /> مورد جديد</button>
          <button disabled={!canEditPurchases} onClick={openNewInvoice} className={`${voucherBtnPrimaryClass} disabled:opacity-40`}><Plus size={15} /> فاتورة شراء جديدة</button>
        </div>
        {(() => { const over = invoices.filter(inv => inv.status !== 'draft' && purchaseBalance(inv, payments).isOverpaid);
          return over.length ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-black text-amber-900">
            ⚠ {over.length} فاتورة شراء مدفوعة بأكثر من إجماليها — رصيد دائن لدى الموردين {money(over.reduce((sum, inv) => sum + purchaseBalance(inv, payments).overpaid, 0))}؛ يُسترد أو يُخصم من فواتير قادمة، ولا يُسجَّل دفع جديد عليها.
          </p> : null; })()}
        <VoucherStats items={[
          { label: 'مشتريات هذا الشهر شامل الضريبة', value: money(monthInvoices.reduce((sum, i) => sum + i.grandTotal, 0)), tone: 'teal' },
          { label: 'مستحق للموردين', value: money(due.reduce((sum, i) => sum + purchaseDueAmount(i, payments), 0)), tone: 'red' },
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
              {pageSlice<any>(filtered, listPage).map(inv => {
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
                  <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{paid > inv.grandTotal + 0.005
                    ? <span className="text-amber-800">⚠ دائن {money(paid - inv.grandTotal)}</span>
                    : money(Math.max(0, inv.grandTotal - paid))}</td>
                  <td className={voucherTdClass}><VoucherBadge tone={meta.tone}>{meta.label}</VoucherBadge></td>
                  <td className={voucherTdClass}>{linked.length ? linked.map(pay => <button key={pay.id} title="طباعة سند الصرف" onClick={() => setPrintingPayment(pay)} className="me-1"><VoucherBadge tone="in">PV-{pay.id.slice(-6)}</VoucherBadge></button>) : '—'}</td>
                  <td className={voucherTdClass}><div className="flex gap-1">
                    <button title="تفاصيل فاتورة الشراء" onClick={() => setDetailsInvoice(inv)} className={voucherIconBtnClass}><Eye size={15} /></button>
                    <button title="تعديل فاتورة الشراء" onClick={() => openInvoice(inv)} className={voucherIconBtnClass}><Edit size={15} /></button>
                    <button title="طباعة فاتورة الشراء" onClick={() => setPrintingInvoice(inv)} className={voucherIconBtnClass}><Printer size={15} /></button>
                    <button title="حذف فاتورة الشراء" disabled={!canDeletePurchases} onClick={() => void handleDeleteInvoice(inv)} className={`${voucherIconBtnClass} text-red-600 disabled:opacity-40`}><Trash2 size={15} /></button>
                  </div></td>
                </tr>;
              })}
              {filtered.length === 0 && <tr><td colSpan={10} className="p-8 text-center font-bold text-slate-400">لا توجد فواتير شراء مطابقة</td></tr>}
            </tbody>
          </table></div>
        <ListPager total={filtered.length} page={listPage} onPage={setListPage} />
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
      const product = matchPurchaseProduct(
        { description: newItem.description.trim(), partNumber: newItem.partNumber },
        products, currentInvoice.supplierId);
      updateInvoice({ items: [...items, { id: Date.now().toString(), description: newItem.description.trim(), details: newItem.partNumber || product?.partNumber || '', quantity: qty, unit: newItem.unit || product?.unit || 'حبة', unitPrice: price, total: qty * price, ...({ productId: product?.id } as any) }] });
      setNewItem({ description: '', partNumber: '', quantity: '', unit: 'حبة', unitPrice: '' });
      void fromProduct;
    };
    return (
      <div className="grid min-w-0 gap-3 [&>*]:min-w-0 print:block">
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button onClick={() => setShowInvoiceEditor(false)} className={voucherBtnClass}>→ رجوع للمشتريات</button>
          <VoucherBadge tone={invoiceDirty ? 'neutral' : 'ok'}>{invoiceDirty ? 'مسودة غير محفوظة' : 'محفوظة'}</VoucherBadge>
          <span className="hidden flex-1 sm:block" />
          <button disabled={invoiceSaving || !canEditPurchases} onClick={handleSaveInvoice} className={`${voucherBtnPrimaryClass} order-first w-full sm:order-none sm:w-auto`}><Save size={15} /> {invoiceSaving ? 'جارٍ الحفظ…' : 'حفظ فاتورة الشراء'}</button>
          <button disabled={invoiceDirty || invoiceSaving} title={invoiceDirty ? 'احفظ فاتورة الشراء أولًا' : 'طباعة'} onClick={() => setPrintingInvoice(preview as PurchaseInvoice)} className={`${voucherBtnClass} flex-1 sm:flex-none`}><Printer size={15} /> طباعة</button>
          <ShareButton disabled={invoiceDirty || invoiceSaving} disabledTitle="احفظ فاتورة الشراء أولًا" elementId="printable-area" fileName={`فاتورة-شراء-${currentInvoice.number || 'جديدة'}`} documentTitle={`فاتورة شراء ${currentInvoice.number || ''}`} recipientPhone={supplier?.phone} recipientName={supplier?.name} documentType="invoice" className={`${voucherBtnClass} flex-1 sm:flex-none`} />
        </div>
        {invoiceDirty && <p role="status" className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900">احفظ فاتورة الشراء أولًا لتفعيل الطباعة والمشاركة وتسجيل الدفعة.</p>}
        <section className={`${voucherSectionClass} print:hidden`}>
          <h2 className={voucherSectionTitleClass}>بيانات المورد والفاتورة</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <div><label className={voucherLabelClass}>المورد *</label>
              <select title="مورد فاتورة الشراء" className={voucherInputClass} value={currentInvoice.supplierId || ''} onChange={e => updateInvoice({ supplierId: e.target.value })}>
                <option value="">-- اختر المورد --</option>{suppliers.map(sup => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>رقم فاتورة المورد *</label>
              <input title="رقم فاتورة المورد" type="text" className={voucherInputClass} value={currentInvoice.number || ''} onChange={e => updateInvoice({ number: e.target.value })} /></div>
            <div><label className={voucherLabelClass}>تاريخ الفاتورة *</label>
              <input title="تاريخ فاتورة الشراء" type="date" className={voucherInputClass} value={currentInvoice.date || ''} onChange={e => updateInvoice({ date: e.target.value, dueDate: !currentInvoice.dueDate || currentInvoice.dueDate === currentInvoice.date ? e.target.value : currentInvoice.dueDate })} /></div>
            <div><label className={voucherLabelClass}>تاريخ الاستحقاق</label>
              <input title="تاريخ استحقاق فاتورة الشراء" type="date" className={voucherInputClass} value={currentInvoice.dueDate || currentInvoice.date || ''} onChange={e => updateInvoice({ dueDate: e.target.value })} /></div>
            <div><label className={voucherLabelClass}>الرقم الضريبي للمورد</label>
              <input title="الرقم الضريبي للمورد" type="text" disabled className={voucherInputClass} value={supplier?.vatNumber || ''} /></div>
            <div><label className={voucherLabelClass}>المشروع</label>
              <select title="مشروع فاتورة الشراء" className={voucherInputClass} value={currentInvoice.projectId || ''} onChange={e => updateInvoice({ projectId: e.target.value })}>
                <option value="">عام (مخزون)</option>{projects.map(pr => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>المعالجة الضريبية</label>
              <select title="المعالجة الضريبية لفاتورة الشراء" className={voucherInputClass} value={(currentInvoice as any).taxTreatment || 'exclusive'} onChange={e => updateInvoice({ taxTreatment: e.target.value } as any)}>
                <option value="exclusive">قبل الضريبة + 15%</option>
                <option value="inclusive">شامل الضريبة</option>
                <option value="zero">صفرية</option>
                <option value="exempt">معفاة</option>
                <option value="reverse_charge">احتساب عكسي</option>
              </select></div>
            <div><label className={voucherLabelClass}>نسبة ضريبة المدخلات القابلة للخصم %</label>
              <input title="نسبة ضريبة المدخلات القابلة للخصم" type="number" min="0" max="100" step="1" className={voucherInputClass}
                value={(currentInvoice as any).recoverablePercent ?? 100}
                onChange={e => updateInvoice({ recoverablePercent: Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)) } as any)} /></div>
            <div><label className={voucherLabelClass}>طريقة الدفع</label>
              <select title="طريقة دفع فاتورة الشراء" className={voucherInputClass} value={currentInvoice.paymentType || 'credit'} onChange={e => updateInvoice({ paymentType: e.target.value as PurchaseInvoice['paymentType'] })}>
                <option value="credit">آجل</option><option value="transfer">تحويل بنكي</option><option value="cash">نقدًا</option>
              </select></div>
          </div>
        </section>
        <section className={`${voucherSectionClass} print:hidden`}>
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
                <td className="p-1"><input title="صنف جديد" list="purchaseProdList" className={voucherInputClass} placeholder="اسم الصنف" value={newItem.description} onChange={e => { const product = matchPurchaseProduct({ description: e.target.value, partNumber: newItem.partNumber }, products, currentInvoice.supplierId); setNewItem({ ...newItem, description: e.target.value, partNumber: product?.partNumber || newItem.partNumber, unit: product?.unit || newItem.unit, unitPrice: product ? String(product.purchasePrice) : newItem.unitPrice }); }} />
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
          <p className="mt-2.5 rounded border border-[#99d5cf] bg-brand-teal-soft px-2.5 py-1.5 text-xs font-bold text-brand-teal-dark">المسودة لا تدخل المخزون أو المستحقات. عند اعتماد الفاتورة، تُضاف كميات الأصناف المطابقة لمنتجات المورد إلى المخزون مرة واحدة فقط.</p>
        </section>
        <div className="grid gap-3 lg:grid-cols-2 print:hidden">
          <section className={voucherSectionClass}>
            <h2 className={voucherSectionTitleClass}>الحالة والمرفقات</h2>
            <label className={voucherLabelClass}>حالة الفاتورة</label>
            <select title="حالة فاتورة الشراء" className={voucherInputClass} value={currentInvoice.status || 'draft'} onChange={e => updateInvoice({ status: e.target.value as PurchaseInvoice['status'] })}>
              <option value="draft">مسودة</option><option value="approved">معتمدة / مستحقة</option>
              {(currentInvoice.status === 'partial' || currentInvoice.status === 'paid') && (
                <option value={currentInvoice.status}>{currentInvoice.status === 'paid' ? 'مدفوعة (من الدفعات)' : 'مدفوعة جزئيًا (من الدفعات)'}</option>
              )}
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
              <div className="flex flex-wrap justify-between gap-x-3 border-b border-slate-200 px-3 py-2 font-extrabold print:py-1"><span>المجموع قبل الضريبة</span><b dir="ltr" className="tabular-nums">{money(subtotal)}</b></div>
              <div className="flex flex-wrap justify-between gap-x-3 border-b border-slate-200 px-3 py-2 font-extrabold print:py-1"><span>ضريبة القيمة المضافة 15%</span><b dir="ltr" className="tabular-nums">{money(tax)}</b></div>
              <div className="flex flex-wrap justify-between gap-x-3 bg-brand-navy px-3 py-2 text-base print:py-1 font-black text-white"><span>الإجمالي شامل الضريبة</span><b dir="ltr" className="tabular-nums">{money(grand)}</b></div>
              <div className="flex flex-wrap justify-between gap-x-3 border-b border-slate-200 px-3 py-2 font-extrabold print:py-1"><span>المدفوع</span><b dir="ltr" className="tabular-nums">{money(paid)}</b></div>
              {paid > grand + 0.005
                ? <div className="flex flex-wrap justify-between gap-x-3 bg-amber-50 px-3 py-2 font-extrabold print:py-1 text-amber-900"><span>⚠ دفع زائد — رصيد دائن لدى المورد</span><b dir="ltr" className="tabular-nums">{money(paid - grand)}</b></div>
                : <div className="flex flex-wrap justify-between gap-x-3 bg-red-50 px-3 py-2 font-extrabold print:py-1 text-red-800"><span>المتبقي للمورد</span><b dir="ltr" className="tabular-nums">{money(Math.max(0, grand - paid))}</b></div>}
            </div>
          </section>
        </div>
        <section className={`${voucherSectionClass} print:border-0 print:p-0`}>
          <h2 className={`${voucherSectionTitleClass} print:hidden`}>معاينة الطباعة</h2>
          {renderPurchaseSheet(preview, invoiceDirty, !printingInvoice && !printingPayment)}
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
      <div className="grid min-w-0 gap-3 [&>*]:min-w-0 print:block">
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button onClick={() => setDetailsInvoice(null)} className={voucherBtnClass}>→ رجوع للمشتريات</button>
          <VoucherBadge tone={statusMeta(inv.status).tone}>{statusMeta(inv.status).label}</VoucherBadge>
          <span className="flex-1" />
          <button disabled={!canApprovePurchases || inv.status === 'draft' || remain <= 0} title={inv.status === 'draft' ? 'اعتمد الفاتورة أولًا' : remain <= 0 ? 'لا متبقي مستحق' : 'تسجيل دفعة'} onClick={() => { setCurrentPayment({ supplierId: inv.supplierId, invoiceId: inv.id, amount: remain, method: 'transfer', date: riyadhDateString() }); setShowPaymentModal(true); }} className={`${voucherBtnNavyClass} w-full sm:w-auto`}><Plus size={15} /> تسجيل دفعة / سند صرف</button>
          <ShareButton elementId="printable-area" fileName={`فاتورة-شراء-${inv.number}`} documentTitle={`فاتورة شراء ${inv.number}`} recipientPhone={supplier?.phone} recipientName={supplier?.name} documentType="invoice" className={voucherBtnClass} />
          <button onClick={() => setPrintingInvoice(inv)} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة / PDF</button>
        </div>
        <div className="print:hidden"><VoucherStats items={[
          { label: 'إجمالي الفاتورة شامل الضريبة', value: money(inv.grandTotal) },
          { label: 'المدفوع بسندات صرف', value: money(paid), tone: 'teal' },
          paid > inv.grandTotal + 0.005
            ? { label: '⚠ دفع زائد — رصيد دائن لدى المورد', value: money(paid - inv.grandTotal), tone: 'red' as const }
            : { label: 'المتبقي للمورد', value: money(remain), tone: 'red' as const },
          { label: 'نسبة السداد', value: `${pct}%` },
        ]} /></div>
        {paid > inv.grandTotal + 0.005 && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-black text-amber-900 print:hidden">
          ⚠ المدفوع ({money(paid)}) يتجاوز إجمالي الفاتورة ({money(inv.grandTotal)}) بمقدار {money(paid - inv.grandTotal)} — رصيد دائن لدى المورد يُسترد أو يُخصم من فاتورة قادمة.
        </p>}
        <div className="h-2 overflow-hidden rounded-full bg-slate-200 print:hidden"><div className="h-full bg-brand-teal" style={{ width: `${pct}%` }} /></div>
        {renderPurchaseSheet(inv, false, !printingInvoice && !printingPayment)}
      </div>
    );
  };

  const renderPayments = () => {
    const monthPrefix = riyadhDateString().slice(0, 7);
    const methodLabel = (method: SupplierPayment['method']) => method === 'cash' ? 'نقدًا' : method === 'check' ? 'شيك' : 'تحويل بنكي';
    const filtered = payments.filter(pay => {
      const q = paymentSearch.trim().toLowerCase();
      const linked = pay.invoiceId ? invoices.find(inv => inv.id === pay.invoiceId) : undefined;
      const hay = `pv-${pay.id.slice(-6)} ${getSupplierName(pay.supplierId)} ${linked?.number || ''} ${pay.referenceNumber || ''} ${pay.notes || ''}`.toLowerCase();
      return (!q || hay.includes(q))
        && (!paymentSupplierFilter || pay.supplierId === paymentSupplierFilter)
        && (!paymentMethodFilter || pay.method === paymentMethodFilter)
        && (!paymentDateFrom || pay.date >= paymentDateFrom) && (!paymentDateTo || pay.date <= paymentDateTo);
    });
    return (
      <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1" />
          <button title={canApprovePurchases ? 'تسجيل دفعة جديدة' : 'تسجيل الدفعات يتطلب صلاحية اعتماد الصرف'} disabled={!canApprovePurchases} onClick={() => { setCurrentPayment({ method: 'transfer', date: riyadhDateString() }); setShowPaymentModal(true); }} className={`${voucherBtnNavyClass} disabled:opacity-40`}><Plus size={15} /> تسجيل دفعة جديدة</button>
        </div>
        <VoucherStats items={[
          { label: 'مدفوعات هذا الشهر', value: money(payments.filter(pay => (pay.date || '').startsWith(monthPrefix)).reduce((sum, pay) => sum + (pay.amount || 0), 0)), tone: 'teal' },
          { label: 'إجمالي المدفوعات', value: money(payments.reduce((sum, pay) => sum + (pay.amount || 0), 0)) },
          { label: 'عدد سندات الصرف', value: String(payments.length) },
          { label: 'دفعات الفترة المعروضة', value: money(filtered.reduce((sum, pay) => sum + (pay.amount || 0), 0)), tone: 'red' },
        ]} />
        <div className={voucherSectionClass}>
          <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1.2fr_1fr_1fr_1fr_auto]">
            <div className="col-span-2 lg:col-span-1"><label className={voucherLabelClass}>بحث</label>
              <input title="بحث المدفوعات" type="text" placeholder="رقم السند، المورد، الفاتورة، المرجع…" value={paymentSearch} onChange={e => setPaymentSearch(e.target.value)} className={voucherInputClass} /></div>
            <div><label className={voucherLabelClass}>المورد</label>
              <select title="تصفية المدفوعات بالمورد" value={paymentSupplierFilter} onChange={e => setPaymentSupplierFilter(e.target.value)} className={voucherInputClass}>
                <option value="">كل الموردين</option>{suppliers.map(sup => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
              </select></div>
            <div><label className={voucherLabelClass}>طريقة الدفع</label>
              <select title="تصفية المدفوعات بطريقة الدفع" value={paymentMethodFilter} onChange={e => setPaymentMethodFilter(e.target.value)} className={voucherInputClass}>
                <option value="">الكل</option><option value="transfer">تحويل بنكي</option><option value="cash">نقدًا</option><option value="check">شيك</option>
              </select></div>
            <div><label className={voucherLabelClass}>من تاريخ</label><input title="مدفوعات من تاريخ" type="date" value={paymentDateFrom} onChange={e => setPaymentDateFrom(e.target.value)} className={voucherInputClass} /></div>
            <div><label className={voucherLabelClass}>إلى تاريخ</label><input title="مدفوعات إلى تاريخ" type="date" value={paymentDateTo} onChange={e => setPaymentDateTo(e.target.value)} className={voucherInputClass} /></div>
            <button onClick={() => { setPaymentSearch(''); setPaymentSupplierFilter(''); setPaymentMethodFilter(''); setPaymentDateFrom(''); setPaymentDateTo(''); }} className={voucherBtnClass}>تصفية</button>
          </div>
        </div>
        <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
          <div className="overflow-x-auto"><table className="w-full min-w-[860px] border-collapse">
            <thead><tr>{['سند الصرف', 'المورد', 'التاريخ', 'المبلغ', 'طريقة الدفع', 'فاتورة الشراء', 'المرجع / ملاحظات', 'إجراءات'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
            <tbody>
              {pageSlice<any>(filtered, listPage).map(pay => {
                const linked = pay.invoiceId ? invoices.find(inv => inv.id === pay.invoiceId) : undefined;
                return <tr key={pay.id} className="hover:bg-[#f4f8f8]">
                  <td className={voucherTdClass}><VoucherBadge tone="in">PV-{pay.id.slice(-6)}</VoucherBadge></td>
                  <td className={`${voucherTdClass} font-bold`}>{getSupplierName(pay.supplierId)}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{pay.date}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums text-red-700`}>{money(pay.amount)}</td>
                  <td className={voucherTdClass}>{methodLabel(pay.method)}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{linked?.number || 'دفعة عامة'}</td>
                  <td className={voucherTdClass}>{pay.referenceNumber || pay.notes || '—'}</td>
                  <td className={voucherTdClass}><button title="طباعة سند الصرف" onClick={() => setPrintingPayment(pay)} className={voucherIconBtnClass}><Printer size={15} /></button></td>
                </tr>;
              })}
              {filtered.length === 0 && <tr><td colSpan={8} className="p-8 text-center font-bold text-slate-400">لا توجد دفعات مطابقة</td></tr>}
            </tbody>
          </table></div>
        <ListPager total={filtered.length} page={listPage} onPage={setListPage} />
        </div>
      </div>
    );
  };

  const renderPurchaseReport = () => {
    const periodInvoices = invoices.filter(i => i.status !== 'draft' && i.date >= reportStartDate && i.date <= reportEndDate);
    const periodPayments = payments.filter(p => p.date >= reportStartDate && p.date <= reportEndDate);
    const totalPurchases = periodInvoices.reduce((sum, i) => sum + (Number(i.grandTotal) || 0), 0);
    const totalTax = periodInvoices.reduce((sum, i) => sum + (Number(i.taxAmount) || 0), 0);
    const totalPaid = periodPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const supplierRows = suppliers.map(supplier => {
      const supplierInvoices = periodInvoices.filter(i => i.supplierId === supplier.id);
      const supplierPayments = periodPayments.filter(p => p.supplierId === supplier.id);
      const invoiced = supplierInvoices.reduce((sum, i) => sum + (Number(i.grandTotal) || 0), 0);
      const paid = supplierPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      return { supplier, invoices: supplierInvoices.length, invoiced, paid, balance: invoiced - paid };
    }).filter(row => row.invoices > 0 || row.paid > 0).sort((a, b) => b.invoiced - a.invoiced);

    return (
      <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
        <div className={`${voucherSectionClass} print:hidden`}>
          <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[1fr_1fr_auto]">
            <div><label className={voucherLabelClass}>من تاريخ</label><input type="date" title="بداية التقرير" value={reportStartDate} onChange={e => setReportStartDate(e.target.value)} className={voucherInputClass} /></div>
            <div><label className={voucherLabelClass}>إلى تاريخ</label><input type="date" title="نهاية التقرير" value={reportEndDate} onChange={e => setReportEndDate(e.target.value)} className={voucherInputClass} /></div>
            <button onClick={() => { void printDocument(); }} className={`${voucherBtnPrimaryClass} col-span-2 lg:col-span-1`}><Printer size={15} /> طباعة التقرير</button>
          </div>
        </div>
        <div className="print-document jf-print-doc overflow-hidden rounded-md border border-slate-300 bg-white print:border-0 print:[&_td]:py-1 print:[&_th]:py-1 print:[&_dt]:py-1 print:[&_dd]:py-1">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
            <div className="flex items-center gap-3">
              {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1 print:h-8" />}
              <div><b className="text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
              <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div></div>
            </div>
            <div className="text-left text-[11px] font-bold text-brand-navy-soft">الفترة<br /><b dir="ltr" className="text-[13px] tabular-nums text-white">{reportStartDate} — {reportEndDate}</b></div>
          </header>
          <div className="p-3.5 print:p-0 print:pt-3">
            <h2 className="m-0 text-center text-[22px] font-black text-brand-navy print:text-[19px]">تقرير المشتريات</h2>
            <div className="mt-3 [&>div]:print:grid-cols-4"><VoucherStats items={[
              { label: 'إجمالي المشتريات شامل الضريبة', value: money(totalPurchases), tone: 'teal' },
              { label: 'ضريبة مشتريات الفترة 15%', value: money(totalTax) },
              { label: 'المدفوع خلال الفترة', value: money(totalPaid) },
              { label: 'صافي حركة الفترة', value: money(Math.abs(totalPurchases - totalPaid)), tone: totalPurchases - totalPaid > 0 ? 'red' : 'teal' },
            ]} /></div>
            <div className="mt-3 overflow-x-auto print:overflow-visible"><table className="w-full min-w-[720px] border-collapse print:min-w-0 print:table-fixed">
              <colgroup><col style={{ width: '5%' }} /><col style={{ width: '31%' }} /><col style={{ width: '13%' }} /><col style={{ width: '19%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /></colgroup>
              <thead><tr>{['#', 'المورد', 'عدد الفواتير', 'المشتريات شامل الضريبة', 'المدفوع', 'الرصيد'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
              <tbody>
                {supplierRows.map((row, idx) => <tr key={row.supplier.id} className="hover:bg-[#f4f8f8]">
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{idx + 1}</td>
                  <td className={`${voucherTdClass} font-bold`}>{row.supplier.name}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{row.invoices}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{money(row.invoiced)}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums text-brand-teal-dark`}>{money(row.paid)}</td>
                  <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums ${row.balance > 0 ? 'text-red-700' : 'text-brand-teal-dark'}`}>{money(Math.abs(row.balance))} <span className="text-[11px]">{row.balance > 0 ? '(مستحق)' : row.balance < 0 ? '(زائد)' : ''}</span></td>
                </tr>)}
                {supplierRows.length === 0 && <tr><td colSpan={6} className="p-8 text-center font-bold text-slate-400">لا توجد حركات مشتريات في الفترة</td></tr>}
              </tbody>
              <tfoot><tr className="bg-slate-100 font-black">
                <td colSpan={3} className={voucherTdClass}>الإجمالي</td>
                <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(totalPurchases)}</td>
                <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(totalPaid)}</td>
                <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(Math.abs(totalPurchases - totalPaid))} <span className="text-[11px]">{totalPurchases - totalPaid > 0 ? '(مستحق)' : totalPurchases - totalPaid < 0 ? '(زائد)' : ''}</span></td>
              </tr></tfoot>
            </table></div>
            <div className="jf-keep">
              {config.stamp && <img src={config.stamp} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-[64px] print:w-[64px]" />}
              <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 print:mt-6">
                {['إعداد المحاسب', 'اعتماد المدير المالي', 'اعتماد المدير العام'].map(x => <div key={x} className="border-t border-slate-400 pt-1.5">{x}</div>)}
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

  const renderStatement = () => {
    const supplier = suppliers.find(sup => sup.id === statementSupplierId);
    const supplierInvoices = invoices.filter(inv => inv.supplierId === statementSupplierId && inv.status !== 'draft');
    const supplierPayments = payments.filter(pay => pay.supplierId === statementSupplierId);
    const totalInvoices = supplierInvoices.reduce((sum, inv) => sum + inv.grandTotal, 0);
    const totalPaid = supplierPayments.reduce((sum, pay) => sum + pay.amount, 0);
    const balance = totalInvoices - totalPaid;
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
    let running = 0;
    const txWithBalance = allTransactions.map(tx => {
      running += tx.debit - tx.credit;
      return { ...tx, balance: running };
    });

    return (
      <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
        <div className={`${voucherSectionClass} print:hidden`}>
          <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto]">
            <div><label className={voucherLabelClass}>المورد</label>
              <select title="اختر المورد لعرض كشف حسابه" value={statementSupplierId} onChange={e => setStatementSupplierId(e.target.value)} className={voucherInputClass}>
                <option value="">-- اختر مورداً --</option>
                {suppliers.map(sup => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
              </select></div>
            {statementSupplierId && supplier && (
              <button onClick={() => { void printDocument(); }} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة الكشف</button>
            )}
          </div>
        </div>

        {statementSupplierId && supplier ? (
          <>
            <div className="print:hidden"><VoucherStats items={[
              { label: 'إجمالي المشتريات شامل الضريبة', value: money(totalInvoices), tone: 'teal' },
              { label: 'إجمالي المدفوعات', value: money(totalPaid) },
              { label: balance > 0 ? 'الرصيد المستحق للمورد' : 'دفع زائد', value: money(Math.abs(balance)), tone: balance > 0 ? 'red' : 'teal' },
              { label: 'عدد الحركات', value: String(txWithBalance.length) },
            ]} /></div>
            <div id="supplier-statement-print" className="print-document jf-print-doc overflow-hidden rounded-md border border-slate-300 bg-white print:border-0 print:[&_td]:py-1 print:[&_th]:py-1 print:[&_dt]:py-1 print:[&_dd]:py-1">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
                <div className="flex items-center gap-3">
                  {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1 print:h-8" />}
                  <div><b className="text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
                  <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div></div>
                </div>
                <div className="text-left text-[11px] font-bold text-brand-navy-soft">تاريخ الطباعة<br /><b dir="ltr" className="text-[13px] tabular-nums text-white">{new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Riyadh' })}</b></div>
              </header>
              <div className="p-3.5 print:p-0 print:pt-3">
                <h2 className="m-0 text-center text-[22px] font-black text-brand-navy print:text-[19px]">كشف حساب مورد</h2>
                <dl className="m-0 mb-3 mt-3 overflow-hidden rounded border border-slate-300">
                  {[['المورد', supplier.name],
                    ...(supplier.phone ? [['الهاتف', supplier.phone] as [string, string]] : []),
                    ...(supplier.vatNumber ? [['الرقم الضريبي', supplier.vatNumber] as [string, string]] : []),
                  ].map(([label, value]) => (
                    <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr]">
                      <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt><dd className="m-0 break-words px-3 py-2 font-bold">{value}</dd>
                    </div>))}
                </dl>
                <div className="overflow-x-auto print:overflow-visible"><table className="w-full min-w-[720px] border-collapse print:min-w-0 print:table-fixed">
                  <colgroup><col style={{ width: '5%' }} /><col style={{ width: '12%' }} /><col style={{ width: '16%' }} /><col style={{ width: '23%' }} /><col style={{ width: '13%' }} /><col style={{ width: '13%' }} /><col style={{ width: '17%' }} /></colgroup>
                  <thead><tr>{['#', 'التاريخ', 'المرجع', 'البيان', 'مدين (عليه)', 'دائن (له)', 'الرصيد'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
                  <tbody>
                    {txWithBalance.map((tx, idx) => (
                      <tr key={idx} className="hover:bg-[#f4f8f8]">
                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{idx + 1}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{tx.date}</td>
                        <td className={voucherTdClass}><VoucherBadge tone={tx.type === 'invoice' ? 'draft' : 'in'}>{tx.ref}</VoucherBadge></td>
                        <td className={`${voucherTdClass} whitespace-normal`}>{tx.desc}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums text-red-700`}>{tx.debit > 0 ? money(tx.debit) : '—'}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums text-brand-teal-dark`}>{tx.credit > 0 ? money(tx.credit) : '—'}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums ${tx.balance > 0 ? 'text-red-700' : 'text-brand-teal-dark'}`}>{money(Math.abs(tx.balance))} <span className="text-[11px]">{tx.balance > 0 ? '(مستحق)' : tx.balance < 0 ? '(زائد)' : ''}</span></td>
                      </tr>
                    ))}
                    {txWithBalance.length === 0 && <tr><td colSpan={7} className="p-8 text-center font-bold text-slate-400">لا توجد حركات مسجلة</td></tr>}
                  </tbody>
                  <tfoot><tr className="bg-slate-100 font-black">
                    <td colSpan={4} className={voucherTdClass}>الإجمالي</td>
                    <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(totalInvoices)}</td>
                    <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(totalPaid)}</td>
                    <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums ${balance > 0 ? 'text-red-700' : 'text-brand-teal-dark'}`}>{money(Math.abs(balance))} {balance > 0 ? '(مستحق)' : '(زائد)'}</td>
                  </tr></tfoot>
                </table></div>
                <div className="jf-keep">
                  <div className={`mt-4 rounded border px-3.5 py-3 text-center ${balance > 0 ? 'border-red-300 bg-red-50' : 'border-brand-teal bg-brand-teal-soft'}`}>
                    <span className="text-xs font-black text-slate-600">{balance > 0 ? 'الرصيد الختامي المستحق للمورد' : balance < 0 ? 'الرصيد الختامي الزائد (دفعات مقدمة)' : 'الحساب مسدد'}</span>
                    <b dir="ltr" className={`block text-2xl font-black tabular-nums ${balance > 0 ? 'text-red-800' : 'text-brand-teal-dark'}`}>{money(Math.abs(balance))}</b>
                  </div>
                  {config.stamp && <img src={config.stamp} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-[64px] print:w-[64px]" />}
                  <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 print:mt-6">
                    {['المحاسب', 'المدير المالي', 'المدير العام'].map(x => <div key={x} className="border-t border-slate-400 pt-1.5">{x}</div>)}
                  </div>
                  {(config.contactPhone || config.contactEmail || config.website || config.footerText) && (
                    <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500 print:mt-4">
                      <span className="break-words">{config.footerText}</span>
                      <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
                    </footer>
                  )}
                </div>
                <div className="mt-4 flex justify-end print:hidden">
                  <button onClick={() => { void printDocument(); }} className={voucherBtnPrimaryClass}><Printer size={15} /> طباعة كشف الحساب</button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="rounded-md border border-slate-300 bg-white p-12 text-center font-bold text-slate-400">اختر مورداً من القائمة أعلاه لعرض كشف حسابه</div>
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
    <div dir="rtl" style={voucherFontStyle} className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
      <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
        <h1 className="m-0 text-[15px] font-black text-brand-navy">{showInvoiceEditor ? (currentInvoice.id ? 'تعديل فاتورة شراء' : 'فاتورة شراء جديدة') : detailsInvoice ? 'تفاصيل فاتورة شراء' : 'المشتريات'}</h1>
        <div className="hidden max-w-[420px] flex-1 sm:block">
          <input title="بحث المشتريات" type="text" placeholder="بحث برقم الفاتورة أو المورد أو الصنف…" value={invoiceSearch} onChange={e => setInvoiceSearch(e.target.value)} className={voucherInputClass} />
        </div>
        <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
          <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-teal font-black text-white">{currentUser?.name?.trim().charAt(0) || 'م'}</span>
          <span className="hidden sm:inline">{currentUser?.name || 'المستخدم'}</span>
        </div>
      </header>
      {!canEditPurchases && <p role="status" className="mx-3 mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">صلاحيتك في المشتريات للعرض فقط؛ الإنشاء والاعتماد والدفع والحذف تتطلب صلاحيات إجراءات.</p>}
      <div className={`mx-auto grid w-full min-w-0 max-w-[1400px] gap-3 p-3 pb-20 [&>*]:min-w-0 sm:pb-3 print:max-w-none print:p-0 ${(printingInvoice || printingPayment) ? 'print:hidden' : ''}`}>
        {!reportOnly && !showInvoiceEditor && !detailsInvoice && (
          <div className="no-print hidden flex-wrap gap-1.5 sm:flex">
            {purchaseTabs.map(tab => (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)} className={`min-h-10 rounded border px-3.5 py-1.5 font-extrabold transition sm:min-h-8 ${activeTab === tab.id ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>{tab.label}</button>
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
      {!reportOnly && showMoreTabs && (
        <div className="no-print fixed inset-x-0 bottom-12 z-30 grid grid-cols-2 border-t border-slate-300 bg-white sm:hidden">
          {purchaseTabs.slice(4).map(tab => (
            <button key={tab.id} onClick={() => { setShowInvoiceEditor(false); setDetailsInvoice(null); setActiveTab(tab.id); setShowMoreTabs(false); }} className={`min-h-11 px-2 py-3 text-[13px] font-extrabold ${activeTab === tab.id && !showInvoiceEditor && !detailsInvoice ? 'bg-[#e0f2f1] text-brand-teal-dark' : 'text-brand-navy'}`}>{tab.label}</button>
          ))}
        </div>
      )}
      {!reportOnly && <nav aria-label="تنقل المشتريات" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
        {purchaseTabs.slice(0, 4).map(tab => (
          <button key={tab.id} onClick={() => { setShowInvoiceEditor(false); setDetailsInvoice(null); setActiveTab(tab.id); setShowMoreTabs(false); }} className={`min-h-12 flex-1 px-1 py-3 text-xs font-extrabold ${activeTab === tab.id && !showInvoiceEditor && !detailsInvoice ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>{tab.label}</button>
        ))}
        <button aria-expanded={showMoreTabs} onClick={() => setShowMoreTabs(v => !v)} className={`min-h-12 flex-1 px-1 py-3 text-xs font-extrabold ${(activeTab === 'statement' || activeTab === 'reports') && !showInvoiceEditor && !detailsInvoice ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>المزيد</button>
      </nav>}

      {/* Modals */}
      {/* Supplier Modal */}
      {showSupplierModal && (
        <div className="no-print fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md border border-slate-300 bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-base font-black text-brand-navy">بيانات المورد</h3>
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
        <div className="no-print fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md border border-slate-300 bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-base font-black text-brand-navy">بيانات المنتج</h3>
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
        <div className="no-print fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md border border-slate-300 bg-white p-4 shadow-xl">
            <h3 className="mb-3 text-base font-black text-brand-navy">تسجيل دفعة لمورد</h3>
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
                      .filter(inv => inv.supplierId === currentPayment.supplierId && purchaseDueAmount(inv, payments) > 0)
                      .map(inv => {
                        const remaining = purchaseDueAmount(inv, payments);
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
                <input type="number" min="0" step="0.01" title="مبلغ الدفعة" placeholder="0.00" className={voucherInputClass} value={currentPayment.amount || ''} onChange={e => setCurrentPayment({ ...currentPayment, amount: parseFloat(e.target.value) })} />
                {(() => { const inv = currentPayment.invoiceId ? invoices.find(i => i.id === currentPayment.invoiceId) : undefined;
                  if (!inv) return null;
                  const check = validateSupplierPayment({ amount: Number(currentPayment.amount) || 0, invoice: inv, payments, exceptPaymentId: currentPayment.id || '' });
                  return <p role={check.ok ? undefined : 'alert'} className={`mt-1 text-[11px] font-black ${check.ok ? 'text-slate-500' : 'text-red-700'}`}>
                    متبقي الفاتورة {money(check.due || 0)}{check.ok ? '' : ` — ⚠ المبلغ يتجاوزه بمقدار ${money(check.overBy)} ولن يُحفظ؛ سجّل الفائض دفعة عامة دون ربط بفاتورة.`}
                  </p>; })()}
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
                <label className={voucherLabelClass}>حساب الصرف (دفتر البنك والصندوق)</label>
                <select title="حساب صرف دفعة المورد" className={voucherInputClass} value={currentPayment.bankAccountId || ''} onChange={e => setCurrentPayment({ ...currentPayment, bankAccountId: e.target.value || undefined })}>
                  <option value="">غير مرتبط بحساب</option>
                  {(ledgerAccounts || []).filter((a: any) => a.status !== 'archived').map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                {(!ledgerAccounts || ledgerAccounts.length === 0) && <p className="mt-1 text-[11px] font-bold text-amber-700">لا حسابات بعد؛ أضفها من لوحة المدير قسم البنك والصندوق حتى تنقص السيولة بالدفعة.</p>}
              </div>
              <div>
                <label className={voucherLabelClass}>ملاحظات / مرجع</label>
                <input type="text" title="ملاحظات أو رقم مرجعي" placeholder="رقم العملية أو ملاحظة" className={voucherInputClass} value={currentPayment.notes || ''} onChange={e => setCurrentPayment({ ...currentPayment, notes: e.target.value })} />
              </div>

            </div>
            <div className="flex justify-end gap-2 mt-6">
              <button onClick={() => setShowPaymentModal(false)} className={voucherBtnClass}>إلغاء</button>
              <button onClick={handleSavePayment} disabled={Boolean(currentPayment.invoiceId) && !validateSupplierPayment({ amount: Number(currentPayment.amount) || 0, invoice: invoices.find(i => i.id === currentPayment.invoiceId), payments, exceptPaymentId: currentPayment.id || '' }).ok} className={`${voucherBtnPrimaryClass} disabled:opacity-40`}>حفظ الدفعة</button>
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
