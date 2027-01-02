import React, { useEffect, useMemo, useRef, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { ArrowRight, Edit, FileWarning, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { CompanyConfig, FinancialClaim } from '../types';
import { useData } from '../contexts/DataContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { ShareButton } from './ShareButton.tsx';
import { amountInArabicWords, formatInvoiceMoney } from '../lib/invoiceCalculations.mjs';
import {
  VoucherBadge, VoucherStats, voucherBtnClass, voucherBtnNavyClass, voucherBtnPrimaryClass,
  voucherFontStyle, voucherIconBtnClass, voucherInputClass, voucherLabelClass,
  voucherSectionClass, voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from './VoucherPrint.tsx';
import { ListPager, pageSlice } from './PagedList.tsx';
import { claimCountsTowardContract, validateClaimTransition } from '../lib/governance.mjs';
import { useAuth } from '../contexts/AuthContext.tsx';
import { cloudService } from '../services/cloudService.ts';
import { useConfirm } from './AppFeedback.tsx';

const INITIAL_CONFIG: CompanyConfig = {
  taxNumber: '', logo: null, stamp: null, headerTitle: 'جيلكو للمصاعد',
  headerSubtitle: 'JEELCO Elevators', footerText: '', contactPhone: '',
  contactEmail: '', bankAccounts: [],
};
const DEFAULT_NOTES = 'نرجو من سعادتكم التكرم بسداد المبلغ المستحق لاستكمال الأعمال حسب الجدول الزمني.';
const statusLabels: Record<FinancialClaim['status'], string> = {
  pending: 'معلّقة', approved: 'معتمدة', rejected: 'مرفوضة', paid: 'مسددة', cancelled: 'ملغاة',
};
const statusTone = (status: string): 'ok' | 'out' | 'draft' =>
  status === 'paid' || status === 'approved' ? 'ok' : status === 'cancelled' || status === 'rejected' ? 'out' : 'draft';
// Business dates follow Asia/Riyadh regardless of the device timezone.
const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

type ClaimRecord = FinancialClaim & { receiptId?: string; receiptNumber?: string };

export const FinancialClaimModule: React.FC = () => {
  const confirmAction = useConfirm();
  const { config: companyConfig } = useData();
  const { customers, receipts } = useSales();
  const { claims, contracts, projects: projectRecords, saveProjectRecord, deleteProjectRecord } = useProject();
  const { currentUser } = useAuth();
  const projectOptions = (projectRecords || []).map((record: any) => {
    const project = record?.data && typeof record.data === 'object' ? { ...record.data, id: record.id || record.data.id } : record;
    return project?.id ? project : null;
  }).filter(Boolean);

  const [viewMode, setViewMode] = useState<'list' | 'editor'>('list');
  const [listPage, setListPage] = useState(1);
  const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | FinancialClaim['status']>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [printWhenReady, setPrintWhenReady] = useState(false);
  const [currentClaim, setCurrentClaim] = useState<ClaimRecord>({
    id: '', number: `FC-${today().slice(0, 4)}-001`, date: today(),
    customerId: '', customerName: '', projectName: '', claimAmount: 0,
    description: '', notes: DEFAULT_NOTES, status: 'pending',
  });
  const isDirty = savedSnapshot === null || JSON.stringify(currentClaim) !== savedSnapshot;

  useEffect(() => {
    if (companyConfig) setConfig({ ...INITIAL_CONFIG, ...companyConfig });
  }, [companyConfig]);
  // DataContext config is authoritative (resolved logo/stamp); the
  // legacy cache can hold expired signed URLs and must not override it.

  // Print requested from the list runs only after the saved claim is rendered.
  useEffect(() => {
    if (!printWhenReady || viewMode !== 'editor' || isDirty) return;
    const timer = window.setTimeout(() => {
      setPrintWhenReady(false);
      void printDocument();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [printWhenReady, viewMode, isDirty, currentClaim]);

  const claimList = useMemo(
    () => [...(claims || [])].sort((a: any, b: any) =>
      String(b?.date || '').localeCompare(String(a?.date || ''))
      || String(b?.number || '').localeCompare(String(a?.number || ''))),
    [claims],
  );
  const stats = useMemo(() => {
    const sum = (status: string) => claimList
      .filter((c: any) => (c?.status || 'pending') === status)
      .reduce((total: number, c: any) => total + (Number(c.claimAmount) || 0), 0);
    const count = (status: string) => claimList.filter((c: any) => (c?.status || 'pending') === status).length;
    return {
      pending: sum('pending'), pendingCount: count('pending'),
      paid: sum('paid'), paidCount: count('paid'),
      cancelledCount: count('cancelled'), total: claimList.length,
    };
  }, [claimList]);

  const query = searchTerm.trim().toLowerCase();
  const filteredClaims = claimList.filter((claim: any) => {
    const status = claim?.status || 'pending';
    const date = String(claim?.date || '').slice(0, 10);
    return (statusFilter === 'all' || status === statusFilter)
      && (!fromDate || date >= fromDate)
      && (!toDate || date <= toDate)
      && (!query || [claim.number, claim.customerName, claim.projectName, claim.description, claim.contractNumber]
        .some(value => String(value || '').toLowerCase().includes(query)));
  });

  // Contracts arrive wrapped as { id, data, specs }; read number/customer
  // from data, not the wrapper (which showed a UUID and saved no customer).
  const contractOptions = useMemo(() => (contracts || []).map((record: any) => {
    const data = record?.data && typeof record.data === 'object' ? record.data : record;
    return { ...data, id: record?.id || data?.id };
  }).filter((contract: any) => contract?.id), [contracts]);

  // Ctrl+P must not print an unsaved draft claim.
  useEffect(() => {
    const blockDraftPrint = (event: KeyboardEvent) => {
      if (viewMode === 'editor' && isDirty
        && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        alert('احفظ المطالبة أولًا؛ لا تُطبع المسودة.');
      }
    };
    window.addEventListener('keydown', blockDraftPrint);
    return () => window.removeEventListener('keydown', blockDraftPrint);
  });

  const update = (patch: Partial<ClaimRecord>) =>
    setCurrentClaim(prev => ({ ...prev, ...patch }));

  const handleCreateNew = async () => {
    if (viewMode === 'editor' && isDirty
      && !(await confirmAction({ title: 'إنشاء مطالبة جديدة', message: 'توجد تغييرات غير محفوظة سيتجاهلها إنشاء مطالبة جديدة.', confirmLabel: 'تجاهل التغييرات والإنشاء', danger: true }))) return;
    const year = Number(today().slice(0, 4));
    const draftId = Date.now().toString();
    const reserved = await cloudService.reserveDocumentNumber('claim', year, draftId).catch(() => null);
    const nextSequence = claimList.reduce((max: number, claim: any) => {
      const match = new RegExp(`^FC-${year}-(\\d+)$`).exec(String(claim?.number || ''));
      return match ? Math.max(max, Number(match[1]) || 0) : max;
    }, 0) + 1;
    setCurrentClaim({
      id: draftId,
      number: reserved || `FC-${year}-${String(nextSequence).padStart(3, '0')}`,
      date: today(), customerId: '', customerName: '', projectName: '',
      claimAmount: 0, description: '', notes: DEFAULT_NOTES, status: 'pending',
      contractId: undefined, contractNumber: undefined, projectId: undefined,
    });
    setSavedSnapshot(null);
    setViewMode('editor');
  };

  const handleEdit = (claim: ClaimRecord, print = false) => {
    const linkedContract = contractOptions.find((c: any) =>
      (claim.contractId && c.id === claim.contractId)
      || (claim.contractNumber && c.number === claim.contractNumber));
    const normalized: ClaimRecord = {
      ...claim,
      contractId: claim.contractId || linkedContract?.id,
      contractNumber: claim.contractNumber || linkedContract?.number,
      customerId: claim.customerId || linkedContract?.customerId || '',
      customerName: claim.customerName || linkedContract?.secondPartyName || '',
      claimAmount: Number(claim.claimAmount) || 0,
      status: claim.status || 'pending',
      notes: claim.notes || '',
      description: claim.description || '',
      projectName: claim.projectName || '',
    };
    setCurrentClaim(normalized);
    setSavedSnapshot(JSON.stringify(normalized));
    setPrintWhenReady(print);
    setViewMode('editor');
  };

  const linkedContract = contractOptions.find((c: any) => c.id === currentClaim.contractId);
  const contractRemaining = linkedContract ? (() => {
    const claimed = claimList
      .filter((c: any) => c.id !== currentClaim.id && claimCountsTowardContract(c)
        && (c.contractId === linkedContract.id || c.contractNumber === linkedContract.number))
      .reduce((sum: number, c: any) => sum + (Number(c.claimAmount) || 0), 0);
    return Math.round(((Number(linkedContract.totalValue) || 0) - claimed) * 100) / 100;
  })() : null;
  const linkedReceipt = (receipts || []).find((r: any) =>
    (currentClaim.receiptNumber && r.number === currentClaim.receiptNumber)
    || (currentClaim.receiptId && (r.id || r.number) === currentClaim.receiptId));

  const validationErrors = [
    !currentClaim.number.trim() && 'رقم المطالبة مطلوب.',
    claimList.some((c: any) => c.id !== currentClaim.id
      && String(c.number || '').trim().toLowerCase() === currentClaim.number.trim().toLowerCase())
      && 'رقم المطالبة مستخدم في مطالبة أخرى.',
    !currentClaim.date && 'تاريخ المطالبة مطلوب.',
    !currentClaim.customerName.trim() && 'اسم العميل مطلوب.',
    !(Number(currentClaim.claimAmount) >= 0.01) && 'مبلغ المطالبة يجب أن يكون أكبر من صفر.',
    !currentClaim.description.trim() && 'بيان الدفعة مطلوب حتى لا تصدر مطالبة بلا سبب.',
    linkedContract && ['draft', 'cancelled'].includes(linkedContract.status || 'approved')
      && 'لا تُنشأ مطالبة على عقد مسودة أو ملغي؛ اعتمد العقد أولًا.',
    contractRemaining !== null && currentClaim.status !== 'cancelled'
      && Number(currentClaim.claimAmount) > contractRemaining + 0.005
      && `المبلغ أكبر من المتبقي من قيمة العقد (${formatInvoiceMoney(Math.max(0, contractRemaining))} ر.س).`,
    currentClaim.status === 'paid' && !linkedReceipt
      && 'المطالبة المدفوعة يجب أن ترتبط بسند قبض فعلي.',
    (() => {
      const saved = savedSnapshot ? JSON.parse(savedSnapshot) : null;
      return saved && validateClaimTransition(saved.status || 'pending', currentClaim.status);
    })(),
  ].filter(Boolean) as string[];

  const handleSave = async () => {
    if (savingRef.current) return;
    if (validationErrors.length) {
      alert(validationErrors.join('\n'));
      return;
    }
    const claim: ClaimRecord = {
      ...currentClaim,
      number: currentClaim.number.trim(),
      customerName: currentClaim.customerName.trim(),
      projectName: currentClaim.projectName.trim(),
      claimAmount: Math.round(Number(currentClaim.claimAmount) * 100) / 100,
      createdBy: (currentClaim as any).createdBy || currentUser?.id || '',
    };
    savingRef.current = true;
    setSaving(true);
    try {
      const saved = await saveProjectRecord('jilco_claims_archive', claim.id, claim);
      if (!saved) {
        alert('تعذر حفظ المطالبة في السحابة. لم تُعتمد العملية؛ تحقق من الاتصال ثم أعد المحاولة.');
        return;
      }
      setCurrentClaim(claim);
      setSavedSnapshot(JSON.stringify(claim));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDelete = async (claim: FinancialClaim) => {
    if (!(await confirmAction({ title: `حذف المطالبة ${claim.number}`, message: 'ستُحذف المطالبة نهائيًا ولا يمكن استعادتها.', confirmLabel: 'حذف المطالبة', danger: true }))) return;
    const deleted = await deleteProjectRecord('jilco_claims_archive', claim.id);
    if (!deleted) alert('تعذر حذف المطالبة في السحابة. لم تُعتمد العملية؛ يرجى المحاولة مرة أخرى.');
  };

  const handleBack = async () => {
    if (isDirty && !(await confirmAction({ title: 'الرجوع إلى قائمة المطالبات', message: 'توجد تغييرات غير محفوظة سيتجاهلها الرجوع.', confirmLabel: 'تجاهل التغييرات والرجوع', danger: true }))) return;
    setViewMode('list');
  };

  const handleCustomerSelect = (customerId: string) => {
    if (!customerId) {
      update({ customerId: '' });
      return;
    }
    const customer = (customers || []).find((c: any) => c.id === customerId);
    if (customer) update({ customerId: customer.id, customerName: customer.fullName || '' });
  };

  const handleProjectSelect = (projectId: string) => {
    if (!projectId) {
      update({ projectId: undefined });
      return;
    }
    const project = projectOptions.find((item: any) => item.id === projectId);
    if (!project) return;
    setCurrentClaim(prev => ({
      ...prev,
      projectId: project.id,
      projectName: project.name || prev.projectName,
      customerId: project.customerId || prev.customerId,
      customerName: project.clientName
        || (customers || []).find((c: any) => c.id === project.customerId)?.fullName
        || prev.customerName,
      contractId: project.contractId || prev.contractId,
      contractNumber: project.contractNumber || prev.contractNumber,
    }));
  };

  const handleContractSelect = (contractId: string) => {
    if (!contractId) {
      update({ contractId: undefined, contractNumber: undefined });
      return;
    }
    const contract = contractOptions.find((c: any) => c.id === contractId);
    if (!contract) return;
    setCurrentClaim(prev => ({
      ...prev,
      contractId: contract.id,
      contractNumber: contract.number || '',
      customerId: contract.customerId || contract.secondPartyId || prev.customerId || '',
      customerName: contract.secondPartyName || prev.customerName || '',
      projectName: contract.location || prev.projectName || '',
    }));
  };

  const shellHeader = (title: string, actions: React.ReactNode) => (
    <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
      <h1 className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy">
        <FileWarning size={17} className="text-brand-teal" />{title}
      </h1>
      <div className="ms-auto flex flex-wrap items-center gap-1.5">{actions}</div>
    </header>
  );

  if (viewMode === 'list') {
    return (
      <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink">
        {shellHeader('المطالبات المالية', (
          <button type="button" onClick={handleCreateNew} className={voucherBtnPrimaryClass}>
            <Plus size={15} />مطالبة جديدة
          </button>
        ))}
        <div className="mx-auto grid max-w-[1400px] gap-3 p-3 [&>*]:min-w-0">
          <VoucherStats items={[
            { label: `معلّقة (${stats.pendingCount})`, value: `${formatInvoiceMoney(stats.pending)} ر.س`, tone: 'red' },
            { label: `مسددة (${stats.paidCount})`, value: `${formatInvoiceMoney(stats.paid)} ر.س`, tone: 'teal' },
            { label: 'ملغاة', value: String(stats.cancelledCount), tone: 'navy' },
            { label: 'إجمالي المطالبات', value: String(stats.total), tone: 'navy' },
          ]} />

          <section className={voucherSectionClass}>
            <h2 className={voucherSectionTitleClass}>سجل المطالبات</h2>
            <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_160px_150px_150px]">
              <div>
                <label className={voucherLabelClass} htmlFor="claim-search">بحث</label>
                <input id="claim-search" type="search" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="رقم، عميل، مشروع، عقد أو بيان…" className={voucherInputClass} />
              </div>
              <div>
                <label className={voucherLabelClass} htmlFor="claim-status-filter">الحالة</label>
                <select id="claim-status-filter" value={statusFilter} onChange={e => setStatusFilter(e.target.value as typeof statusFilter)} className={voucherInputClass}>
                  <option value="all">كل الحالات</option>
                  {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <div>
                <label className={voucherLabelClass} htmlFor="claim-from">من تاريخ</label>
                <input id="claim-from" type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} className={voucherInputClass} />
              </div>
              <div>
                <label className={voucherLabelClass} htmlFor="claim-to">إلى تاريخ</label>
                <input id="claim-to" type="date" value={toDate} onChange={e => setToDate(e.target.value)} className={voucherInputClass} />
              </div>
            </div>
            {fromDate && toDate && fromDate > toDate && (
              <p role="alert" className="mb-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900">
                تاريخ البداية بعد تاريخ النهاية؛ لن تظهر نتائج حتى تصحح النطاق.
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse">
                <thead><tr>
                  <th className={voucherThClass}>رقم المطالبة</th><th className={voucherThClass}>العميل</th>
                  <th className={voucherThClass}>المشروع / العقد</th><th className={voucherThClass}>البيان</th>
                  <th className={voucherThClass}>المبلغ (ر.س)</th><th className={voucherThClass}>التاريخ</th>
                  <th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراءات</th>
                </tr></thead>
                <tbody>
                  {filteredClaims.length ? pageSlice<any>(filteredClaims, listPage).map((claim: any) => {
                    const status = claim.status || 'pending';
                    return (
                      <tr key={claim.id} className="hover:bg-slate-50">
                        <td dir="ltr" className={`${voucherTdClass} text-right font-black text-brand-navy`}>{claim.number || '—'}</td>
                        <td className={`${voucherTdClass} max-w-[180px] truncate font-bold`}>{claim.customerName || '—'}</td>
                        <td className={`${voucherTdClass} max-w-[200px] truncate`}>
                          {claim.projectName || '—'}
                          {claim.contractNumber && <span dir="ltr" className="block text-[11px] font-bold text-slate-500">{claim.contractNumber}</span>}
                        </td>
                        <td className={`${voucherTdClass} max-w-[240px] truncate`}>{claim.description || '—'}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right font-black tabular-nums`}>{formatInvoiceMoney(Number(claim.claimAmount) || 0)}</td>
                        <td dir="ltr" className={`${voucherTdClass} text-right tabular-nums`}>{String(claim.date || '').slice(0, 10) || '—'}</td>
                        <td className={voucherTdClass}><VoucherBadge tone={statusTone(status)}>{statusLabels[status as FinancialClaim['status']] || status}</VoucherBadge></td>
                        <td className={voucherTdClass}>
                          <div className="flex gap-1">
                            <button type="button" title="فتح وتعديل المطالبة" aria-label={`تعديل ${claim.number}`} onClick={() => handleEdit(claim)} className={voucherIconBtnClass}><Edit size={15} /></button>
                            <button type="button" title="طباعة المطالبة المحفوظة" aria-label={`طباعة ${claim.number}`} onClick={() => handleEdit(claim, true)} className={voucherIconBtnClass}><Printer size={15} /></button>
                            <button type="button" title="حذف المطالبة" aria-label={`حذف ${claim.number}`} onClick={() => handleDelete(claim)} className={`${voucherIconBtnClass} text-red-700 hover:bg-red-50`}><Trash2 size={15} /></button>
                          </div>
                        </td>
                      </tr>
                    );
                  }) : (
                    <tr><td colSpan={8} className="px-2 py-10 text-center font-bold text-slate-500">
                      {claimList.length ? 'لا مطالبات مطابقة للبحث أو الفلاتر.' : 'لا توجد مطالبات مسجلة بعد. أنشئ أول مطالبة من الزر أعلاه.'}
                    </td></tr>
                  )}
                </tbody>
                {filteredClaims.length > 0 && (
                  <tfoot><tr className="bg-slate-100 font-black text-brand-navy">
                    <td colSpan={4} className="border-t border-slate-300 px-2 py-2">إجمالي المعروض ({filteredClaims.length})</td>
                    <td dir="ltr" className="border-t border-slate-300 px-2 py-2 text-right tabular-nums">
                      {formatInvoiceMoney(filteredClaims.reduce((sum: number, c: any) => sum + (Number(c.claimAmount) || 0), 0))}
                    </td>
                    <td colSpan={3} className="border-t border-slate-300" />
                  </tr></tfoot>
                )}
              </table>
              <ListPager total={filteredClaims.length} page={listPage} onPage={setListPage} />
            </div>
          </section>
        </div>
      </div>
    );
  }

  const bankAccounts = config.bankAccounts || [];
  return (
    <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
      {shellHeader('محرر المطالبة المالية', (
        <>
          <VoucherBadge tone={statusTone(currentClaim.status)}>{statusLabels[currentClaim.status] || currentClaim.status}</VoucherBadge>
          <button type="button" onClick={() => void handleBack()} className={voucherBtnClass}><ArrowRight size={15} />رجوع للمطالبات</button>
          <ShareButton
            disabled={isDirty || saving}
            disabledTitle="احفظ المطالبة أولًا"
            elementId="printable-area"
            fileName={`مطالبة_مالية_${currentClaim.number}`}
            documentTitle={`مطالبة مالية رقم ${currentClaim.number}`}
            recipientName={currentClaim.customerName}
            documentType="invoice"
            className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded"
          />
          <button type="button" disabled={isDirty || saving} title={isDirty ? 'احفظ المطالبة أولًا لتفعيل الطباعة' : 'طباعة المطالبة'} onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}>
            <Printer size={15} />طباعة / PDF
          </button>
          <button type="button" onClick={handleSave} disabled={saving} className={voucherBtnPrimaryClass}>
            <Save size={15} />{saving ? 'جارٍ الحفظ…' : 'حفظ المطالبة'}
          </button>
        </>
      ))}

      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 [&>*]:min-w-0">
        <p role="status" className={`no-print rounded border px-2.5 py-1.5 text-xs font-bold ${isDirty ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
          {saving ? 'جارٍ حفظ المطالبة…' : isDirty ? 'احفظ المطالبة أولًا لتفعيل الطباعة والمشاركة.' : 'المطالبة محفوظة. الطباعة والمشاركة متاحتان.'}
        </p>
        {validationErrors.length > 0 && (
          <ul className="no-print m-0 list-disc rounded border border-red-200 bg-red-50 px-6 py-2 text-xs font-bold text-red-800">
            {validationErrors.map(error => <li key={error}>{error}</li>)}
          </ul>
        )}

        <div className="grid items-start gap-3 [&>*]:min-w-0 xl:grid-cols-[420px_minmax(0,1fr)]">
          <div className="no-print grid gap-3">
            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>بيانات المطالبة</h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-number">رقم المطالبة *</label>
                  <input id="claim-number" dir="ltr" value={currentClaim.number} onChange={e => update({ number: e.target.value })} className={`${voucherInputClass} text-right`} />
                </div>
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-date">التاريخ *</label>
                  <input id="claim-date" type="date" value={currentClaim.date} onChange={e => update({ date: e.target.value })} className={voucherInputClass} />
                </div>
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-status">الحالة</label>
                  <select id="claim-status" value={currentClaim.status} onChange={e => update({ status: e.target.value as FinancialClaim['status'] })} className={voucherInputClass}>
                    {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-amount">المبلغ المطلوب (ر.س) *</label>
                  <input id="claim-amount" type="number" min="0" step="0.01" inputMode="decimal" value={currentClaim.claimAmount || ''} onChange={e => update({ claimAmount: Number(e.target.value) || 0 })} className={voucherInputClass} />
                </div>
              </div>
            </section>

            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>سند القبض المرتبط</h2>
              <label className={voucherLabelClass} htmlFor="claim-receipt">سند قبض (إلزامي عند حالة «مسددة»)</label>
              <select id="claim-receipt" value={currentClaim.receiptNumber || ''}
                onChange={e => {
                  const receipt = (receipts || []).find((r: any) => r.number === e.target.value);
                  update({ receiptNumber: e.target.value || undefined, receiptId: receipt?.id || receipt?.number });
                }} className={voucherInputClass}>
                <option value="">— بلا سند مرتبط —</option>
                {(receipts || []).map((receipt: any) => (
                  <option key={receipt.id || receipt.number} value={receipt.number}>
                    {receipt.number} — {receipt.receivedFrom} — {formatInvoiceMoney(Number(receipt.amount) || 0)} ر.س
                  </option>
                ))}
              </select>
              {contractRemaining !== null && (
                <p className="m-0 mt-2 text-xs font-bold text-slate-600">
                  المتبقي من قيمة العقد {linkedContract?.number}: {formatInvoiceMoney(Math.max(0, contractRemaining))} ر.س
                </p>
              )}
            </section>

            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>العميل والمشروع</h2>
              <div className="grid gap-2.5">
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-customer-select">عميل مسجل (اختياري)</label>
                  <select id="claim-customer-select" value={currentClaim.customerId || ''} onChange={e => handleCustomerSelect(e.target.value)} className={voucherInputClass}>
                    <option value="">— إدخال يدوي —</option>
                    {(customers || []).map((customer: any) => (
                      <option key={customer.id} value={customer.id}>{customer.fullName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-customer">اسم العميل *</label>
                  <input id="claim-customer" value={currentClaim.customerName} onChange={e => update({ customerName: e.target.value })} className={voucherInputClass} />
                </div>
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-contract">العقد المرتبط (اختياري)</label>
                  <select id="claim-contract" value={currentClaim.contractId || ''} onChange={e => handleContractSelect(e.target.value)} className={voucherInputClass}>
                    <option value="">— بلا عقد مرتبط —</option>
                    {contractOptions.map((contract: any) => (
                      <option key={contract.id} value={contract.id}>
                        {contract.number || contract.id}{contract.secondPartyName ? ` — ${contract.secondPartyName}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-project-link">المشروع المرتبط (اختياري)</label>
                  <select id="claim-project-link" value={currentClaim.projectId || ''} onChange={e => handleProjectSelect(e.target.value)} className={voucherInputClass}>
                    <option value="">— بلا مشروع مرتبط —</option>
                    {projectOptions.map((project: any) => (
                      <option key={project.id} value={project.id}>
                        {project.number ? `${project.number} · ` : ''}{project.name}{project.clientName ? ` — ${project.clientName}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-project">اسم المشروع / الموقع في المطالبة</label>
                  <input id="claim-project" value={currentClaim.projectName} onChange={e => update({ projectName: e.target.value })} className={voucherInputClass} />
                </div>
              </div>
            </section>

            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>البيان والملاحظات</h2>
              <div className="grid gap-2.5">
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-description">بيان الدفعة *</label>
                  <textarea id="claim-description" rows={4} value={currentClaim.description} onChange={e => update({ description: e.target.value })} placeholder="مثال: الدفعة الثانية — توريد المواد" className={voucherInputClass} />
                </div>
                <div>
                  <label className={voucherLabelClass} htmlFor="claim-notes">ملاحظات ختامية</label>
                  <textarea id="claim-notes" rows={4} value={currentClaim.notes || ''} onChange={e => update({ notes: e.target.value })} className={voucherInputClass} />
                </div>
                {!bankAccounts.length && (
                  <p className="m-0 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900">
                    لا توجد حسابات بنكية في ملف الشركة؛ لن يظهر قسم التحويل في المطالبة المطبوعة.
                  </p>
                )}
              </div>
            </section>
          </div>

          {/* Printed claim: same JEELCO Finance language as VoucherPrint. */}
          <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-voucher relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
            {isDirty && (
              <div className="jf-draft-banner mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">
                مسودة غير محفوظة — لا تُعتمد للمطالبة
              </div>
            )}
            <header className="flex flex-wrap items-center justify-between gap-3 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
              <div className="flex min-w-0 items-center gap-3">
                {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1" />}
                <div className="min-w-0">
                  <b className="block break-words text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
                  <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — جيلكو المالية | JEELCO Finance</div>
                </div>
              </div>
              {(config.commercialRegistration || config.taxNumber) && (
                <div className="text-left text-[11px] font-bold text-brand-navy-soft">
                  {config.commercialRegistration && <div>سجل تجاري<br /><b dir="ltr" className="text-[13px] text-white">{config.commercialRegistration}</b></div>}
                  {config.taxNumber && <div>الرقم الضريبي<br /><b dir="ltr" className="text-[13px] text-white">{config.taxNumber}</b></div>}
                </div>
              )}
            </header>

            <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">مطالبة مالية</h2></div>
            <div className="mb-3.5 flex flex-wrap justify-center gap-x-6 gap-y-1 font-extrabold text-slate-600">
              <span>رقم المطالبة: <b dir="ltr" className="text-brand-navy">{currentClaim.number || '—'}</b></span>
              <span>التاريخ: <b dir="ltr" className="text-brand-navy">{currentClaim.date || '—'}</b></span>
              <span>الحالة: <b className="text-brand-navy">{statusLabels[currentClaim.status] || currentClaim.status}</b></span>
            </div>

            <dl className="m-0 overflow-hidden rounded border border-slate-300">
              {[
                ['السادة', currentClaim.customerName || '—'],
                ...(currentClaim.projectName ? [['المشروع / الموقع', currentClaim.projectName]] : []),
                ...(currentClaim.contractNumber ? [['رقم العقد', currentClaim.contractNumber]] : []),
                ...(currentClaim.receiptNumber ? [['سند القبض', currentClaim.receiptNumber]] : []),
              ].map(([label, value]) => (
                <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr]">
                  <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                  <dd className="m-0 break-words px-3 py-2 font-bold">{value}</dd>
                </div>
              ))}
            </dl>

            <p className="mb-1 mt-4 text-center font-bold">السلام عليكم ورحمة الله وبركاته،،،</p>
            <p className="m-0 text-center font-bold text-slate-600">نأمل من سعادتكم التكرم بصرف الدفعة المستحقة وذلك عن:</p>

            {/* Description flows as a block (not one table row) so a long
                statement breaks across pages instead of leaving page 1 blank. */}
            <div className="mt-3 overflow-hidden rounded border border-slate-300">
              <div className="bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-600">تفاصيل الدفعة / البيان</div>
              <p className="m-0 whitespace-pre-line break-words px-3 py-3 font-bold leading-6">
                {currentClaim.description || '—'}
              </p>
              <div className="jf-keep flex flex-wrap items-center justify-between gap-2 border-t border-slate-300 bg-brand-teal-soft px-3 py-2">
                <span className="font-black text-brand-navy">المبلغ المستحق (ر.س)</span>
                <span dir="ltr" className="whitespace-nowrap text-xl font-black tabular-nums text-brand-teal-dark">
                  {formatInvoiceMoney(currentClaim.claimAmount)}
                </span>
              </div>
              <p className="m-0 border-t border-slate-200 px-3 py-2 text-center font-bold">
                <span className="text-slate-500">المبلغ كتابة: </span>
                <span className="text-brand-navy">{currentClaim.claimAmount > 0 ? amountInArabicWords(currentClaim.claimAmount) : '—'}</span>
              </p>
            </div>

            {currentClaim.notes?.trim() && (
              <p className="mb-0 mt-3 whitespace-pre-line break-words text-justify font-bold leading-6 text-slate-600">{currentClaim.notes}</p>
            )}

            {bankAccounts.length > 0 && (
              <section className="jf-keep mt-4">
                <h3 className="m-0 mb-2 border-b-2 border-brand-teal pb-1.5 text-sm font-black text-brand-navy">بيانات التحويل البنكي</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {bankAccounts.map((bank, index) => (
                    <div key={bank.id || index} className="rounded border border-slate-300 px-3 py-2">
                      <b className="block break-words text-brand-navy">{bank.bankName}</b>
                      {bank.accountNumber && <div dir="ltr" className="break-all text-left font-bold tabular-nums">Account: {bank.accountNumber}</div>}
                      {bank.iban && <div dir="ltr" className="break-all text-left font-bold tabular-nums">IBAN: {bank.iban}</div>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            <div className="jf-voucher-end jf-keep pt-2 mt-8 print:mt-2">
              {config.stamp && (
                <img src={config.stamp} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-16 print:w-16" />
              )}
              <div className="mt-9 grid grid-cols-2 gap-5 text-center font-extrabold text-slate-600 print:mt-4">
                <div className="border-t border-slate-400 pt-1.5">الإدارة المالية</div>
                <div className="border-t border-slate-400 pt-1.5">الختم والتوقيع</div>
              </div>
              {(config.contactPhone || config.contactEmail || config.website || config.footerText) && (
                <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500">
                  <span className="break-words">{config.footerText}</span>
                  <span dir="ltr" className="break-all">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
                </footer>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
