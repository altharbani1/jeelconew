import React, { useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Banknote, Briefcase, Check, FileText, Landmark,
  Package, ScrollText, ShoppingBag, TrendingUp, Users, Wallet, X,
} from 'lucide-react';
import { SystemView } from '../types';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { usePurchase } from '../contexts/PurchaseContext.tsx';
import { useInventory } from '../contexts/InventoryContext.tsx';
import { useHR } from '../contexts/HRContext.tsx';
import { useSubcontract } from '../contexts/SubcontractContext.tsx';
import { useManager } from '../contexts/ManagerContext.tsx';
import { computeProjectFinance } from '../lib/projectFinance.mjs';
import { displayQuoteStatus } from '../lib/quotes.mjs';
import { resolveProjectContract } from '../lib/consistency.mjs';
import {
  BANK_ACCOUNTS_COLLECTION, APPROVALS_COLLECTION, APPROVAL_SETTINGS_COLLECTION,
  approvalLimitFor, buildApprovalRecord, canApproveAmount, collectPendingApprovals,
  computeBankLedger, computeExpectedCashFlow, computePayables, computeReceivables,
  endOfServiceSummary, inPeriod, inventoryStock, latePhases, managerMoney,
  monthlyCashSeries, periodRange, unwrapRecord,
} from '../lib/managerDashboard.mjs';
import { fmtMoney, ProgressBar, statusLabels } from './projects/projectUi.tsx';
import {
  ACCOUNTING_PERIODS_COLLECTION, approvalDecisionCheck, approvePurchaseWithStock,
  friendlyError, validateClaimTransition,
} from '../lib/governance.mjs';
import {
  voucherBtnClass, voucherBtnPrimaryClass, voucherFontStyle, voucherInputClass,
  voucherLabelClass, voucherSectionClass, voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from './VoucherPrint.tsx';
import { ChangeRequestInbox } from './ChangeRequests.tsx';

type Period = 'today' | 'month' | 'quarter' | 'year';
const periodLabels: Record<Period, string> = {
  today: 'اليوم', month: 'الشهر', quarter: 'الربع', year: 'السنة',
};
const money = (value: unknown) => `${fmtMoney(value)} ر.س`;
const unwrapAll = (rows: any[]) => (rows || []).map(unwrapRecord);

export const ManagerDashboard: React.FC<{ setView?: (view: SystemView) => void }> = ({ setView }) => {
  const { currentUser, hasPermission } = useAuth();
  const { quotes, invoices, receipts, taxNotes, saveSalesRecord } = useSales();
  const { projects, phases, contracts, expenses, claims, documents, saveProjectRecord } = useProject();
  const { purchaseInvoices, supplierPayments, savePurchaseRecord } = usePurchase();
  const { supplierProducts, inventoryTransactions, saveInventoryRecord } = useInventory();
  const {
    hrEmployees, hrPayrolls, hrEmployeePayments, hrLeaves, hrCommissions, hrAttendance,
    saveHRRecord, resolveHRLeave, decideHRPayroll,
  } = useHR();
  const { subcontracts, vouchers: subcontractVouchers, approvePayment, setArchive } = useSubcontract();
  const {
    bankAccounts, approvals, approvalSettings, accountingPeriods, saveManagerRecord,
  } = useManager();

  const [period, setPeriod] = useState<Period>('month');
  const [message, setMessage] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [rejecting, setRejecting] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [accountForm, setAccountForm] = useState<any>(null);
  const [limitsForm, setLimitsForm] = useState<any>(null);
  const [periodForm, setPeriodForm] = useState<any>(null);

  // Business day in Asia/Riyadh, not UTC (00:00-03:00 Riyadh is still
  // yesterday in UTC).
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const range = periodRange(period, today);
  const settings = useMemo(
    () => unwrapAll(approvalSettings).find((row: any) => row.id === 'default') || {},
    [approvalSettings],
  );

  const data = useMemo(() => {
    const invoiceRows = unwrapAll(invoices);
    const receiptRows = unwrapAll(receipts);
    const claimRows = unwrapAll(claims);
    const contractRows = unwrapAll(contracts).map((row: any) => row.data || row);
    const projectRows = unwrapAll(projects);
    const phaseRows = unwrapAll(phases);
    const expenseRows = unwrapAll(expenses);
    const purchaseRows = unwrapAll(purchaseInvoices);
    const payrollRows = unwrapAll(hrPayrolls);
    const employeeRows = unwrapAll(hrEmployees).map((employee: any) => ({
      ...employee, name: employee.name || employee.fullName || employee.employeeName || 'موظف',
    }));

    const ledger = computeBankLedger({
      accounts: bankAccounts, receipts: receiptRows, expenses: expenseRows,
      supplierPayments, employeePayments: hrEmployeePayments, subcontracts, subcontractVouchers,
    }, today);
    const receivables = computeReceivables({ invoices: invoiceRows, claims: claimRows, taxNotes }, today);
    // Actual supplier payments decide purchase dues (A-09), so they are
    // passed to payables and cash flow, not just the bank ledger.
    const payables = computePayables({
      purchaseInvoices: purchaseRows, payrolls: payrollRows, subcontracts,
      supplierPayments,
    });
    const expected = computeExpectedCashFlow({
      invoices: invoiceRows, claims: claimRows, taxNotes, purchaseInvoices: purchaseRows,
      payrolls: payrollRows, subcontracts, supplierPayments,
    }, today, 30);
    const collectedPeriod = managerMoney(receiptRows
      .filter((row: any) => inPeriod(row.date, range))
      .reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0));
    const pending = collectPendingApprovals({
      purchaseInvoices: purchaseRows, contracts: contractRows, quotes,
      claims: claimRows, payrolls: payrollRows, leaves: hrLeaves,
      commissions: hrCommissions, approvals, subcontracts,
    });
    const stock = inventoryStock({ products: supplierProducts, transactions: inventoryTransactions });
    const eos = endOfServiceSummary(employeeRows, today);
    const late = latePhases(phaseRows, projectRows, today);
    const series = monthlyCashSeries({
      receipts: receiptRows, expenses: expenseRows,
      supplierPayments, employeePayments: hrEmployeePayments, subcontracts, subcontractVouchers,
    }, today, 6);

    const projectRowsFinance = projectRows
      .filter((project: any) => project.status !== 'completed' && project.status !== 'cancelled')
      .map((project: any) => {
        // Same full inputs as the project screen (A-03): tax notes,
        // actual supplier payments and all projects (shared-contract
        // claims must not double across projects).
        const finance = computeProjectFinance({
          project,
          contract: resolveProjectContract(project, contractRows).contract || undefined,
          claims: claimRows, invoices: invoiceRows, receipts: receiptRows,
          purchases: purchaseRows, subcontracts, expenses: expenseRows, inventoryTransactions,
          taxNotes, supplierPayments, allProjects: projectRows,
        });
        const nextPhase = phaseRows
          .filter((phase: any) => phase.projectId === project.id
            && !['completed', 'cancelled'].includes(phase.status))
          .sort((a: any, b: any) => String(a.endDate || '').localeCompare(String(b.endDate || '')))[0];
        return { project, finance, nextPhase };
      })
      .sort((a: any, b: any) => Number((b.finance.margin ?? 0) < 0) - Number((a.finance.margin ?? 0) < 0));

    // Derived status: expired drafts/sent and converted quotes are not
    // open (package C), matching the quotes screen counters.
    const openQuotes = unwrapAll(quotes).filter((quote: any) =>
      ['draft', 'sent'].includes(displayQuoteStatus(
        quote.details || quote, invoiceRows, contracts, quote.id, today)));
    const decidedQuotes = unwrapAll(quotes).filter((quote: any) =>
      ['accepted', 'rejected'].includes((quote.details || quote).status || quote.status));
    const acceptedQuotes = decidedQuotes.filter((quote: any) =>
      ((quote.details || quote).status || quote.status) === 'accepted');
    const activeContracts = contractRows.filter((contract: any) =>
      ['approved', 'active'].includes(contract.status || 'draft'));
    const expiringContracts = activeContracts.filter((contract: any) => {
      const end = contract.expectedDeliveryDate || contract.endDate;
      return end && String(end).slice(0, 10) >= today
        && String(end).slice(0, 10) <= new Date(Date.parse(`${today}T00:00:00Z`) + 60 * 86400000)
          .toISOString().slice(0, 10);
    });
    const expiringDocuments = unwrapAll(documents).filter((doc: any) => {
      if (!doc.expiryDate) return false;
      const expiry = String(doc.expiryDate).slice(0, 10);
      return expiry <= new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 86400000)
        .toISOString().slice(0, 10);
    }).sort((a: any, b: any) => String(a.expiryDate).localeCompare(String(b.expiryDate)));
    const leavesToday = unwrapAll(hrLeaves).filter((leave: any) =>
      leave.status === 'approved' && String(leave.startDate).slice(0, 10) <= today
      && String(leave.endDate).slice(0, 10) >= today);
    const absenceThisMonth = unwrapAll(hrAttendance)
      .filter((row: any) => row.month === today.slice(0, 7))
      .reduce((sum: number, row: any) => sum + (Number(row.absenceDays) || 0), 0);
    const purchasesPeriod = managerMoney(purchaseRows
      .filter((row: any) => row.status !== 'draft' && inPeriod(row.date, range))
      .reduce((sum: number, row: any) => sum + (Number(row.grandTotal) || 0), 0));

    return {
      ledger, receivables, payables, expected, collectedPeriod, pending, stock, eos,
      late, series, projectRowsFinance, openQuotes, acceptedQuotes, decidedQuotes,
      activeContracts, expiringContracts, expiringDocuments, leavesToday,
      absenceThisMonth, purchasesPeriod, employeeRows, payrollRows,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices, receipts, claims, contracts, projects, phases, expenses, purchaseInvoices,
    supplierPayments, hrPayrolls, hrEmployees, hrEmployeePayments, hrLeaves, hrCommissions,
    hrAttendance, subcontracts, bankAccounts, approvals, quotes, documents,
    supplierProducts, inventoryTransactions, period, taxNotes]);

  const canOpen = (view: SystemView) => {
    const permissions: Partial<Record<SystemView, string>> = {
      quotes: 'view_quotes', invoices: 'view_invoices', receipts: 'view_receipts',
      expenses: 'view_expenses', claims: 'view_claims', contracts: 'view_contracts',
      purchases: 'view_purchases', projects: 'view_projects', hr: 'view_hr',
      inventory: 'view_inventory', documents: 'view_documents', subcontracts: 'view_subcontracts',
    };
    const permission = permissions[view];
    return !permission || hasPermission(permission as never);
  };
  const go = (view: SystemView) => { if (canOpen(view)) setView?.(view); };
  const openProject = (projectId: string) => {
    if (!canOpen('projects')) return;
    localStorage.setItem('jilco_nav_project_id', projectId);
    setView?.('projects');
  };

  // The inbox decision must move the document itself, not only write a
  // register row: purchase approval stocks inventory, payroll approval
  // pays, a subcontract certificate advances its approval stage, etc.
  // The transition runs first; the register row (with the document
  // fingerprint) is written after, so a failed transition never hides
  // the item and a later edit brings it back.
  const executeTransition = async (
    item: any, decision: 'approved' | 'rejected', reason: string,
  ): Promise<string> => {
    const now = new Date().toISOString();
    const actor = { approvedBy: currentUser?.id || '', approvedByName: currentUser?.name || '' };
    const rejectStamp = {
      rejectedAt: now, rejectedBy: currentUser?.id || '',
      rejectedByName: currentUser?.name || '', rejectionReason: reason,
    };
    const mustSave = async (saved: Promise<boolean> | boolean, what: string) => {
      if (!await saved) throw new Error(`تعذر ${what}. لم يُسجل القرار.`);
    };

    if (item.documentType === 'purchase_invoice') {
      const invoice = unwrapAll(purchaseInvoices).find((row: any) => row.id === item.documentId);
      if (!invoice) throw new Error('فاتورة الشراء غير موجودة. حدّث الصفحة.');
      if (decision === 'rejected') {
        await mustSave(savePurchaseRecord('jilco_purchase_invoices', invoice.id,
          { ...invoice, status: 'rejected', ...rejectStamp }), 'رفض فاتورة الشراء');
        return 'رُفضت فاتورة الشراء ولم تدخل المخزون أو المستحقات.';
      }
      // A-02: one shared approval path with the purchase screen —
      // identity/part-number matching, stock snapshot + sync keys,
      // stock written before the invoice is flagged approved.
      const result = await approvePurchaseWithStock({
        invoice, products: unwrapAll(supplierProducts),
        inventoryTransactions: unwrapAll(inventoryTransactions),
        savePurchaseRecord, saveInventoryRecord,
        actor: { id: currentUser?.id || '', name: currentUser?.name || '' },
        now, today,
      });
      return result.alreadyStocked
        ? 'اعتُمدت فاتورة الشراء (المخزون كان مضافًا مسبقًا).'
        : `اعتُمدت فاتورة الشراء وأُدخلت ${result.stocked} أصناف مطابقة إلى المخزون.`;
    }

    if (item.documentType === 'claim') {
      const claim = unwrapAll(claims).find((row: any) => row.id === item.documentId);
      if (!claim) throw new Error('المطالبة غير موجودة. حدّث الصفحة.');
      const transitionError = validateClaimTransition(claim.status || 'pending',
        decision === 'approved' ? 'approved' : 'rejected');
      if (transitionError) throw new Error(transitionError);
      await mustSave(saveProjectRecord('jilco_claims_archive', claim.id, decision === 'approved'
        ? { ...claim, status: 'approved', approvedAt: now, ...actor }
        : { ...claim, status: 'rejected', ...rejectStamp }), 'تحديث المطالبة');
      return decision === 'approved' ? 'اعتُمدت المطالبة وأصبحت مستحقة.' : 'رُفضت المطالبة وخرجت من المستحقات.';
    }

    if (item.documentType === 'payroll') {
      const ids: string[] = item.meta?.recordIds || [];
      const records = unwrapAll(hrPayrolls).filter((row: any) => ids.includes(row.id));
      if (!records.length) throw new Error('سجلات المسير غير موجودة. حدّث الصفحة.');
      // A-12: approval is not payment, and payroll rows are written
      // only through the HR RPC (direct saves are guard-blocked).
      const result = await decideHRPayroll(records.map((r: any) => r.id), decision, reason);
      if (!result.success) throw new Error(result.error || 'تعذر تحديث المسير. لم يُسجل القرار.');
      return decision === 'approved'
        ? 'اعتُمد المسير وأصبح مستحقًا؛ اصرفه من شاشة الموارد البشرية.'
        : 'رُفض المسير ولم يُصرف منه شيء.';
    }

    if (item.documentType === 'subcontract_certificate') {
      const contract = unwrapAll(subcontracts).find((row: any) => row.id === item.meta?.subcontractId);
      const payment = (contract?.payments || []).find((row: any) => row.id === item.documentId);
      if (!payment) throw new Error('مستخلص الباطن غير موجود. حدّث الصفحة.');
      if (decision === 'rejected') {
        // No reject action exists server-side; archiving removes it from
        // pending/payables reversibly, with the reason in the register.
        if (!await setArchive('certificate', payment.id, true)) {
          throw new Error('تعذر رفض المستخلص. لم يُسجل القرار.');
        }
        return 'رُفض مستخلص الباطن وأُرشف (قابل للاسترجاع من عقود الباطن).';
      }
      if (!await approvePayment(payment)) {
        throw new Error('تعذر اعتماد مستخلص الباطن. لم يُسجل القرار.');
      }
      return item.meta?.stage === 'finance'
        ? 'اعتُمد مستخلص الباطن ماليًا وأصبح مستحقًا للصرف.'
        : 'اعتُمد مستخلص الباطن هندسيًا وبانتظار الاعتماد المالي.';
    }

    if (item.documentType === 'contract') {
      const wrapped = (contracts || []).find((row: any) =>
        (row?.data?.id || row?.id) === item.documentId);
      if (!wrapped) throw new Error('العقد غير موجود. حدّث الصفحة.');
      const data = wrapped.data || wrapped;
      const nextData = decision === 'approved'
        ? { ...data, status: 'approved', approvedAt: now }
        : { ...data, status: 'cancelled', cancelledReason: reason, ...rejectStamp };
      await mustSave(saveProjectRecord('jilco_contracts_archive', item.documentId,
        wrapped.data ? { ...wrapped, data: nextData } : nextData), 'تحديث العقد');
      return decision === 'approved' ? 'اعتُمد العقد.' : 'رُفض العقد وأُلغي مع السبب.';
    }

    if (item.documentType === 'quote_discount') {
      const quote = unwrapAll(quotes).find((row: any) => row.id === item.documentId);
      if (!quote) throw new Error('عرض السعر غير موجود. حدّث الصفحة.');
      const details = quote.details || quote;
      const nextQuote = decision === 'approved'
        ? {
          ...quote,
          details: {
            ...details, discountApproved: true,
            discountApprovedAt: now, discountApprovedBy: currentUser?.name || '',
          },
        }
        : {
          ...quote,
          details: { ...details, discountAmount: 0, discountApproved: false },
          items: (quote.items || []).map((line: any) => ({
            ...line, discount: 0,
            total: Math.round((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0) * 100) / 100,
          })),
        };
      await mustSave(saveSalesRecord('jilco_quotes_archive', quote.id, nextQuote), 'تحديث عرض السعر');
      return decision === 'approved'
        ? 'اعتُمد خصم عرض السعر.'
        : 'رُفض الخصم وأُزيل من بنود العرض.';
    }

    if (item.documentType === 'leave') {
      const result = await resolveHRLeave(item.documentId, decision);
      if (!result.success) throw new Error(result.error || 'تعذر تحديث طلب الإجازة. لم يُسجل القرار.');
      return decision === 'approved' ? 'اعتُمدت الإجازة.' : 'رُفضت الإجازة.';
    }

    if (item.documentType === 'commission') {
      const commission = unwrapAll(hrCommissions).find((row: any) => row.id === item.documentId);
      if (!commission) throw new Error('العمولة غير موجودة. حدّث الصفحة.');
      await mustSave(saveHRRecord('jilco_hr_commissions', commission.id, decision === 'approved'
        ? { ...commission, status: 'approved', approvedAt: now, ...actor }
        : { ...commission, status: 'rejected', ...rejectStamp }), 'تحديث العمولة');
      return decision === 'approved' ? 'اعتُمدت العمولة.' : 'رُفضت العمولة.';
    }

    throw new Error('نوع مستند غير معروف في صندوق الاعتمادات.');
  };

  const decide = async (item: any, decision: 'approved' | 'rejected', reason = '') => {
    if (!currentUser) return;
    const decisionError = approvalDecisionCheck({
      role: currentUser.role, amount: item.amount, settings,
      actorId: currentUser.id, createdBy: item.requestedById || '',
      canApproveAmount,
    });
    if (decisionError) { setMessage(decisionError); return; }
    setBusyKey(item.key); setMessage('');
    try {
      const outcome = await executeTransition(item, decision, reason);
      const record = buildApprovalRecord(item, decision, {
        id: currentUser.id, name: currentUser.name, role: currentUser.role,
      }, reason);
      const saved = await saveManagerRecord(APPROVALS_COLLECTION, record.id, record);
      setMessage(saved ? outcome
        : `${outcome} لكن تعذر حفظ سجل القرار في سجل الاعتمادات.`);
      setRejecting(null); setRejectReason('');
    } catch (error: any) {
      setMessage(friendlyError(error, 'تعذر تنفيذ القرار.'));
    } finally {
      setBusyKey('');
    }
  };

  const savePeriod = async (record: any) => {
    if (!['admin', 'manager'].includes(currentUser?.role || '')) {
      setMessage('إدارة الفترات المحاسبية للمدير فقط.'); return;
    }
    const saved = await saveManagerRecord(ACCOUNTING_PERIODS_COLLECTION, record.id, record);
    setMessage(saved ? 'حُفظت الفترة المحاسبية.' : 'تعذر حفظ الفترة المحاسبية.');
    if (saved) setPeriodForm(null);
  };

  const saveAccount = async () => {
    if (!accountForm?.name?.trim()) { setMessage('اسم الحساب إلزامي.'); return; }
    const record = {
      id: accountForm.id || `ACC-${Date.now()}`,
      name: accountForm.name.trim(),
      type: accountForm.type || 'bank',
      bankName: accountForm.bankName || '',
      accountNumber: accountForm.accountNumber || '',
      iban: accountForm.iban || '',
      openingBalance: Number(accountForm.openingBalance) || 0,
      openingDate: accountForm.openingDate || today,
      status: accountForm.status || 'active',
      createdAt: accountForm.createdAt || new Date().toISOString(),
    };
    const saved = await saveManagerRecord(BANK_ACCOUNTS_COLLECTION, record.id, record);
    setMessage(saved ? `حُفظ حساب «${record.name}». اربط سندات القبض والصرف به من شاشات السندات.`
      : 'تعذر حفظ الحساب. أعد المحاولة.');
    if (saved) setAccountForm(null);
  };

  const saveLimits = async () => {
    if (currentUser?.role !== 'admin') {
      setMessage('ضبط حدود الاعتماد للمدير العام (admin) فقط.');
      return;
    }
    const record = {
      id: 'default',
      limits: {
        manager: Number(limitsForm.manager) || 0,
        accountant: Number(limitsForm.accountant) || 0,
        sales: Number(limitsForm.sales) || 0,
        technician: 0,
        // Blank admin limit = unlimited; a number (incl. 0) is respected.
        ...(limitsForm.admin === '' || limitsForm.admin == null
          ? {} : { admin: Number(limitsForm.admin) || 0 }),
      },
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser?.name || '',
    };
    const saved = await saveManagerRecord(APPROVAL_SETTINGS_COLLECTION, record.id, record);
    setMessage(saved ? 'حُفظت حدود الاعتماد.' : 'تعذر حفظ حدود الاعتماد.');
    if (saved) setLimitsForm(null);
  };

  const maxSeries = Math.max(1, ...data.series.flatMap((row: any) => [row.inflow, row.outflow]));
  const statCard = (label: string, value: string, hint: string, view: SystemView, tone = 'text-brand-navy') => (
    <button key={label} type="button" onClick={() => go(view)} disabled={!canOpen(view)} title={canOpen(view) ? label : 'لا تملك صلاحية فتح هذا القسم'}
      className="rounded-md border border-slate-300 bg-white p-3 text-start disabled:cursor-not-allowed disabled:opacity-60">
      <span className="block text-[11px] font-extrabold text-slate-500">{label}</span>
      <span dir="ltr" className={`mt-1 block text-right text-[22px] font-black tabular-nums ${tone}`}>{value}</span>
      <span className="mt-0.5 block text-[11px] font-bold text-slate-500">{hint}</span>
    </button>
  );
  const sectionTitle = (title: string, view?: SystemView) => (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 className={voucherSectionTitleClass}>{title}</h2>
      {view && canOpen(view) && (
        <button type="button" onClick={() => go(view)}
          className="inline-flex items-center gap-1 text-xs font-extrabold text-brand-teal">
          الكل <ArrowLeft size={13} />
        </button>
      )}
    </div>
  );
  const empty = (text: string) => <p className="py-3 text-center text-xs font-bold text-slate-400">{text}</p>;

  return (
    <main dir="rtl" style={voucherFontStyle}
      className="min-h-0 flex-1 overflow-y-auto bg-[#eef2f5] pb-20 text-[13px] text-[#17233b] md:pb-3">
      <header className="sticky top-0 z-20 border-b border-slate-300 bg-white">
        <div className="mx-auto flex max-w-[1460px] flex-wrap items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <h1 className="text-[17px] font-black text-brand-navy">لوحة المدير</h1>
            <p className="text-[11px] font-bold text-slate-500">
              كم عندنا، كم لنا، كم علينا، وما الذي يحتاج قرارك اليوم
            </p>
          </div>
          <div className="flex gap-1" role="group" aria-label="الفترة">
            {(Object.keys(periodLabels) as Period[]).map(key => (
              <button key={key} type="button" onClick={() => setPeriod(key)} aria-pressed={period === key}
                className={`min-h-9 rounded border px-3 text-xs font-extrabold ${period === key
                  ? 'border-brand-navy bg-brand-navy text-white'
                  : 'border-slate-300 bg-white text-slate-600'}`}>
                {periodLabels[key]}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1460px] gap-3 p-3">
        {message && (
          <p role="status" className="rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900">
            {message}
          </p>
        )}

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="شريط المال">
          {statCard('السيولة المتاحة', money(data.ledger.totalBalance),
            data.ledger.hasAccounts
              ? `${data.ledger.accounts.length} حساب · ${data.ledger.unlinkedCount} حركة غير مرتبطة`
              : 'أضف حسابًا برصيد افتتاحي من قسم البنك والصندوق',
            'receipts', data.ledger.totalBalance < 0 ? 'text-rose-700' : 'text-brand-teal')}
          {statCard(`محصّل ${periodLabels[period]}`, money(data.collectedPeriod),
            'من سندات القبض', 'receipts')}
          {statCard('مستحق لنا (صافي)', money(data.receivables.total),
            `ذمم فواتير ${money(data.receivables.breakdown.invoiceTotal)}`
            + ` + مطالبات ${money(data.receivables.breakdown.claimTotal)}`
            + (data.receivables.breakdown.debitNoteTotal > 0
              ? ` + إشعارات مدينة ${money(data.receivables.breakdown.debitNoteTotal)}` : '')
            + ` = إجمالي ${money(data.receivables.grossTotal)} · متأخر ${money(data.receivables.overdue)}`
            + (data.receivables.creditBalance > 0
              ? ` · رصيد دائن للعملاء ${money(data.receivables.creditBalance)}` : ''), 'invoices',
            data.receivables.overdue > 0 ? 'text-rose-700' : 'text-brand-navy')}
          {statCard('مستحق علينا', money(data.payables.total),
            `موردون ${money(data.payables.supplierDue)} · رواتب ${money(data.payables.payrollDue)} · باطن ${money(data.payables.subcontractDue)}`,
            'purchases')}
          {statCard('تدفق متوقع 30 يومًا', money(data.expected.net),
            `تقدير: داخل ${money(data.expected.inflow)} · خارج ${money(data.expected.outflow)}`,
            'claims', data.expected.net < 0 ? 'text-rose-700' : 'text-brand-teal')}
        </section>

        <ChangeRequestInbox onOpenDocument={type => go(type === 'invoice' ? 'invoices' : 'contracts')} />

        <div className="grid gap-3 xl:grid-cols-[1.55fr_1fr]">
          <section className={voucherSectionClass} aria-label="يحتاج قرارك">
            {sectionTitle(`يحتاج قرارك (${data.pending.length})`)}
            <p className="mb-2 text-[11px] font-bold text-slate-500">اعتماد المسير هنا يجعله مستحقًا فقط؛ الصرف من شاشة الموارد البشرية.</p>
            {data.pending.length === 0 ? empty('لا اعتمادات تنتظرك الآن.') : (
              <>
              <p className="mb-1 text-[11px] font-bold text-slate-500 sm:hidden">مرّر الجدول أفقيًا لعرض المبلغ والقرار ←</p>
              <div className="relative overflow-x-auto [mask-image:linear-gradient(to_left,black_92%,transparent)] sm:[mask-image:none]">
                <table className="w-full min-w-[560px]">
                  <thead><tr>
                    <th className={voucherThClass}>الطلب</th>
                    <th className={voucherThClass}>المبلغ</th>
                    <th className={voucherThClass}>العمر</th>
                    <th className={voucherThClass}>القرار</th>
                  </tr></thead>
                  <tbody>
                    {data.pending.slice(0, 12).map((item: any) => {
                      const withinLimit = currentUser
                        ? canApproveAmount(currentUser.role, item.amount, settings) : false;
                      return (
                        <tr key={item.key} className={item.escalated ? 'bg-rose-50' : ''}>
                          <td className={voucherTdClass}>
                            <span className="font-extrabold text-brand-navy">{item.title}</span>
                            {item.requestedBy && <span className="block text-[11px] text-slate-500">{item.requestedBy}</span>}
                            {item.legacyDecisionWithoutFingerprint && (
                              <span className="mt-0.5 block text-[10px] font-bold text-amber-700">
                                قرار قديم بلا بصمة؛ عاد للمراجعة لأنه لا يمكن إثبات عدم تعديله
                              </span>
                            )}
                            {item.escalated && (
                              <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-black text-rose-800">
                                <AlertTriangle size={11} /> مصعّد لتأخره
                              </span>
                            )}
                          </td>
                          <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{money(item.amount)}</td>
                          <td className={voucherTdClass}>
                            {item.ageHours == null ? '—' : item.ageHours < 24
                              ? `${item.ageHours} ساعة` : `${Math.floor(item.ageHours / 24)} يوم`}
                          </td>
                          <td className={voucherTdClass}>
                            <div className="flex flex-wrap gap-1">
                              <button type="button" disabled={!withinLimit || busyKey === item.key}
                                title={withinLimit ? 'اعتماد' : 'يتجاوز حد اعتمادك'}
                                onClick={() => decide(item, 'approved')}
                                className="inline-flex min-h-9 items-center gap-1 rounded bg-brand-teal px-2.5 text-xs font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-40">
                                <Check size={13} /> اعتماد
                              </button>
                              <button type="button" disabled={busyKey === item.key}
                                onClick={() => { setRejecting(item); setRejectReason(''); }}
                                className="inline-flex min-h-9 items-center gap-1 rounded border border-rose-300 px-2.5 text-xs font-extrabold text-rose-700">
                                <X size={13} /> رفض
                              </button>
                              <button type="button" onClick={() => go(item.view)}
                                className="inline-flex min-h-9 items-center rounded border border-slate-300 px-2.5 text-xs font-extrabold text-brand-navy">
                                فتح
                              </button>
                            </div>
                            {!withinLimit && (
                              <span className="mt-1 block text-[10px] font-bold text-amber-700">
                                يتجاوز حد اعتمادك {money(approvalLimitFor(currentUser?.role || '', settings))}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
              <span className="text-[11px] font-bold text-slate-500">
                حدود الاعتماد: مدير {money(approvalLimitFor('manager', settings))} ·
                محاسب {money(approvalLimitFor('accountant', settings))} · تصعيد بعد 48 ساعة
              </span>
              {currentUser?.role === 'admin' ? (
              <button type="button" className={voucherBtnClass}
                onClick={() => setLimitsForm({
                  manager: approvalLimitFor('manager', settings),
                  accountant: approvalLimitFor('accountant', settings),
                  sales: approvalLimitFor('sales', settings),
                  admin: Number.isFinite(approvalLimitFor('admin', settings))
                    ? approvalLimitFor('admin', settings) : '',
                })}>
                ضبط الحدود
              </button>
              ) : (
                <span className="text-[11px] font-bold text-slate-500">ضبط الحدود للمدير العام فقط</span>
              )}
              <span className="text-[11px] font-bold text-slate-500">
                سجل القرارات المحفوظة: {unwrapAll(approvals).length}
              </span>
            </div>
            {rejecting && (
              <div className="mt-3 rounded-md border border-rose-200 bg-rose-50 p-3">
                <label className={voucherLabelClass}>سبب رفض «{rejecting.title}» (إلزامي)</label>
                <input className={voucherInputClass} value={rejectReason}
                  onChange={event => setRejectReason(event.target.value)}
                  placeholder="اكتب سبب الرفض" />
                <div className="mt-2 flex gap-2">
                  <button type="button" className={voucherBtnPrimaryClass}
                    disabled={!rejectReason.trim() || busyKey === rejecting.key}
                    onClick={() => decide(rejecting, 'rejected', rejectReason)}>
                    تأكيد الرفض
                  </button>
                  <button type="button" className={voucherBtnClass} onClick={() => setRejecting(null)}>إلغاء</button>
                </div>
              </div>
            )}
            {limitsForm && (
              <div className="mt-3 grid gap-2 rounded-md border border-slate-300 bg-slate-50 p-3 sm:grid-cols-4">
                {(['manager', 'accountant', 'sales', 'admin'] as const).map(role => (
                  <label key={role} className="block">
                    <span className={voucherLabelClass}>
                      حد {role === 'manager' ? 'المدير' : role === 'accountant' ? 'المحاسب' : role === 'admin' ? 'المدير العام (فارغ = بلا حد)' : 'المبيعات'} (ر.س)
                    </span>
                    <input type="number" min="0" className={voucherInputClass} dir="ltr"
                      value={limitsForm[role]}
                      onChange={event => setLimitsForm({ ...limitsForm, [role]: event.target.value })} />
                  </label>
                ))}
                <div className="flex items-end gap-2">
                  <button type="button" className={voucherBtnPrimaryClass} onClick={saveLimits}>حفظ</button>
                  <button type="button" className={voucherBtnClass} onClick={() => setLimitsForm(null)}>إلغاء</button>
                </div>
              </div>
            )}
          </section>

          <section className={voucherSectionClass} aria-label="تنبيهات">
            {sectionTitle('تنبيهات', 'documents')}
            <ul className="grid gap-2 text-xs font-bold">
              <li>
                <button type="button" onClick={() => go('projects')} className="w-full rounded border border-slate-200 px-2.5 py-2 text-start">
                  مراحل مشاريع متأخرة: <b className={data.late.length ? 'text-rose-700' : ''}>{data.late.length}</b>
                  {data.late[0] && <span className="block text-[11px] text-slate-500">
                    أقدمها {data.late[0].name} في {data.late[0].projectName} · متأخرة {data.late[0].lateDays} يوم
                  </span>}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('invoices')} className="w-full rounded border border-slate-200 px-2.5 py-2 text-start">
                  مستحقات متأخرة: <b className={data.receivables.overdue ? 'text-rose-700' : ''}>{money(data.receivables.overdue)}</b>
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('contracts')} className="w-full rounded border border-slate-200 px-2.5 py-2 text-start">
                  عقود تنتهي خلال 60 يومًا (لا يشمل المنتهية أصلًا): <b>{data.expiringContracts.length}</b>
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('documents')} className="w-full rounded border border-slate-200 px-2.5 py-2 text-start">
                  وثائق منتهية أو تنتهي خلال 90 يومًا: <b className={data.expiringDocuments.length ? 'text-amber-700' : ''}>{data.expiringDocuments.length}</b>
                  <span className="block text-[11px] text-slate-500">منها منتهية فعلًا: {data.expiringDocuments.filter((doc: any) => String(doc.expiryDate).slice(0, 10) < today).length} · تنتهي قريبًا: {data.expiringDocuments.filter((doc: any) => String(doc.expiryDate).slice(0, 10) >= today).length}</span>
                  {data.expiringDocuments[0] && <span className="block text-[11px] text-slate-500">
                    {data.expiringDocuments[0].title} · {String(data.expiringDocuments[0].expiryDate).slice(0, 10)}
                  </span>}
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('inventory')} className="w-full rounded border border-slate-200 px-2.5 py-2 text-start">
                  أصناف تحت حد الطلب: <b className={data.stock.some((row: any) => row.belowReorder) ? 'text-rose-700' : ''}>
                    {data.stock.filter((row: any) => row.belowReorder).length}
                  </b>
                  <span className="block text-[11px] text-slate-500">
                    التنبيه لحد طلب مضبوط صراحة للصنف فقط؛ بلا حد لا تنبيه إعادة طلب
                    {data.stock.some((row: any) => row.hasQuantityVariance)
                      ? ` · ${data.stock.filter((row: any) => row.hasQuantityVariance).length} صنف كميته تخالف حركاته` : ''}
                  </span>
                </button>
              </li>
              {data.ledger.futureCount > 0 && (
                <li className="rounded border border-slate-200 px-2.5 py-2">
                  {data.ledger.futureCount} حركة مستقبلية التاريخ (صافي {money(data.ledger.futureNet)})
                  خارج رصيد اليوم وتظهر منفصلة في قسم البنك.
                </li>
              )}
              {data.ledger.invalidCount > 0 && (
                <li className="rounded border border-rose-200 bg-rose-50 px-2.5 py-2">
                  {data.ledger.invalidCount} حركة بمبلغ سالب/صفري أو تاريخ غير صالح مستبعدة من الرصيد؛ راجع سنداتها وصحّحها.
                </li>
              )}
              {data.ledger.archivedBalance !== 0 && (
                <li className="rounded border border-slate-200 px-2.5 py-2">
                  رصيد حسابات مؤرشفة {money(data.ledger.archivedBalance)} ظاهر في قسم البنك موسومًا وخارج السيولة المتاحة.
                </li>
              )}
              {data.ledger.unlinkedCount > 0 && (
                <li className="rounded border border-amber-200 bg-amber-50 px-2.5 py-2">
                  {data.ledger.unlinkedCount} حركة نقدية غير مرتبطة بحساب بنكي (صافي {money(data.ledger.unlinkedNet)})،
                  فالسيولة لا تشملها حتى تُربط من سنداتها.
                </li>
              )}
            </ul>
          </section>
        </div>

        <section className={voucherSectionClass} aria-label="المشاريع">
          {sectionTitle('المشاريع الجارية', 'projects')}
          {data.projectRowsFinance.length === 0 ? empty('لا مشاريع جارية.') : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px]">
                <thead><tr>
                  <th className={voucherThClass}>المشروع</th>
                  <th className={voucherThClass}>الإنجاز</th>
                  <th className={voucherThClass}>مطالب به</th>
                  <th className={voucherThClass}>محصّل</th>
                  <th className={voucherThClass}>تكلفة فعلية</th>
                  <th className={voucherThClass}>هامش متوقع</th>
                  <th className={voucherThClass}>الخطوة القادمة</th>
                </tr></thead>
                <tbody>
                  {data.projectRowsFinance.slice(0, 15).map(({ project, finance, nextPhase }: any) => (
                    <tr key={project.id}
                      className={(finance.forecastMargin ?? 0) < 0 || project.status === 'stopped' ? 'bg-rose-50' : ''}>
                      <td className={voucherTdClass}>
                        <button type="button" onClick={() => openProject(project.id)}
                          className="font-extrabold text-brand-teal underline-offset-2 hover:underline">
                          {project.name}
                        </button>
                        <span className="block text-[11px] text-slate-500">
                          {project.number || ''} · {statusLabels[project.status as keyof typeof statusLabels] || project.status}
                        </span>
                      </td>
                      <td className={voucherTdClass}><ProgressBar value={project.progress || 0} /></td>
                      <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(finance.claimed)}</td>
                      <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(finance.collected)}</td>
                      <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(finance.actualCost)}</td>
                      <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums ${(finance.forecastMargin ?? 0) < 0 ? 'text-rose-700' : 'text-brand-teal'}`}>
                        {finance.forecastMargin == null ? 'غير مكتمل' : `${finance.forecastMargin}%${finance.marginPartial ? ' (جزئي)' : ''}`}
                      </td>
                      <td className={voucherTdClass}>
                        {nextPhase ? `${nextPhase.name}${nextPhase.endDate ? ` · ${String(nextPhase.endDate).slice(0, 10)}` : ''}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="grid gap-3 lg:grid-cols-3">
          <section className={voucherSectionClass} aria-label="المبيعات والعقود">
            {sectionTitle('المبيعات والعقود', 'quotes')}
            <dl className="grid gap-2 text-xs font-bold">
              <div className="flex justify-between"><dt>عروض مفتوحة</dt><dd>{data.openQuotes.length}</dd></div>
              <div className="flex justify-between"><dt>نسبة قبول العروض</dt>
                <dd>{data.decidedQuotes.length
                  ? `${Math.round(data.acceptedQuotes.length / data.decidedQuotes.length * 100)}%` : '—'}</dd></div>
              <div className="flex justify-between"><dt>عقود سارية</dt><dd>{data.activeContracts.length}</dd></div>
              <div className="flex justify-between"><dt>قيمة العقود السارية</dt>
                <dd dir="ltr" className="tabular-nums">{money(data.activeContracts
                  .reduce((sum: number, c: any) => sum + (Number(c.totalValue) || 0), 0))}</dd></div>
              <div className="flex justify-between"><dt>مطالبات متأخرة</dt>
                <dd dir="ltr" className="tabular-nums text-rose-700">{money(data.receivables.rows
                  .filter((row: any) => row.kind === 'claim' && (row.ageDays ?? 0) > 0)
                  .reduce((sum: number, row: any) => sum + row.amount, 0))}</dd></div>
            </dl>
          </section>

          <section className={voucherSectionClass} aria-label="المشتريات والمخزون">
            {sectionTitle('المشتريات والمخزون', 'purchases')}
            <dl className="grid gap-2 text-xs font-bold">
              <div className="flex justify-between"><dt>مشتريات {periodLabels[period]}</dt>
                <dd dir="ltr" className="tabular-nums">{money(data.purchasesPeriod)}</dd></div>
              <div className="flex justify-between"><dt>مستحق للموردين</dt>
                <dd dir="ltr" className="tabular-nums">{money(data.payables.supplierDue)}</dd></div>
              <div className="flex justify-between"><dt>قيمة المخزون</dt>
                <dd dir="ltr" className="tabular-nums">{money(data.stock
                  .reduce((sum: number, row: any) => sum + row.value, 0))}</dd></div>
              <div className="flex justify-between"><dt>تحت حد الطلب</dt>
                <dd>{data.stock.filter((row: any) => row.belowReorder).length} صنف</dd></div>
            </dl>
            {data.stock.filter((row: any) => row.belowReorder).slice(0, 4).map((row: any) => (
              <p key={row.id} className="mt-1.5 rounded bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-800">
                {row.name}: المتاح {row.quantity} · حد الطلب {row.reorderLevel}
                {row.reorderQuantity ? ` · اطلب ${row.reorderQuantity}` : ''}
              </p>
            ))}
          </section>

          <section className={voucherSectionClass} aria-label="الرواتب والفريق">
            {sectionTitle('الرواتب والفريق', 'hr')}
            <dl className="grid gap-2 text-xs font-bold">
              <div className="flex justify-between"><dt>موظفون نشطون</dt>
                <dd>{data.employeeRows.filter((e: any) => e.status === 'active').length}</dd></div>
              <div className="flex justify-between"><dt>رواتب غير مدفوعة</dt>
                <dd dir="ltr" className="tabular-nums">{money(data.payables.payrollDue)}</dd></div>
              <div className="flex justify-between"><dt>إجازات اليوم</dt><dd>{data.leavesToday.length}</dd></div>
              <div className="flex justify-between"><dt>غياب هذا الشهر (يوم)</dt><dd>{data.absenceThisMonth}</dd></div>
              <div className="flex justify-between"><dt>نهاية الخدمة المتراكمة حتى اليوم</dt>
                <dd dir="ltr" className="tabular-nums">{money(data.eos.totalAccrued)}</dd></div>
              <div className="flex justify-between"><dt>معدل استحقاقها الشهري الجاري (يُضاف كل شهر)</dt>
                <dd dir="ltr" className="tabular-nums">{money(data.eos.monthlyAccrual)}</dd></div>
              <p className="m-0 text-[11px] font-bold text-slate-500">
                الشهري معدل جارٍ (نصف شهر/سنة لأول خمس سنوات ÷ 12) والمتراكمة بسنوات الخدمة الفعلية؛
                قد يتجاوز الشهري المتراكمة عند تعيين حديث أو راتب مرتفع.
              </p>
            </dl>
          </section>
        </div>

        <section className={voucherSectionClass} aria-label="الفترات المحاسبية">
          {sectionTitle('الفترات المحاسبية والإقفال')}
          <p className="mb-2 text-[11px] font-bold text-slate-500">
            إقفال فترة يمنع تأريخ مستندات مالية جديدة داخلها (شراء/مصروف/مطالبة/إشعار ضريبي) إلا بسند تسوية بتاريخ اليوم.
          </p>
          {unwrapAll(accountingPeriods).length === 0
            ? empty('لا فترات محاسبية معرفة بعد.')
            : (
              <ul className="grid gap-1.5">
                {unwrapAll(accountingPeriods).map((period: any) => (
                  <li key={period.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-200 px-2.5 py-2 text-xs font-bold">
                    <span className="font-extrabold text-[#1b2b5b]">{period.name || period.id}</span>
                    <span dir="ltr">{period.startDate} ← {period.endDate}</span>
                    <span>{period.status === 'closed' ? 'مقفلة' : 'مفتوحة'}</span>
                    {period.closeReason && <span className="text-slate-500">{period.closeReason}</span>}
                    {['admin', 'manager'].includes(currentUser?.role || '') && (
                      <button type="button" className={voucherBtnClass}
                        onClick={() => {
                          const reason = period.status === 'closed'
                            ? window.prompt('سبب إعادة فتح الفترة (إلزامي)') : window.prompt('سبب إقفال الفترة (اختياري)') || '';
                          if (period.status === 'closed' && !reason?.trim()) return;
                          void savePeriod({ ...period,
                            status: period.status === 'closed' ? 'open' : 'closed',
                            closeReason: period.status === 'closed' ? period.closeReason : reason,
                            reopenReason: period.status === 'closed' ? reason : period.reopenReason,
                            updatedAt: new Date().toISOString(),
                            updatedByName: currentUser?.name || '' });
                        }}>
                        {period.status === 'closed' ? 'إعادة فتح' : 'إقفال'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          {['admin', 'manager'].includes(currentUser?.role || '') && !periodForm && (
            <button type="button" className={`${voucherBtnClass} mt-2`}
              onClick={() => setPeriodForm({ name: '', startDate: `${today.slice(0, 7)}-01`, endDate: today })}>
              فترة جديدة
            </button>
          )}
          {periodForm && (
            <div className="mt-2 grid gap-2 rounded-md border border-slate-300 bg-slate-50 p-3 sm:grid-cols-4">
              <label className="block"><span className={voucherLabelClass}>اسم الفترة</span>
                <input className={voucherInputClass} value={periodForm.name}
                  onChange={e => setPeriodForm({ ...periodForm, name: e.target.value })} /></label>
              <label className="block"><span className={voucherLabelClass}>من</span>
                <input type="date" className={voucherInputClass} value={periodForm.startDate}
                  onChange={e => setPeriodForm({ ...periodForm, startDate: e.target.value })} /></label>
              <label className="block"><span className={voucherLabelClass}>إلى</span>
                <input type="date" className={voucherInputClass} value={periodForm.endDate}
                  onChange={e => setPeriodForm({ ...periodForm, endDate: e.target.value })} /></label>
              <div className="flex items-end gap-2">
                <button type="button" className={voucherBtnPrimaryClass}
                  disabled={!periodForm.name.trim() || periodForm.startDate > periodForm.endDate}
                  onClick={() => void savePeriod({
                    id: `PER-${periodForm.startDate}-${periodForm.endDate}`,
                    name: periodForm.name.trim(), startDate: periodForm.startDate,
                    endDate: periodForm.endDate, status: 'open',
                    createdAt: new Date().toISOString(), createdBy: currentUser?.id || '',
                  })}>حفظ</button>
                <button type="button" className={voucherBtnClass} onClick={() => setPeriodForm(null)}>إلغاء</button>
              </div>
            </div>
          )}
        </section>

        <section className={voucherSectionClass} aria-label="البنك والصندوق">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className={voucherSectionTitleClass}>
              <Landmark size={15} className="me-1 inline" /> البنك والصندوق
            </h2>
            <button type="button" className={voucherBtnPrimaryClass}
              onClick={() => setAccountForm({ type: 'bank', openingBalance: 0, openingDate: today })}>
              إضافة حساب
            </button>
          </div>
          {accountForm && (
            <div className="mb-3 grid gap-2 rounded-md border border-slate-300 bg-slate-50 p-3 sm:grid-cols-3">
              <label className="block"><span className={voucherLabelClass}>اسم الحساب *</span>
                <input className={voucherInputClass} value={accountForm.name || ''}
                  onChange={e => setAccountForm({ ...accountForm, name: e.target.value })}
                  placeholder="مثال: مصرف الراجحي — الرئيسي" /></label>
              <label className="block"><span className={voucherLabelClass}>النوع</span>
                <select className={voucherInputClass} value={accountForm.type || 'bank'}
                  onChange={e => setAccountForm({ ...accountForm, type: e.target.value })}>
                  <option value="bank">حساب بنكي</option>
                  <option value="cash">صندوق نقدي</option>
                </select></label>
              <label className="block"><span className={voucherLabelClass}>البنك</span>
                <input className={voucherInputClass} value={accountForm.bankName || ''}
                  onChange={e => setAccountForm({ ...accountForm, bankName: e.target.value })} /></label>
              <label className="block"><span className={voucherLabelClass}>رقم الحساب / الآيبان</span>
                <input className={voucherInputClass} dir="ltr" value={accountForm.iban || ''}
                  onChange={e => setAccountForm({ ...accountForm, iban: e.target.value })} /></label>
              <label className="block"><span className={voucherLabelClass}>الرصيد الافتتاحي (ر.س) *</span>
                <input type="number" className={voucherInputClass} dir="ltr"
                  value={accountForm.openingBalance ?? 0}
                  onChange={e => setAccountForm({ ...accountForm, openingBalance: e.target.value })} /></label>
              <label className="block"><span className={voucherLabelClass}>تاريخ الرصيد الافتتاحي</span>
                <input type="date" className={voucherInputClass} value={accountForm.openingDate || today}
                  onChange={e => setAccountForm({ ...accountForm, openingDate: e.target.value })} /></label>
              <div className="flex items-end gap-2">
                <button type="button" className={voucherBtnPrimaryClass} onClick={saveAccount}>حفظ الحساب</button>
                <button type="button" className={voucherBtnClass} onClick={() => setAccountForm(null)}>إلغاء</button>
              </div>
            </div>
          )}
          {data.ledger.accounts.length === 0
            ? empty('لا حسابات بعد. أضف حسابك البنكي وصندوقك بأرصدتهما الافتتاحية مرة واحدة، ثم اربط كل سند قبض وصرف بحسابه.')
            : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px]">
                  <thead><tr>
                    <th className={voucherThClass}>الحساب</th>
                    <th className={voucherThClass}>افتتاحي</th>
                    <th className={voucherThClass}>وارد مرتبط</th>
                    <th className={voucherThClass}>صادر مرتبط</th>
                    <th className={voucherThClass}>الرصيد الحالي</th>
                    <th className={voucherThClass}>إجراء</th>
                  </tr></thead>
                  <tbody>
                    {data.ledger.accounts.map((account: any) => (
                      <tr key={account.id}>
                        <td className={voucherTdClass}>
                          <span className="font-extrabold text-brand-navy">{account.name}</span>
                          <span className="block text-[11px] text-slate-500">
                            {account.type === 'cash' ? 'صندوق نقدي' : account.bankName || 'حساب بنكي'}
                            {account.iban ? ` · ${String(account.iban).slice(-8)}` : ''}
                            {' · '}{account.movementCount} حركة
                            {account.archived ? ' · مؤرشف (خارج السيولة)' : ''}
                            {account.futureCount > 0
                              ? ` · مستقبلي ${account.futureCount} بصافي ${money(account.futureNet)}` : ''}
                          </span>
                        </td>
                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{money(account.openingBalance)}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums text-brand-teal`}>{money(account.inflow)}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums text-rose-700`}>{money(account.outflow)}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums ${account.balance < 0 ? 'text-rose-700' : 'text-brand-navy'}`}>
                          {money(account.balance)}
                        </td>
                        <td className={voucherTdClass}>
                          <button type="button" className={voucherBtnClass}
                            onClick={() => setAccountForm({ ...account })}>تعديل</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          <p className="mt-2 text-[11px] font-bold text-slate-500">
            الرصيد حتى اليوم ({data.ledger.asOf}) = الافتتاحي + سندات القبض المرتبطة − سندات الصرف ومدفوعات الموردين والموظفين ومقاولي الباطن المرتبطة. الشيكات المعلقة ({data.ledger.pendingChequeCount}) خارج السيولة حتى التحصيل.
            الحركات المستقبلية وغير المرتبطة ({data.ledger.unlinkedCount}) لا تدخل رصيد اليوم حتى يحين تاريخها وتُربط من سنداتها.
          </p>
        </section>

        <div className="grid gap-3 lg:grid-cols-2">
          <section className={voucherSectionClass} aria-label="التدفق النقدي">
            {sectionTitle('تدفق نقدي — 6 أشهر', 'financial_report' as SystemView)}
            <div className="grid gap-2">
              {data.series.map((row: any) => (
                <div key={row.month} className="grid grid-cols-[64px_1fr_92px] items-center gap-2 text-[11px] font-bold">
                  <span dir="ltr" className="tabular-nums">{row.month}</span>
                  <span className="grid gap-1">
                    <span className="block h-2 rounded bg-brand-teal"
                      style={{ width: `${Math.max(2, row.inflow / maxSeries * 100)}%` }} />
                    <span className="block h-2 rounded bg-rose-400"
                      style={{ width: `${Math.max(2, row.outflow / maxSeries * 100)}%` }} />
                  </span>
                  <span dir="ltr" className="text-right tabular-nums">{money(row.inflow - row.outflow)}</span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] font-bold text-slate-500">
              أخضر وارد (سندات قبض) · أحمر صادر (صرف وموردون وموظفون) · الرقم الصافي
            </p>
            <h3 className="mb-1 mt-3 text-xs font-black text-brand-navy">
              <TrendingUp size={13} className="me-1 inline" />
              متوقع 30 يومًا (تقدير من تواريخ الاستحقاق)
            </h3>
            <p className="text-xs font-bold">
              داخل {money(data.expected.inflow)} · خارج {money(data.expected.outflow)} ·
              صافي <span className={data.expected.net < 0 ? 'text-rose-700' : 'text-brand-teal'}>
                {money(data.expected.net)}
              </span>
            </p>
          </section>

          <section className={voucherSectionClass} aria-label="أكبر المدينين">
            {sectionTitle('أكبر المدينين', 'invoices')}
            {data.receivables.topDebtors.length === 0 ? empty('لا مستحقات مفتوحة.') : (
              <ul className="grid gap-2">
                {data.receivables.topDebtors.map((row: any) => (
                  <li key={row.customerId || row.customer}>
                    <button type="button" onClick={() => go('invoices')}
                      className="flex w-full items-center justify-between rounded border border-slate-200 px-2.5 py-2 text-xs font-bold">
                      <span>{row.customer}
                        {row.claimAmount > 0 && (
                          <span className="block text-[10px] text-slate-500">
                            فواتير {money(row.invoiceAmount)} + مطالبات {money(row.claimAmount)}
                          </span>
                        )}
                        {row.creditBalance > 0 && (
                          <span className="block text-[10px] text-teal-700">
                            إجمالي {money(row.grossAmount)} − رصيد دائن {money(row.creditBalance)}
                          </span>
                        )}
                      </span>
                      <span dir="ltr" className="font-black tabular-nums text-brand-navy">{money(row.amount)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mb-1 mt-3 text-xs font-black text-brand-navy">
              <Users size={13} className="me-1 inline" /> نهاية الخدمة المتراكمة حتى اليوم (أعلى خمسة)
            </h3>
            {data.eos.rows.length === 0 ? empty('لا موظفين نشطين بتاريخ تعيين.') : (
              <ul className="grid gap-1 text-[11px] font-bold text-slate-600">
                {data.eos.rows.slice(0, 5).map((row: any) => (
                  <li key={row.employeeId} className="flex justify-between">
                    <span>{row.employeeName} · {row.years} سنة</span>
                    <span dir="ltr" className="tabular-nums">{money(row.accrued)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <p className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-bold text-slate-500">
          <span><Banknote size={12} className="me-1 inline" />السيولة من دفتر البنك والصندوق</span>
          <span><Briefcase size={12} className="me-1 inline" />هامش المشروع قبل الضريبة</span>
          <span><ShoppingBag size={12} className="me-1 inline" />حد الطلب يُضبط من شاشة المخزون</span>
          <span><Package size={12} className="me-1 inline" />كل رقم ينقر لمصدره</span>
          <span><ScrollText size={12} className="me-1 inline" />قرار الاعتماد ينفّذ انتقال المستند فعليًا ويُسجل هنا</span>
          <span><FileText size={12} className="me-1 inline" />التدفق المتوقع تقدير موسوم</span>
          <span><Wallet size={12} className="me-1 inline" />نهاية الخدمة: نصف شهر لأول خمس سنوات ثم شهر</span>
        </p>
      </div>
    </main>
  );
};
