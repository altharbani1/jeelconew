import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Clock3, FilePenLine, ShieldCheck, Trash2, X } from 'lucide-react';
import { supabase } from '../services/supabaseClient';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useConfirm } from './AppFeedback.tsx';
import {
  CHANGE_REQUEST_STATUS_LABELS, changeRequestAgeHours, changeRequestDiffRows,
  isChangeRequestOverdue, sortChangeRequests, summarizeChangeRequests,
} from '../lib/changeRequests.mjs';
import {
  voucherBtnClass, voucherBtnPrimaryClass, voucherFontStyle, voucherInputClass,
  voucherLabelClass, voucherSectionClass, voucherSectionTitleClass, VoucherBadge,
} from './VoucherPrint.tsx';

export type ChangeDocumentType = 'invoice' | 'contract';
export type ChangeAction = 'edit' | 'delete';

const fmtValue = (value: any) => {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) && String(value).trim() !== ''
    ? n.toLocaleString('ar-SA', { maximumFractionDigits: 2 })
    : String(value);
};

const ageLabel = (request: any) => {
  const hours = changeRequestAgeHours(request);
  if (hours < 1) return 'منذ أقل من ساعة';
  if (hours < 24) return `منذ ${Math.floor(hours)} ساعة`;
  return `منذ ${Math.floor(hours / 24)} يوم`;
};

export function useChangeRequests() {
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('jilco_change_requests')
        .select('*')
        .order('requested_at', { ascending: false })
        .limit(200);
      if (!error && Array.isArray(data)) setRequests(data);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const channel = supabase.channel('realtime_change_requests')
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'jilco_change_requests' },
        () => { void reload(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [reload]);
  return { requests, loading, reload };
}

