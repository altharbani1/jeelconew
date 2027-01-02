import React, { useEffect, useMemo, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { CalendarDays, FileText, Printer, Search, X } from 'lucide-react';
import { Subcontract, SubcontractAccountEntry, Subcontractor } from '../types';
import { subcontractService } from '../services/subcontractService';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { VoucherStats, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

type Bucket = 'payable' | 'advance' | 'retention';
const buckets: Bucket[] = ['payable', 'advance', 'retention'];
const bucketLabels: Record<Bucket, string> = { payable: 'ذمم مستحقة للمقاول', advance: 'دفعات مقدمة غير مستردة', retention: 'استبقاء محتجز' };
const rowLabels: Record<SubcontractAccountEntry['type'], string> = { certificate: 'مستخلص', payment: 'سداد', voucher: 'سند صرف', deduction: 'خصم', contract: 'عقد' };

export function SubcontractStatement({ contractor, contracts, onClose }: { contractor: Subcontractor; contracts: Subcontract[]; onClose: () => void }) {
  const { user } = useSupabaseAuth();
  const [rows, setRows] = useState<SubcontractAccountEntry[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    const linkedContracts = contracts.filter(contract => contract.subcontractorId === contractor.id);
    if (!user?.company_id) { setLoading(false); setError('لا توجد شركة مرتبطة بالمستخدم الحالي.'); return; }
    setLoading(true); setError('');
    void Promise.all(linkedContracts.map(async contract => {
      const entries = await subcontractService.accountStatement(user.company_id!, contract.id);
      return entries.map(entry => ({ ...entry, contractNumber: contract.number, projectName: contract.projectName || '—' }));
    })).then(results => {
      if (cancelled) return;
      setRows(results.flat().sort((a, b) => a.date.localeCompare(b.date) || a.contractNumber!.localeCompare(b.contractNumber!) || a.number.localeCompare(b.number)));
    }).catch(e => { if (!cancelled) setError(e.message || 'تعذر تحميل كشف الحساب'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [contractor.id, contracts, user?.company_id]);

  const format = (value: number) => Number(value || 0).toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dateLabel = (date: string) => date ? new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { dateStyle: 'medium', timeZone: 'Asia/Riyadh' }).format(new Date(`${date}T12:00:00`)) : '—';
  const invalidRange = Boolean(fromDate && toDate && fromDate > toDate);

  const statement = useMemo(() => {
    const balance = (): Record<Bucket, number> => ({ payable: 0, advance: 0, retention: 0 });
    const opening = balance();
    const inRange = rows.filter(row => {
      if (fromDate && row.date < fromDate) { opening[row.bucket || 'payable'] += row.debit - row.credit; return false; }
      return (!fromDate || row.date >= fromDate) && (!toDate || row.date <= toDate);
    });
    const running = { ...opening };
    const periodRows = inRange.map(row => {
      const bucket = row.bucket || 'payable';
      running[bucket] += row.debit - row.credit;
      return { ...row, bucket, balance: running[bucket] };
    });
    const closing = { ...running };
    const search = query.trim().toLocaleLowerCase('ar');
    const visibleRows = search ? periodRows.filter(row => [row.contractNumber, row.projectName, row.number, row.description, rowLabels[row.type], bucketLabels[row.bucket]].some(value => value?.toLocaleLowerCase('ar').includes(search))) : periodRows;
    return { opening, closing, periodRows, visibleRows };
  }, [rows, fromDate, toDate, query]);

  const printStatement = () => { if (!loading && !error && !invalidRange && !query.trim()) void printDocument(); };
  return <div style={voucherFontStyle} className="fixed inset-0 z-[9999] overflow-y-auto bg-black/50 p-2 text-[13px] text-brand-ink sm:p-3 print:static print:overflow-visible print:bg-white print:p-0" dir="rtl">
    {/* Landscape sheet: the central Page Border must be added for
        @page jf-finance-landscape in index.html (same border/margin boxes as
        jf-finance); this component only names the page and its size/margins. */}
    <style>{`body #root .jf-print-doc-landscape { page: jf-finance-landscape !important; }
    @page jf-finance-landscape { size: A4 landscape; margin: 12mm 10mm 14mm; }
    @media print { body { background: #fff !important; }
      body:has(.jf-print-doc-landscape) #root *:not(:has(.jf-print-doc-landscape)):not(.jf-print-doc-landscape):not(.jf-print-doc-landscape *) { display: none !important; }
      .statement-screen { max-width: none !important; margin: 0 !important; }
      body #root .statement-paper { width: auto !important; max-width: none !important; margin: 0 !important; border: 0 !important; border-radius: 0 !important; padding: 0 !important; overflow: visible !important; }
      body #root .statement-paper .overflow-x-auto { overflow: visible !important; }
      body #root .statement-info { grid-template-columns: repeat(4, 1fr) !important; }
      body #root .statement-stats > div { grid-template-columns: repeat(3, 1fr) !important; }
      .statement-table { min-width: 0 !important; table-layout: fixed; font-size: 10.5px !important; }
      .statement-table th, .statement-table td { white-space: normal !important; overflow-wrap: anywhere !important; padding: 4px !important; }
      .statement-table thead { display: table-header-group; }
      .statement-table tr { break-inside: avoid; }
      .statement-paper h1 { font-size: 19px !important; } .statement-info { margin-block: 2mm !important; padding: 2mm !important; } .statement-stats { margin-bottom: 2mm !important; } .statement-footer { break-inside: avoid; margin-top: 2.5mm !important; padding-top: 2mm !important; }
      .statement-footer .mx-auto { margin-top: 4mm !important; }
      body #root .statement-note { margin-top: 1.5mm !important; }
    }`}</style>
    <div className="statement-screen mx-auto grid max-w-[1400px] gap-3">
      <div className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border border-slate-300 bg-white px-3 py-2 rounded-md">
        <h2 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><FileText size={17} className="text-brand-teal" /> كشف حساب مقاول الباطن</h2>
        <div className="flex gap-2"><button title={query.trim() ? 'امسح بحث الحركة أولًا لطباعة الكشف كاملًا' : 'طباعة كشف A4'} onClick={printStatement} disabled={loading || !!error || invalidRange || Boolean(query.trim())} className={voucherBtnNavyClass}><Printer size={15} /> طباعة كشف A4</button><button onClick={onClose} aria-label="إغلاق" title="إغلاق" className={voucherBtnClass}><X size={16} /></button></div>
      </div>

      <section id="printable-area" className="statement-paper jf-print-doc-landscape relative mx-auto w-full rounded-md border border-slate-400 bg-white p-3.5 print:border-0 print:p-0">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
          <div>
            <b className="text-[17px] font-black">جيلكو للمصاعد</b>
            <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — إدارة عقود ومقاولي الباطن</div>
          </div>
          <div className="text-left text-[11px] font-bold text-brand-navy-soft">
            <div>تاريخ الإصدار <b className="text-white">{new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { dateStyle: 'full', timeZone: 'Asia/Riyadh' }).format(new Date())}</b></div>
            <div className="tabular-nums">{fromDate || toDate ? `${dateLabel(fromDate)} — ${dateLabel(toDate)}` : 'كافة الحركات المسجلة'}</div>
          </div>
        </header>
        <div className="mt-4 text-center"><h1 className="m-0 text-[22px] font-black text-brand-navy">كشف حساب مقاول الباطن</h1></div>

        <div className="statement-info my-3 grid gap-2 rounded border border-slate-300 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="text-[11px] font-extrabold text-slate-500">اسم المقاول</p><p className="mt-0.5 break-words text-base font-black text-brand-navy">{contractor.name}</p></div>
          <div><p className="text-[11px] font-extrabold text-slate-500">الهاتف</p><p className="mt-0.5 break-all font-bold text-slate-800" dir="ltr">{contractor.phone || '—'}</p></div>
          <div><p className="text-[11px] font-extrabold text-slate-500">الرقم الضريبي / الهوية</p><p className="mt-0.5 break-all font-bold tabular-nums text-slate-800">{contractor.vatNumber || '—'}</p></div>
          <div><p className="text-[11px] font-extrabold text-slate-500">العقود المرتبطة</p><p className="mt-0.5 break-all font-bold text-slate-800">{contracts.filter(contract => contract.subcontractorId === contractor.id).length} عقد</p></div>
        </div>

        <div className="no-print mb-3 flex flex-wrap items-end gap-2 rounded-md border border-slate-300 bg-white p-3">
          <label className="min-w-40 flex-1"><span className={voucherLabelClass + ' inline-flex items-center gap-1'}><CalendarDays size={14} /> من تاريخ</span><input type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} className={voucherInputClass} /></label>
          <label className="min-w-40 flex-1"><span className={voucherLabelClass + ' inline-flex items-center gap-1'}><CalendarDays size={14} /> إلى تاريخ</span><input type="date" value={toDate} onChange={event => setToDate(event.target.value)} className={voucherInputClass} /></label>
          <label className="relative min-w-52 flex-[2]"><span className={voucherLabelClass}>بحث في الحركة</span><Search size={15} className="pointer-events-none absolute end-2.5 top-9 text-slate-400" /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="رقم المستخلص، العقد، المشروع أو البيان" className={`${voucherInputClass} pe-8`} /></label>
          <button onClick={() => { setFromDate(''); setToDate(''); setQuery(''); }} className={voucherBtnClass}>إعادة ضبط</button>
          {invalidRange && <p role="alert" className="w-full text-xs font-extrabold text-red-700">تاريخ البداية يجب أن يسبق تاريخ النهاية.</p>}
          {query.trim() && <p role="status" className="w-full text-xs font-extrabold text-amber-800">البحث يصفّي العرض فقط؛ امسحه لطباعة الكشف كاملًا بأرصدته.</p>}
        </div>

        {loading ? <div className="rounded border border-slate-300 bg-slate-50 px-3 py-10 text-center font-black text-slate-500">جارٍ تحميل كشف الحساب…</div> : error ? <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">{error}</div> : <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">ملخص الأرصدة الختامية (ر.س)</h3><span className="text-xs font-extrabold text-slate-500">{statement.periodRows.length} حركة ضمن الفترة · افتتاحي: ذمم {format(statement.opening.payable)} · مقدمة {format(statement.opening.advance)} · استبقاء {format(statement.opening.retention)}</span></div>
          <div className="statement-stats mb-3"><VoucherStats items={buckets.map(bucket => ({ label: bucketLabels[bucket], value: format(statement.closing[bucket]), tone: bucket === 'payable' ? 'red' as const : bucket === 'advance' ? 'teal' as const : 'navy' as const }))} /></div>

          <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">تفاصيل الحركات</h3><p className="text-[11px] font-extrabold text-slate-500">الأرصدة محسوبة لكل حساب فرعي على حدة</p></div>
          <div className="overflow-x-auto rounded-md border border-slate-300"><table className="statement-table w-full min-w-[1050px] border-collapse">
            <colgroup><col style={{ width: '13%' }} /><col style={{ width: '14%' }} /><col style={{ width: '9%' }} /><col style={{ width: '28%' }} /><col style={{ width: '12%' }} /><col style={{ width: '8%' }} /><col style={{ width: '8%' }} /><col style={{ width: '8%' }} /></colgroup>
            <thead><tr>{['التاريخ','رقم العقد / المشروع','المرجع','البيان والتفاصيل','الحساب','مدين','دائن','الرصيد'].map(label => <th key={label} className={voucherThClass}>{label}</th>)}</tr></thead>
            <tbody>
              {statement.visibleRows.map(row => <tr key={`${row.type}-${row.referenceId}`} className="align-top hover:bg-slate-50">
                <td className={voucherTdClass}>{dateLabel(row.date)}</td>
                <td className={voucherTdClass + ' whitespace-normal'}><b className="block break-all font-black text-brand-navy">{row.contractNumber || '—'}</b><span className="mt-1 block max-w-44 text-[10px] text-slate-500">{row.projectName || '—'}</span></td>
                <td className={voucherTdClass + ' font-bold tabular-nums'}>{row.number}</td>
                <td className={voucherTdClass + ' min-w-64 whitespace-normal'}><b className="block text-slate-800">{row.description}</b>{row.certificateBreakdown && <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[10px] font-bold text-slate-600"><span>أعمال: {format(row.certificateBreakdown.grossWorkValue)}</span><span>ضريبة: {format(row.certificateBreakdown.vatAmount)}</span><span>استبقاء: {format(row.certificateBreakdown.retentionAmount)}</span><span>استرداد مقدّم: {format(row.certificateBreakdown.advanceRecoveryAmount)}</span><span>خصومات: {format(row.certificateBreakdown.deductionsAmount)}</span><span className="font-black text-brand-navy">الصافي: {format(row.debit)} ر.س</span></div>}</td>
                <td className={voucherTdClass}><span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ${row.bucket === 'payable' ? 'bg-red-100 text-red-800' : row.bucket === 'advance' ? 'bg-[#e0f2f1] text-brand-teal-dark' : 'bg-amber-100 text-amber-800'}`}>{bucketLabels[row.bucket]}</span><span className="mt-2 block text-[10px] text-slate-500">{rowLabels[row.type]}</span></td>
                <td className="whitespace-nowrap px-3 py-3 tabular-nums tabular-nums">{row.debit ? format(row.debit) : '—'}</td><td className="whitespace-nowrap px-3 py-3 tabular-nums tabular-nums">{row.credit ? format(row.credit) : '—'}</td><td className={voucherTdClass + ' font-black tabular-nums text-brand-navy'}>{format(row.balance)}</td>
              </tr>)}
              {!statement.visibleRows.length && <tr><td colSpan={8} className="px-3 py-10 text-center font-black text-slate-500">{statement.periodRows.length ? 'لا توجد حركات تطابق البحث.' : 'لا توجد حركات مالية معتمدة ضمن الفترة المحددة.'}</td></tr>}
            </tbody>
          </table></div>

          <div className="statement-footer jf-keep mt-6 grid grid-cols-1 gap-4 border-t border-slate-300 pt-4 text-center text-xs font-extrabold text-slate-600 sm:grid-cols-3"><div><p>إعداد الحسابات</p><div className="mx-auto mt-10 w-full max-w-36 border-b border-slate-400" /></div><div><p>مراجعة الإدارة المالية</p><div className="mx-auto mt-10 w-full max-w-36 border-b border-slate-400" /></div><div><p>مصادقة المقاول</p><div className="mx-auto mt-10 w-full max-w-36 border-b border-slate-400" /></div></div>
          <p className="statement-note mt-4 text-center text-[11px] font-bold text-slate-500">كشف مستخرج آليًا من الحركات المعتمدة في نظام جيلكو للمصاعد · القيم بالريال السعودي</p>
        </>}
      </section>
    </div>
  </div>;
}
