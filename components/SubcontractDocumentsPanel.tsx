import React, { useEffect, useMemo, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { BookOpenCheck, ClipboardCheck, FileCheck2, FileText, Plus, Printer, Receipt, Search, X } from 'lucide-react';
import { Subcontract, Subcontractor, SubcontractVoucherType } from '../types';
import { useSubcontract } from '../contexts/SubcontractContext';
import { useManager } from '../contexts/ManagerContext';
import { useConfirm } from './AppFeedback.tsx';
import { VoucherStats, VoucherBadge, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

type DocumentType = 'statement' | 'voucher' | 'work_order' | 'receiving';
type DocumentStatus = 'draft' | 'issued' | 'approved' | 'paid' | 'cancelled';
type DocumentRecord = {
  id: string; number: string; type: DocumentType; status: DocumentStatus; archived?: boolean;
  subcontractId?: string; subcontractorId?: string; title: string; date: string;
  voucherKind?: SubcontractVoucherType; amount?: number; description: string; notes?: string; bankAccountId?: string;
  extra?: Array<[string, string]>;
};
const voucherKindLabels: Record<string, string> = { payment: 'سداد ذمم', advance: 'دفعة مقدمة', retention_release: 'رد استبقاء', deduction: 'خصم' };
const methodLabels: Record<string, string> = { cash: 'نقدًا', transfer: 'تحويل بنكي', check: 'شيك' };
const receiptTypeLabels: Record<string, string> = { material: 'استلام مواد', work: 'استلام أعمال', partial: 'استلام جزئي', final: 'استلام نهائي' };

const labels: Record<DocumentType, string> = { statement: 'كشف حساب', voucher: 'سند صرف', work_order: 'أمر عمل', receiving: 'أمر استلام' };
const icons: Record<DocumentType, React.ReactNode> = { statement: <FileText size={17} />, voucher: <Receipt size={17} />, work_order: <ClipboardCheck size={17} />, receiving: <FileCheck2 size={17} /> };
const statusLabels: Record<DocumentStatus, string> = { draft: 'مسودة', issued: 'صادر', approved: 'معتمد', paid: 'مدفوع', cancelled: 'ملغي' };

export const SubcontractDocumentsPanel: React.FC<{ subcontracts: Subcontract[]; subcontractors: Subcontractor[]; canManage: boolean }> = ({ subcontracts, subcontractors, canManage }) => {
  const confirmAction = useConfirm();
  const { workOrders, receipts, vouchers, saveWorkOrder, saveReceipt, saveVoucher, postVoucher, voucherAction, canFinance, canEngineer, busy, getAccountStatement, deleteVoucher, setArchive } = useSubcontract();
  const { bankAccounts: ledgerAccounts } = useManager();
  const [records, setRecords] = useState<DocumentRecord[]>([]);
  const [typeFilter, setTypeFilter] = useState<DocumentType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<DocumentStatus | 'all'>('all');
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [query, setQuery] = useState('');
  const [showArchivedVouchers, setShowArchivedVouchers] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [printing, setPrinting] = useState<DocumentRecord | null>(null);
  const [draft, setDraft] = useState<Partial<DocumentRecord>>({ type: canEngineer ? 'work_order' : 'voucher', status: 'draft', date: new Date().toISOString().slice(0, 10) });

  useEffect(() => {
    const load = async () => {
      const statementRows = (await Promise.all(subcontracts.map(async (contract) => {
        try {
          const entries = await getAccountStatement(contract.id);
          const total = entries.filter(entry => (entry.bucket || 'payable') === 'payable').reduce((sum, entry) => sum + entry.debit - entry.credit, 0);
          return { id: `statement-${contract.id}`, number: `ST-${contract.number}`, type: 'statement' as const, status: 'approved' as const, subcontractId: contract.id, subcontractorId: contract.subcontractorId, title: 'كشف حساب مقاول', date: contract.date, amount: total, extra: [['رقم العقد', contract.number], ['المشروع', contract.projectName || '—'], ['عدد الحركات', String(entries.length)], ['القيمة المعروضة', 'صافي الذمم المستحقة للمقاول']], description: entries.map(entry => `${entry.date} — ${entry.bucket === 'advance' ? 'دفعات مقدمة' : entry.bucket === 'retention' ? 'استبقاء' : 'ذمم'} — ${entry.description}: ${(entry.debit - entry.credit).toLocaleString('ar-SA', { minimumFractionDigits: 2 })} ر.س`).join('\n') || 'لا توجد حركة مالية بعد' };
        } catch { setLoadError('تعذر تحميل كشف حساب بعض العقود؛ بقية المستندات ظاهرة.'); return null; }
      }))).filter(Boolean) as DocumentRecord[];
      const fromBackend: DocumentRecord[] = [
      ...statementRows,
      ...workOrders.map((r: any) => ({ id: r.id, number: r.number, type: 'work_order' as const, status: r.status === 'issued' ? 'issued' as const : r.status === 'cancelled' ? 'cancelled' as const : 'draft' as const, subcontractId: r.subcontractId, subcontractorId: r.subcontractorId, title: r.title, date: r.issueDate, amount: Number(r.estimatedAmount || 0), description: r.scopeOfWork, notes: r.notes, extra: [['رقم العقد', subcontracts.find(c => c.id === r.subcontractId)?.number || '—'], ['المشروع', subcontracts.find(c => c.id === r.subcontractId)?.projectName || '—'], ['تاريخ الاستحقاق', r.dueDate || '—'], ['المسند إليه', r.assignedTo || '—']] as Array<[string, string]> })),
      ...receipts.map((r: any) => ({ id: r.id, number: r.number, type: 'receiving' as const, status: r.status === 'accepted' ? 'approved' as const : r.status === 'rejected' ? 'cancelled' as const : 'draft' as const, subcontractId: r.subcontractId, subcontractorId: subcontracts.find(c => c.id === r.subcontractId)?.subcontractorId, title: 'محضر استلام', date: r.receiptDate, amount: Number(r.amount || 0), description: r.description, notes: r.notes, extra: [['رقم العقد', subcontracts.find(c => c.id === r.subcontractId)?.number || '—'], ['نوع الاستلام', receiptTypeLabels[r.type] || r.type || '—'], ['الكمية', r.quantity != null ? String(r.quantity) : '—'], ['استلم بواسطة', r.receivedBy || '—'], ['اعتمد بواسطة', r.acceptedBy || '—']] as Array<[string, string]> })),
      ...vouchers.map((r: any) => ({ id: r.id, number: r.number, type: 'voucher' as const, archived: !!r.archived, status: r.status === 'paid' ? 'paid' as const : r.status === 'approved' ? 'approved' as const : r.status === 'cancelled' ? 'cancelled' as const : 'draft' as const, subcontractId: r.subcontractId, subcontractorId: subcontracts.find(c => c.id === r.subcontractId)?.subcontractorId, title: 'سند صرف', date: r.voucherDate, amount: Number(r.amount || 0), description: r.description, extra: [['رقم العقد', subcontracts.find(c => c.id === r.subcontractId)?.number || '—'], ['نوع السند', voucherKindLabels[r.type] || r.type || '—'], ['طريقة الدفع', methodLabels[r.paymentMethod] || '—'], ['رقم المرجع', r.referenceNumber || '—'], ['تاريخ الصرف', r.paymentDate || 'لم يُصرف']] as Array<[string, string]> }))
      ];
      setRecords(fromBackend);
    };
    void load();
  }, [workOrders, receipts, vouchers, subcontracts, getAccountStatement]);
  const selectedContract = subcontracts.find(c => c.id === draft.subcontractId);
  const filtered = useMemo(() => records.filter(r => (showArchivedVouchers ? r.type === 'voucher' && r.archived : !r.archived) && (typeFilter === 'all' || r.type === typeFilter) && (statusFilter === 'all' || r.status === statusFilter) && `${r.number} ${r.title} ${r.description} ${subcontractors.find(x => x.id === r.subcontractorId)?.name || subcontracts.find(c => c.id === r.subcontractId)?.subcontractorName || ''}`.toLowerCase().includes(query.trim().toLowerCase())), [records, typeFilter, statusFilter, query, showArchivedVouchers, subcontractors, subcontracts]);
  const createDocument = () => {
    if (!draft.title?.trim() || !draft.description?.trim()) { setFormError('أدخل عنوان المستند ووصفه قبل الحفظ.'); return; }
    const type = (draft.type || 'work_order') as DocumentType;
    if ((type === 'voucher' && !canFinance) || (['receiving','work_order'].includes(type) && !canEngineer)) { setFormError('لا تملك صلاحية إنشاء هذا النوع من المستندات.'); return; }
    if (type !== 'statement' && !draft.subcontractId) { setFormError('اختر عقد مقاول الباطن المرتبط بالمستند قبل الحفظ.'); return; }
    if (!Number.isFinite(Number(draft.amount || 0)) || Number(draft.amount || 0) < 0 || (type === 'voucher' && Number(draft.amount || 0) <= 0)) { setFormError('قيمة السند يجب أن تكون أكبر من صفر، وقيم بقية المستندات لا تكون سالبة.'); return; }
    if (type === 'statement') { setFormError('كشف الحساب يُستخرج تلقائيًا من الحركات المالية؛ اختره من القائمة.'); return; }
    const prefix = type === 'voucher' ? 'PV' : type === 'work_order' ? 'WO' : type === 'receiving' ? 'GRN' : 'ST';
    const id = crypto.randomUUID();
    const number = `${prefix}-${new Date().getFullYear()}-${crypto.randomUUID()}`;
    const date = draft.date || new Date().toISOString().slice(0, 10);
    const common = { id, number, subcontractId: draft.subcontractId || '', subcontractorId: selectedContract?.subcontractorId || '', notes: draft.notes?.trim() };
    const action = type === 'work_order'
      ? saveWorkOrder({ ...common, title: draft.title.trim(), scopeOfWork: draft.description.trim(), status: draft.status === 'issued' ? 'issued' : 'draft', issueDate: date, estimatedAmount: Number(draft.amount || 0) })
      : type === 'receiving'
        ? saveReceipt({ ...common, receiptDate: date, description: draft.description.trim(), amount: Number(draft.amount || 0), status: draft.status === 'approved' ? 'accepted' : 'draft', type: 'work' })
        : type === 'voucher'
          ? saveVoucher({ ...common, voucherDate: date, description: draft.description.trim(), amount: Number(draft.amount || 0), status: 'draft', type: draft.voucherKind || 'payment', bankAccountId: draft.bankAccountId || undefined })
          : Promise.resolve(false);
    setFormError('');
    void action.then(ok => { if (ok !== false) { setShowForm(false); setDraft({ type: canEngineer ? 'work_order' : 'voucher', status: 'draft', date: new Date().toISOString().slice(0, 10) }); } });
  };
  const removeVoucher = async (record: DocumentRecord) => {
    const voucher = vouchers.find(v => v.id === record.id);
    if (!voucher || !canManage || busy) return;
    if (voucher.archived) { await setArchive('voucher', voucher.id, false); return; }
    const draft = voucher.status === 'draft';
    if (!(await confirmAction(draft
      ? { title: 'حذف سند المسودة نهائيًا', message: 'سيُحذف سند المسودة نهائيًا ولا يمكن التراجع عن هذا الحذف.', confirmLabel: 'حذف السند', danger: true }
      : { title: 'أرشفة السند', message: 'سيُؤرشف السند ويُخفى من القائمة. ستبقى قيوده وكشف الحساب محفوظة ويمكن استعادته.', confirmLabel: 'أرشفة السند', danger: true }))) return;
    if (draft) await deleteVoucher(voucher.id);
    else await setArchive('voucher', voucher.id, true);
  };
  const contractorName = (r: DocumentRecord) => subcontractors.find(s => s.id === r.subcontractorId)?.name || subcontracts.find(c => c.id === r.subcontractId)?.subcontractorName || 'غير محدد';
  return <section className="grid gap-3" dir="rtl" style={voucherFontStyle}>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-2">
        <div><h2 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">مستندات مقاول الباطن</h2>
        <p className="mt-1 text-xs font-extrabold text-slate-500">كشف حساب، سندات، أوامر عمل ومحاضر استلام في مكان واحد</p></div>
        <button disabled={busy || (!canEngineer && !canFinance)} onClick={() => { setFormError(''); setShowForm(true); }} className={voucherBtnPrimaryClass}><Plus size={15} /> مستند جديد</button>
    </div>
    <VoucherStats items={(Object.keys(labels) as DocumentType[]).map(t => ({ label: labels[t], value: String(records.filter(r => r.type === t && !r.archived).length), tone: t === 'voucher' ? 'teal' as const : 'navy' as const }))} />
    {loadError && <p role="alert" className="rounded border border-amber-200 bg-amber-50 px-3 py-2 font-bold text-amber-900">{loadError}</p>}
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="تصفية بنوع المستند">
        <button type="button" aria-pressed={typeFilter === 'all'} onClick={() => setTypeFilter('all')} className={`min-h-10 rounded border px-3.5 py-1.5 text-[13px] font-extrabold sm:min-h-8 ${typeFilter === 'all' ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600'}`}>كل المستندات</button>
        {(Object.keys(labels) as DocumentType[]).map(t => (
            <button key={t} type="button" aria-pressed={typeFilter === t} onClick={() => setTypeFilter(typeFilter === t ? 'all' : t)} className={`inline-flex min-h-10 items-center gap-1.5 rounded border px-3.5 py-1.5 text-[13px] font-extrabold sm:min-h-8 ${typeFilter === t ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600'}`}>{icons[t]} {labels[t]}</button>
        ))}
    </div>
    <label className="flex min-h-10 items-center gap-2 text-[13px] font-extrabold text-slate-600"><input type="checkbox" className="h-4 w-4 accent-brand-teal" checked={showArchivedVouchers} onChange={e => { setShowArchivedVouchers(e.target.checked); setTypeFilter(e.target.checked ? 'voucher' : 'all'); }} /> السندات المؤرشفة ({vouchers.filter(v => v.archived).length})</label>
    <div className="overflow-hidden rounded-md border border-slate-300 bg-white"><div className="grid gap-2 border-b border-slate-300 p-3 sm:grid-cols-3">
        <div className="relative"><Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" /><input type="search" aria-label="بحث في مستندات مقاول الباطن" className={`${voucherInputClass} pe-8`} placeholder="بحث برقم المستند أو العنوان أو المقاول…" value={query} onChange={e => setQuery(e.target.value)} /></div>
        <select aria-label="تصفية بنوع المستند" className={voucherInputClass} value={typeFilter} onChange={e => setTypeFilter(e.target.value as DocumentType | 'all')}><option value="all">كل المستندات</option>{(Object.keys(labels) as DocumentType[]).map(t => <option key={t} value={t}>{labels[t]}</option>)}</select>
        <select aria-label="تصفية بحالة المستند" className={voucherInputClass} value={statusFilter} onChange={e => setStatusFilter(e.target.value as DocumentStatus | 'all')}><option value="all">كل الحالات</option>{(Object.keys(statusLabels) as DocumentStatus[]).map(st => <option key={st} value={st}>{statusLabels[st]}</option>)}</select>
    </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[820px] border-collapse"><thead><tr><th className={voucherThClass}>رقم المستند</th><th className={voucherThClass}>النوع</th><th className={voucherThClass}>المقاول</th><th className={voucherThClass}>التاريخ</th><th className={voucherThClass}>القيمة (ر.س)</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراء</th></tr></thead><tbody>{filtered.map(r => <tr key={r.id} className="hover:bg-slate-50"><td className={voucherTdClass + ' whitespace-normal break-all font-black text-brand-navy'}>{r.number}</td><td className={voucherTdClass}><span className="inline-flex items-center gap-1.5 font-bold text-slate-700">{icons[r.type]} {labels[r.type]}</span></td><td className={voucherTdClass + ' whitespace-normal font-bold'}>{contractorName(r)}</td><td className={voucherTdClass + ' tabular-nums'}>{r.date}</td><td className={voucherTdClass + ' font-black tabular-nums'}>{Number(r.amount || 0).toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td><td className={voucherTdClass}><VoucherBadge tone={r.status === 'approved' || r.status === 'paid' ? 'ok' : r.status === 'issued' ? 'in' : r.status === 'cancelled' ? 'out' : 'draft'}>{statusLabels[r.status] || r.status}</VoucherBadge></td><td className={voucherTdClass + ' whitespace-normal'}><div className="flex flex-wrap gap-1.5"><button title="معاينة وطباعة" onClick={() => setPrinting(r)} className={voucherBtnNavyClass}><Printer size={15} /> طباعة</button>{r.type === 'voucher' && !r.archived && canFinance && <><button disabled={busy} title="ترحيل محاسبي" onClick={() => void postVoucher(r.id)} className={voucherBtnClass}><BookOpenCheck size={17} /></button>{vouchers.find(v => v.id === r.id)?.status === 'draft' && <button disabled={busy} onClick={() => void voucherAction(r.id, 'approve')} className={voucherBtnClass}>اعتماد</button>}{vouchers.find(v => v.id === r.id)?.status === 'approved' && vouchers.find(v => v.id === r.id)?.type !== 'deduction' && <button disabled={busy} onClick={async () => { if (await confirmAction({ title: 'تسجيل السند كمدفوع', message: 'سيُسجّل السند كمدفوع بحوالة بنكية ويُرحّل محاسبيًا.', confirmLabel: 'تسجيل السداد والترحيل', danger: true })) void voucherAction(r.id, 'pay', 'transfer'); }} className={voucherBtnClass}>تسجيل السداد</button>}</>}{r.type === 'voucher' && canManage && <button disabled={busy} onClick={() => void removeVoucher(r)} className="inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8" title={r.archived ? 'استعادة السند' : 'حذف أو أرشفة السند'}>{r.archived ? 'استعادة' : r.status === 'draft' ? 'حذف' : 'أرشفة'}</button>}</div></td></tr>)}</tbody></table>{filtered.length === 0 && <div className="px-3 py-10 text-center"><FileText className="mx-auto mb-2 text-slate-300" size={32} /><p className="font-black text-slate-500">لا توجد مستندات مطابقة للبحث أو التصفية</p></div>}</div>
    </div>
    {showForm && <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 p-2 sm:p-4 print:hidden"><div role="dialog" aria-modal="true" aria-label="إصدار مستند جديد" className="flex max-h-[calc(100dvh-1rem)] w-full max-w-2xl flex-col rounded-md border border-slate-300 bg-white" dir="rtl"><div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2"><h3 className="text-[15px] font-black text-brand-navy">إصدار مستند جديد</h3><div className="flex gap-1.5"><button type="button" disabled={busy} onClick={createDocument} className={voucherBtnPrimaryClass}>{busy ? 'جارٍ الحفظ…' : 'حفظ المستند'}</button><button type="button" title="إغلاق" aria-label="إغلاق" onClick={() => setShowForm(false)} className={voucherBtnClass}><X size={16} /></button></div></div><div className="min-h-0 flex-1 overflow-y-auto p-3">{formError && <p role="alert" className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">{formError}</p>}<div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className={voucherLabelClass}>نوع المستند<select className={voucherInputClass} value={draft.type} onChange={e => setDraft({ ...draft, type: e.target.value as DocumentType })}>{(Object.keys(labels) as DocumentType[]).filter(t => t === 'voucher' ? canFinance : t !== 'statement' && canEngineer).map(t => <option key={t} value={t}>{labels[t]}</option>)}</select></label><label className={voucherLabelClass}>العقد المرتبط<select className={voucherInputClass} value={draft.subcontractId || ''} onChange={e => setDraft({ ...draft, subcontractId: e.target.value })}><option value="">اختر العقد — مطلوب</option>{subcontracts.map(c => <option key={c.id} value={c.id}>{c.number} - {c.subcontractorName}</option>)}</select></label><label className={voucherLabelClass}>عنوان المستند<input className={voucherInputClass} value={draft.title || ''} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="مثال: أمر عمل تركيب" /></label><label className={voucherLabelClass}>التاريخ<input type="date" className={voucherInputClass} value={draft.date || ''} onChange={e => setDraft({ ...draft, date: e.target.value })} /></label><label className={voucherLabelClass}>القيمة (ر.س)<input type="number" min="0" className={voucherInputClass} value={draft.amount || ''} onChange={e => setDraft({ ...draft, amount: Number(e.target.value) })} /></label><label className={voucherLabelClass}>الحالة<select className={voucherInputClass} value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as DocumentStatus })}>{(Object.keys(statusLabels) as DocumentStatus[]).filter(s => ['draft','approved','issued'].includes(s)).map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</select></label><label className={`${voucherLabelClass} sm:col-span-2`}>الوصف<textarea className={`${voucherInputClass} min-h-24`} value={draft.description || ''} onChange={e => setDraft({ ...draft, description: e.target.value })} placeholder="تفاصيل الأعمال أو المواد المستلمة أو سبب الصرف" /></label>{draft.type === 'voucher' && <label className={voucherLabelClass}>نوع السند<select value={draft.voucherKind || 'payment'} onChange={e => setDraft({ ...draft, voucherKind: e.target.value as SubcontractVoucherType })} className={voucherInputClass}><option value="payment">سداد ذمم</option><option value="advance">دفعة مقدمة</option><option value="retention_release">رد استبقاء</option><option value="deduction">خصم</option></select></label>}<label className={`${voucherLabelClass} sm:col-span-2`}>ملاحظات<textarea className={voucherInputClass} value={draft.notes || ''} onChange={e => setDraft({ ...draft, notes: e.target.value })} /></label></div></div><div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-300 bg-slate-50 px-3 py-2"><button type="button" onClick={() => setShowForm(false)} className={voucherBtnClass}>إلغاء</button><button type="button" disabled={busy} onClick={createDocument} className={voucherBtnPrimaryClass}>{busy ? 'جارٍ الحفظ…' : 'حفظ المستند'}</button></div></div></div>}
    {printing && <div className="fixed inset-0 z-[1100] overflow-y-auto bg-brand-surface p-3 print:static print:overflow-visible print:bg-white print:p-0">
      {/* Central Page Border via .jf-print-doc/@page jf-finance; hide the
          module behind the overlay so no blank sheets precede the document. */}
      <style>{`@media print {
        body:has(.jf-subcontract-doc) #root *:not(:has(.jf-subcontract-doc)):not(.jf-subcontract-doc):not(.jf-subcontract-doc *) { display: none !important; }
        body #root .jf-subcontract-doc .jf-doc-body { min-height: 0 !important; }
        body #root .jf-subcontract-doc .jf-doc-signatures { margin-top: 10mm !important; }
      }`}</style>
      <div className="no-print mx-auto mb-3 flex max-w-[860px] flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-black text-brand-navy">{labels[printing.type]} — <span className="break-all">{printing.number}</span></h3>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة A4</button>
          <button type="button" title="إغلاق" aria-label="إغلاق المعاينة" onClick={() => setPrinting(null)} className={voucherBtnClass}><X size={16} /></button>
        </div>
      </div>
      <div id="printable-area" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-subcontract-doc relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
        {printing.status === 'draft' && <div className="jf-draft-banner mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">مسودة — لا تُعتمد للصرف أو التنفيذ قبل الاعتماد</div>}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
          <div><b className="text-[17px] font-black">جيلكو للمصاعد</b><div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — إدارة عقود ومقاولي الباطن</div></div>
          <div className="text-left text-[11px] font-bold text-brand-navy-soft">{labels[printing.type]}<br /><b dir="ltr" className="break-all text-[13px] text-white">{printing.number}</b></div>
        </header>
        <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">{labels[printing.type]}</h2></div>
        <dl className="my-3 overflow-hidden rounded border border-slate-300">
          {[['المقاول', contractorName(printing)], ['التاريخ', printing.date || '—'], ['الحالة', statusLabels[printing.status] || printing.status],
            ['القيمة', `${Number(printing.amount || 0).toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`],
            ...(printing.extra || [])].map(([label, value]) => (
            <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr]">
              <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
              <dd className="m-0 break-words px-3 py-2 font-bold">{value}</dd>
            </div>
          ))}
        </dl>
        <h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">{printing.title}</h3>
        <div className="jf-doc-body min-h-40 whitespace-pre-wrap break-words rounded border border-slate-300 p-3 font-bold leading-7">{printing.description}</div>
        {printing.notes && <div className="mt-3 rounded border border-slate-300 p-3"><b className="font-black text-brand-navy">ملاحظات:</b><p className="mt-1 whitespace-pre-wrap break-words font-bold">{printing.notes}</p></div>}
        <div className="jf-keep jf-doc-signatures mt-10 grid grid-cols-1 gap-6 text-center font-extrabold text-slate-600 sm:grid-cols-3">
          <div className="border-t border-slate-400 pt-1.5">إعداد</div>
          <div className="border-t border-slate-400 pt-1.5">اعتماد الإدارة</div>
          <div className="border-t border-slate-400 pt-1.5">توقيع المقاول</div>
        </div>
      </div>
    </div>}
  </section>;
};