/** Permission strip shown on the document screen (approved design 1). */
export const DocumentPermissionStrip: React.FC<{
  documentType: ChangeDocumentType;
}> = ({ documentType }) => {
  const { hasPermission } = useAuth();
  const items: Array<[string, boolean]> = documentType === 'invoice'
    ? [['عرض', hasPermission('view_invoices')], ['إنشاء', hasPermission('create_invoices')],
       ['تعديل', hasPermission('edit_invoices')], ['حذف', hasPermission('delete_invoices')],
       ['طباعة', hasPermission('print_invoices')]]
    : [['عرض', hasPermission('view_contracts')], ['إنشاء', hasPermission('create_contracts')],
       ['تعديل', hasPermission('edit_contracts')], ['حذف', hasPermission('delete_contracts')],
       ['طباعة', hasPermission('print_contracts')]];
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold"
      aria-label="صلاحياتك على هذا المستند">
      <span className="text-slate-500">صلاحياتك:</span>
      {items.map(([label, allowed]) => (
        <span key={label}
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 ${
            allowed
              ? 'border-brand-teal/40 bg-brand-teal/10 text-brand-teal'
              : 'border-red-200 bg-red-50 text-red-600'}`}>
          {allowed ? <Check size={11} /> : <X size={11} />}{label}
        </span>
      ))}
      {(!items[2][1] || !items[3][1]) && (
        <span className="text-slate-500">التعديل والحذف بطلب يوافق عليه المدير</span>
      )}
    </div>
  );
};

interface RequestModalProps {
  documentType: ChangeDocumentType;
  documentLegacyId: string;
  documentNumber?: string;
  initialAction: ChangeAction;
  /** Current values keyed by database column, for before/after. */
  currentValues?: Record<string, any>;
  /** Issued invoice: the server refuses; explain instead of submitting. */
  issuedInvoice?: boolean;
  onClose: () => void;
  onSubmitted?: () => void;
}

const CONTRACT_EDIT_FIELDS: Array<{ key: string; label: string; type: string }> = [
  { key: 'total_value', label: 'إجمالي قيمة العقد شامل الضريبة (ر.س)', type: 'number' },
  { key: 'location', label: 'الموقع', type: 'text' },
  { key: 'expected_delivery_date', label: 'تاريخ التسليم المتوقع', type: 'date' },
  { key: 'internal_notes', label: 'ملاحظات داخلية', type: 'text' },
];

/** Submit-request dialog (approved design 2). Primary action at the top. */
export const ChangeRequestModal: React.FC<RequestModalProps> = ({
  documentType, documentLegacyId, documentNumber, initialAction,
  currentValues = {}, issuedInvoice = false, onClose, onSubmitted,
}) => {
  const [action, setAction] = useState<ChangeAction>(initialAction);
  const [reason, setReason] = useState('');
  const [proposed, setProposed] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const changedFields = useMemo(() => CONTRACT_EDIT_FIELDS.filter(field => {
    const value = proposed[field.key];
    return value !== undefined && value !== ''
      && String(value) !== String(currentValues[field.key] ?? '');
  }), [proposed, currentValues]);

  const submit = async () => {
    if (issuedInvoice) return;
    if (reason.trim().length < 3) { setError('سبب الطلب إلزامي.'); return; }
    const changes: Record<string, any> = {};
    if (action === 'edit') {
      if (documentType === 'contract') {
        for (const field of changedFields) {
          changes[field.key] = field.type === 'number'
            ? Number(proposed[field.key]) : proposed[field.key];
        }
        if (changes.total_value !== undefined) {
          const beforeTax = Math.round((changes.total_value / 1.15) * 100) / 100;
          changes.value_before_tax = beforeTax;
          changes.tax_amount = Math.round((changes.total_value - beforeTax) * 100) / 100;
        }
        if (!Object.keys(changes).length) {
          setError('غيّر قيمة واحدة على الأقل ليظهر الفرق قبل وبعد.'); return;
        }
      } else if (!reason.trim()) {
        setError('صف التعديل المقترح في السبب.'); return;
      }
    }
    setSending(true); setError('');
    const { error: rpcError } = await supabase.rpc('submit_change_request', {
      p_document_type: documentType,
      p_document_legacy_id: documentLegacyId,
      p_action: action,
      p_reason: reason.trim(),
      p_proposed_changes: changes,
    });
    setSending(false);
    if (rpcError) {
      setError(rpcError.message?.includes('Issued invoices')
        ? 'الفاتورة الصادرة لا تُعدَّل ولا تُحذف حتى بموافقة المدير؛ التصحيح بإشعار دائن أو مدين.'
        : rpcError.message?.includes('pending request')
          ? 'يوجد طلب معلق من نفس النوع على هذا المستند.'
          : 'تعذر إرسال الطلب. تحقق من الاتصال ثم أعد المحاولة.');
      return;
    }
    setSent(true);
    onSubmitted?.();
  };

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4"
      role="dialog" aria-modal="true" aria-label="طلب موافقة المدير" style={voucherFontStyle}>
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-lg bg-white shadow-xl sm:rounded-lg">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <h2 className="text-[15px] font-black text-brand-navy">
            {action === 'edit' ? 'طلب تعديل' : 'طلب حذف'}{' '}
            {documentType === 'invoice' ? 'فاتورة' : 'عقد'} {documentNumber || ''}
          </h2>
          <div className="flex items-center gap-2">
            {!issuedInvoice && !sent && (
              <button type="button" disabled={sending} onClick={() => { void submit(); }}
                className={voucherBtnPrimaryClass}>
                <ShieldCheck size={15} /> {sending ? 'جارٍ الإرسال…' : 'إرسال للمدير'}
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="إغلاق"
              className="grid h-9 w-9 place-items-center rounded border border-slate-300 text-slate-600">
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="space-y-3 px-4 py-3">
          {sent ? (
            <p className="rounded border border-brand-teal/40 bg-brand-teal/10 px-3 py-2 text-[13px] font-extrabold text-brand-teal">
              أُرسل طلبك إلى صندوق موافقات المدير. لن يتغير المستند إلا بموافقته،
              وستظهر لك النتيجة في «طلباتي» أسفل شاشة المستندات.
            </p>
          ) : issuedInvoice ? (
            <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] font-bold text-amber-800">
              هذه فاتورة صادرة رسميًا ومقفلة: لا تُعدَّل ولا تُحذف حتى بموافقة المدير.
              التصحيح يكون بإشعار دائن أو مدين مرتبط بها من قسم الفواتير.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="نوع الطلب">
                {(['edit', 'delete'] as ChangeAction[]).map(value => (
                  <button key={value} type="button" role="tab" aria-selected={action === value}
                    onClick={() => setAction(value)}
                    className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded border px-3 text-[13px] font-extrabold ${
                      action === value
                        ? 'border-brand-navy bg-brand-navy text-white'
                        : 'border-slate-300 bg-white text-slate-700'}`}>
                    {value === 'edit' ? <FilePenLine size={15} /> : <Trash2 size={15} />}
                    {value === 'edit' ? 'طلب تعديل' : 'طلب حذف'}
                  </button>
                ))}
              </div>

              {action === 'edit' && documentType === 'contract' && (
                <div className="space-y-2">
                  {CONTRACT_EDIT_FIELDS.map(field => (
                    <div key={field.key}>
                      <label className={voucherLabelClass} htmlFor={`cr-${field.key}`}>
                        {field.label} — الحالي: {fmtValue(currentValues[field.key])}
                      </label>
                      <input id={`cr-${field.key}`} type={field.type} inputMode={field.type === 'number' ? 'decimal' : undefined}
                        className={voucherInputClass}
                        value={proposed[field.key] ?? ''}
                        placeholder={fmtValue(currentValues[field.key])}
                        onChange={e => setProposed(prev => ({ ...prev, [field.key]: e.target.value }))} />
                    </div>
                  ))}
                  {changedFields.length > 0 && (
                    <table className="w-full text-[12px] font-bold">
                      <thead><tr className="text-slate-500">
                        <th className="py-1 text-right">البند</th>
                        <th className="py-1 text-right">قبل</th>
                        <th className="py-1 text-right">بعد</th>
                      </tr></thead>
                      <tbody>
                        {changedFields.map(field => (
                          <tr key={field.key} className="border-t border-slate-200">
                            <td className="py-1">{field.label}</td>
                            <td className="py-1 tabular-nums">{fmtValue(currentValues[field.key])}</td>
                            <td className="py-1 font-black text-brand-teal tabular-nums">
                              {fmtValue(proposed[field.key])}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
              {action === 'delete' && (
                <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-bold text-red-700">
                  الحذف بعد الموافقة إلغاء ناعم قابل للاسترجاع، لا محو نهائي.
                  {documentType === 'contract' && ' العقد المعتمد أو الساري يُلغى بسبب الطلب.'}
                </p>
              )}

              <div>
                <label className={voucherLabelClass} htmlFor="cr-reason">سبب الطلب (إلزامي)</label>
                <textarea id="cr-reason" rows={3} className={voucherInputClass}
                  value={reason} onChange={e => setReason(e.target.value)}
                  placeholder="مثال: خصم 10% متفق عليه لم يُحتسب في قيمة العقد" />
              </div>
              <p className="text-[11px] font-bold text-slate-500">
                التنفيذ يتم مرة واحدة على هذا المستند فقط بعد موافقة المدير،
                ولا يفتح لك صلاحية تعديل أو حذف عامة.
              </p>
              {error && (
                <p className="rounded border border-red-300 bg-red-50 px-3 py-2 text-[12px] font-extrabold text-red-700">
                  {error}</p>
              )}
              <button type="button" disabled={sending} onClick={() => { void submit(); }}
                className={`${voucherBtnPrimaryClass} w-full`}>
                <ShieldCheck size={15} /> {sending ? 'جارٍ الإرسال…' : 'إرسال للمدير'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};

/** My requests with their outcome, shown to the requester. */
export const MyChangeRequests: React.FC = () => {
  const { currentUser } = useAuth();
  const { requests } = useChangeRequests();
  const mine = requests.filter(r => r.requested_by === currentUser?.id);
  if (!mine.length) return null;
  return (
    <section className={voucherSectionClass} aria-label="طلباتي" style={voucherFontStyle}>
      <h2 className={voucherSectionTitleClass}>طلباتي لموافقة المدير ({mine.length})</h2>
      <ul className="space-y-2">
        {sortChangeRequests(mine).slice(0, 10).map(request => (
          <li key={request.id}
            className="flex flex-wrap items-center gap-2 rounded border border-slate-200 px-3 py-2 text-[12px] font-bold">
            <span className="font-black text-brand-navy">
              {request.action === 'edit' ? 'تعديل' : 'حذف'}{' '}
              {request.document_type === 'invoice' ? 'فاتورة' : 'عقد'} {request.document_number || ''}
            </span>
            <VoucherBadge tone={request.status === 'executed' ? 'ok'
              : request.status === 'rejected' ? 'out' : 'draft'}>
              {CHANGE_REQUEST_STATUS_LABELS[request.status] || request.status}
            </VoucherBadge>
            <span className="text-slate-500">{ageLabel(request)}</span>
            {request.status === 'rejected' && request.decision_reason && (
              <span className="text-red-600">سبب الرفض: {request.decision_reason}</span>
            )}
            {request.status === 'executed' && request.decided_by_name && (
              <span className="text-slate-500">وافق: {request.decided_by_name}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};

/** Manager inbox (approved design 3), embedded in the manager dashboard. */
export const ChangeRequestInbox: React.FC<{
  onOpenDocument?: (documentType: ChangeDocumentType) => void;
}> = ({ onOpenDocument }) => {
  const confirmAction = useConfirm();
  const { currentUser } = useAuth();
  const { requests, reload } = useChangeRequests();
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const summary = useMemo(() => summarizeChangeRequests(requests), [requests]);
  const ordered = useMemo(() => sortChangeRequests(requests), [requests]);

  const decide = async (request: any, decision: 'approved' | 'rejected') => {
    let reason = '';
    if (decision === 'rejected') {
      reason = window.prompt('سبب رفض الطلب (يصل للطالب):')?.trim() || '';
      if (reason.length < 3) return;
    } else if (!(await confirmAction({
      title: request.action === 'edit' ? 'الموافقة على التعديل وتنفيذه' : 'الموافقة على الحذف الناعم وتنفيذه',
      message: `الموافقة تنفذ ${request.action === 'edit' ? 'التعديل' : 'الحذف الناعم'} الآن على `
        + `${request.document_type === 'invoice' ? 'الفاتورة' : 'العقد'} ${request.document_number || ''} مرة واحدة.`,
      confirmLabel: 'الموافقة والتنفيذ',
      danger: request.action !== 'edit',
    }))) {
      return;
    }
    setBusyId(request.id); setError('');
    const { error: rpcError } = await supabase.rpc('decide_change_request', {
      p_request_id: request.id, p_decision: decision, p_reason: reason,
    });
    setBusyId('');
    if (rpcError) {
      setError(rpcError.message?.includes('own request')
        ? 'لا يمكنك الموافقة على طلبك بنفسك؛ يلزم مدير آخر.'
        : rpcError.message?.includes('already decided')
          ? 'هذا الطلب حُسم مسبقًا.'
          : 'تعذر تنفيذ القرار. أعد المحاولة.');
      return;
    }
    void reload();
  };

  const restore = async (request: any) => {
    if (!(await confirmAction({ title: 'استرجاع المستند المحذوف', message: 'سيُسترجع المستند المحذوف ناعمًا إلى حالته قبل الحذف.', confirmLabel: 'استرجاع المستند' }))) return;
    setBusyId(request.id); setError('');
    const { error: rpcError } = await supabase.rpc(
      'restore_change_request_document', { p_request_id: request.id });
    setBusyId('');
    if (rpcError) { setError('تعذر الاسترجاع.'); return; }
    void reload();
  };

  return (
    <section className={voucherSectionClass} aria-label="صندوق موافقات المدير"
      style={voucherFontStyle}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={voucherSectionTitleClass}>
          صندوق موافقات المدير — طلبات التعديل والحذف ({summary.pending} معلقة)
        </h2>
        <span className="text-[11px] font-extrabold text-slate-500">
          لا توافق على طلبك بنفسك — فصل مهام مفروض خادميًا
        </span>
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2 text-center lg:grid-cols-4">
        {[
          ['طلبات معلقة', summary.pending, 'text-brand-navy'],
          ['متأخرة +24 ساعة', summary.overdue, summary.overdue ? 'text-red-600' : 'text-brand-navy'],
          ['موافقات هذا الأسبوع', summary.approvedThisWeek, 'text-brand-teal'],
          ['رفض هذا الأسبوع', summary.rejectedThisWeek, 'text-slate-600'],
        ].map(([label, value, tone]) => (
          <div key={label as string} className="rounded border border-slate-200 bg-slate-50 px-2 py-2">
            <span className={`block text-[20px] font-black tabular-nums ${tone}`}>{value}</span>
            <span className="text-[11px] font-extrabold text-slate-500">{label}</span>
          </div>
        ))}
      </div>
      {error && (
        <p className="mb-2 rounded border border-red-300 bg-red-50 px-3 py-2 text-[12px] font-extrabold text-red-700">
          {error}</p>
      )}
      {!ordered.length ? (
        <p className="py-3 text-center text-xs font-bold text-slate-400">
          لا طلبات تعديل أو حذف حتى الآن.</p>
      ) : (
        <ul className="space-y-2">
          {ordered.slice(0, 20).map(request => {
            const mine = request.requested_by === currentUser?.id;
            const diff = changeRequestDiffRows(request);
            return (
              <li key={request.id}
                className={`rounded border px-3 py-2 ${
                  isChangeRequestOverdue(request)
                    ? 'border-red-300 bg-red-50/50' : 'border-slate-200'}`}>
                <div className="flex flex-wrap items-center gap-2 text-[12px] font-bold">
                  <span className="text-[13px] font-black text-brand-navy">
                    {request.action === 'edit' ? 'طلب تعديل' : 'طلب حذف'}{' '}
                    {request.document_type === 'invoice' ? 'فاتورة' : 'عقد'}{' '}
                    {request.document_number || request.document_legacy_id}
                  </span>
                  <VoucherBadge tone={request.status === 'executed' ? 'ok'
                    : request.status === 'rejected' ? 'out' : 'draft'}>
                    {CHANGE_REQUEST_STATUS_LABELS[request.status] || request.status}
                  </VoucherBadge>
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    <Clock3 size={12} /> {ageLabel(request)}
                    {isChangeRequestOverdue(request) && (
                      <span className="font-black text-red-600">متأخر</span>)}
                  </span>
                  <span className="text-slate-500">
                    الطالب: {request.requested_by_name || '—'}{mine ? ' (أنت)' : ''}
                  </span>
                </div>
                <p className="mt-1 text-[12px] font-bold text-slate-700">
                  السبب: {request.reason}</p>
                {diff.length > 0 && (
                  <table className="mt-1 w-full max-w-xl text-[12px] font-bold">
                    <tbody>
                      {diff.map(row => (
                        <tr key={row.field} className="border-t border-slate-200">
                          <td className="py-1">{row.label}</td>
                          <td className="py-1 tabular-nums text-slate-500">{fmtValue(row.before)}</td>
                          <td className="py-1 tabular-nums font-black text-brand-teal">
                            ← {fmtValue(row.after)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {request.status !== 'pending' && (
                  <p className="mt-1 text-[11px] font-bold text-slate-500">
                    {request.decided_by_name && `القرار: ${request.decided_by_name}`}
                    {request.decision_reason && ` — ${request.decision_reason}`}
                    {request.execution_result?.amendment
                      && ` — نُفّذ كملحق ${request.execution_result.amendment}`}
                    {request.execution_result?.soft_deleted && ' — حذف ناعم قابل للاسترجاع'}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  {request.status === 'pending' && (
                    <>
                      <button type="button" disabled={busyId === request.id || mine}
                        title={mine ? 'لا توافق على طلبك بنفسك' : undefined}
                        onClick={() => { void decide(request, 'approved'); }}
                        className={voucherBtnPrimaryClass}>
                        <Check size={15} /> موافقة وتنفيذ
                      </button>
                      <button type="button" disabled={busyId === request.id || mine}
                        title={mine ? 'لا تحسم طلبك بنفسك' : undefined}
                        onClick={() => { void decide(request, 'rejected'); }}
                        className={`${voucherBtnClass} border-red-300 text-red-700 hover:bg-red-50`}>
                        <X size={15} /> رفض بسبب
                      </button>
                    </>
                  )}
                  {request.status === 'executed' && request.action === 'delete' && (
                    <button type="button" disabled={busyId === request.id}
                      onClick={() => { void restore(request); }} className={voucherBtnClass}>
                      استرجاع المستند
                    </button>
                  )}
                  {onOpenDocument && (
                    <button type="button" className={voucherBtnClass}
                      onClick={() => onOpenDocument(request.document_type)}>
                      فتح المستند
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
