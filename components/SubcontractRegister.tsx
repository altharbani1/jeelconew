import React, { useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { ChevronDown, FileText, FolderOpen, Printer, X } from 'lucide-react';
import { Subcontract } from '../types';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { voucherBtnClass, voucherBtnNavyClass, voucherFontStyle, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

const statuses = {
  draft: { label: 'مسودة', style: 'bg-slate-100 text-slate-600 border-slate-200' },
  active: { label: 'قيد التنفيذ', style: 'bg-[#e0f2f1] text-brand-teal-dark border-[#bcdcdc]' },
  completed: { label: 'مكتمل', style: 'bg-green-100 text-green-800 border-green-200' },
  cancelled: { label: 'ملغي', style: 'bg-red-100 text-red-800 border-red-200' }
};
export function SubcontractRegister({ contracts, selectedId, onSelect, onRemove, canManage, busy }: {
  onRemove: (contract: Subcontract) => void; canManage: boolean; busy: boolean;
  contracts: Subcontract[]; selectedId: string | null; onSelect: (id: string | null) => void;
}) {
  const [printing, setPrinting] = useState(false);
  const { page: listPage, setPage: setListPage } = useListPage([contracts.length]);
  const visibleContracts = pageSlice(contracts, listPage);
  const money = (value: number) => Number(value || 0).toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const paid = (c: Subcontract) => (c.payments || []).filter(p => p.status === 'paid').reduce((sum,p) => sum + Number(p.amount),0);
  return <section style={voucherFontStyle} className="overflow-hidden rounded-md border border-slate-300 bg-white text-[13px] text-brand-ink" aria-label="جدول عقود الباطن">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-3 py-2">
      <div className="flex items-center gap-2 border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy"><FileText size={15} className="text-brand-teal" /> العقود والالتزامات</div>
      <span className="text-xs font-extrabold text-slate-500">القيم بالريال السعودي · افتح العقد لإدارة المستخلصات والمرفقات</span>
      <button type="button" disabled={!contracts.length} onClick={() => setPrinting(true)} className={voucherBtnNavyClass}><Printer size={15} /> طباعة السجل</button>
    </div>
    <div className="hidden md:block overflow-x-auto"><table className="w-full min-w-[980px] border-collapse">
      <thead><tr>{['العقد / المشروع','المقاول','الحالة','قيمة العقد','مستخلصات مسددة','الإنجاز','نهاية العقد','التفاصيل'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
      <tbody>{visibleContracts.map(c => {
        const status = statuses[c.status] || statuses.draft;
        const progress = Math.min(100,Math.max(0,Number(c.progressPercentage || 0)));
        return <tr key={c.id} className={selectedId === c.id ? 'bg-brand-teal-soft' : 'hover:bg-slate-50'}>
          <td className={voucherTdClass + ' whitespace-normal'}><span className="block break-all font-black text-brand-navy" dir="ltr">{c.number}</span><span className="mt-0.5 block text-xs font-bold text-slate-500">{c.projectName || '—'}</span></td>
          <td className={voucherTdClass + ' whitespace-normal font-bold'}>{c.subcontractorName}</td>
          <td className={voucherTdClass + ' whitespace-normal'}><span className={'inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-black '+status.style}>{status.label}</span></td>
          <td className={voucherTdClass + ' font-black tabular-nums'}>{money(c.totalAmount)}</td>
          <td className={voucherTdClass + ' tabular-nums'}>{money(paid(c))}</td>
          <td className={voucherTdClass + ' min-w-[110px]'}><div className="text-xs tabular-nums mb-1">{progress}%</div><div role="progressbar" aria-label={'إنجاز العقد '+c.number} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-brand-teal" style={{width:progress+'%'}} /></div></td>
          <td className={voucherTdClass + ' tabular-nums'} dir="ltr">{c.endDate || '—'}</td>
          <td className={voucherTdClass + ' whitespace-normal'}><button aria-expanded={selectedId === c.id} aria-controls="subcontract-detail" onClick={() => onSelect(selectedId === c.id ? null : c.id)} className={voucherBtnClass}>{selectedId === c.id ? 'إغلاق' : 'فتح العقد'}<ChevronDown size={14}/></button><button disabled={!canManage || busy} onClick={() => onRemove(c)} className="ms-1.5 inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8">{c.archived ? 'استعادة' : 'إزالة'}</button></td>
        </tr>;
      })}</tbody>
    </table></div>
    <div className="divide-y divide-slate-200 md:hidden">{visibleContracts.map(c => <div key={c.id} className="space-y-2 p-3">
      <div className="flex justify-between gap-3"><span className="break-all font-black text-brand-navy" dir="ltr">{c.number}</span><span className={'inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-black '+(statuses[c.status] || statuses.draft).style}>{(statuses[c.status] || statuses.draft).label}</span></div>
      <p className="break-words font-bold">{c.subcontractorName} <span className="text-slate-500">· {c.projectName}</span></p>
      <div className="flex flex-wrap justify-between gap-2 text-xs font-bold text-slate-500"><span>القيمة <b className="text-slate-800">{money(c.totalAmount)}</b></span><span>الإنجاز {Math.min(100,Math.max(0,c.progressPercentage || 0))}%</span></div>
      <button aria-expanded={selectedId === c.id} onClick={() => onSelect(selectedId === c.id ? null : c.id)} className={`${voucherBtnClass} w-full`}>{selectedId === c.id ? 'إغلاق التفاصيل' : 'فتح تفاصيل العقد'}</button><button disabled={!canManage || busy} onClick={() => onRemove(c)} className="inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45">{c.archived ? 'استعادة العقد' : 'حذف / أرشفة'}</button>
    </div>)}</div>
    <ListPager total={contracts.length} page={listPage} onPage={setListPage} />
    {!contracts.length && <div className="px-3 py-10 text-center"><FolderOpen size={32} className="mx-auto text-slate-300 mb-3"/><p className="font-black text-slate-600">لا توجد عقود مطابقة</p><p className="mt-1 text-xs text-slate-500">غيّر البحث أو حالة العقد لعرض النتائج.</p></div>}
    <div className="border-t border-slate-300 bg-slate-50 px-3 py-2 text-xs font-extrabold text-slate-500">{contracts.length} عقد · إجمالي قيمة العقود الظاهرة: <span className="font-black text-brand-navy tabular-nums">{money(contracts.reduce((sum,c) => sum+Number(c.totalAmount || 0),0))}</span> ر.س</div>
    {printing && <div className="fixed inset-0 z-[9999] overflow-y-auto bg-brand-surface p-2 print:static print:overflow-visible print:bg-white print:p-0 sm:p-4" dir="rtl">
      {/* Landscape register: central Page Border via @page jf-finance-landscape in index.html. */}
      <style>{`body #root .jf-print-doc-landscape { page: jf-finance-landscape !important; }
        @page jf-finance-landscape { size: A4 landscape; margin: 12mm 10mm 14mm; }
        @media print {
          body:has(.jf-subcontract-register) #root *:not(:has(.jf-subcontract-register)):not(.jf-subcontract-register):not(.jf-subcontract-register *) { display: none !important; }
          body #root .jf-subcontract-register { width: auto !important; max-width: none !important; margin: 0 !important; border: 0 !important; padding: 0 !important; }
          body #root .jf-subcontract-register .overflow-x-auto { overflow: visible !important; }
          .register-table { min-width: 0 !important; table-layout: fixed; font-size: 10.5px !important; }
          .register-table th, .register-table td { white-space: normal !important; overflow-wrap: anywhere !important; padding: 4px !important; }
          .register-table thead { display: table-header-group; }
          .register-table tfoot { display: table-row-group; }
          .register-table tr { break-inside: avoid; }
        }`}</style>
      <div className="no-print mx-auto mb-3 flex max-w-[297mm] flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-black text-brand-navy">سجل عقود مقاولي الباطن — {contracts.length} عقد</h3>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة A4 أفقي</button>
          <button type="button" title="إغلاق" aria-label="إغلاق المعاينة" onClick={() => setPrinting(false)} className={voucherBtnClass}><X size={16} /></button>
        </div>
      </div>
      <div id="printable-area" dir="rtl" style={voucherFontStyle} className="jf-print-doc-landscape jf-subcontract-register relative mx-auto w-full max-w-[297mm] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
          <div><b className="text-[17px] font-black">جيلكو للمصاعد</b><div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — إدارة عقود ومقاولي الباطن</div></div>
          <div className="text-left text-[11px] font-bold text-brand-navy-soft">تاريخ الإصدار<br /><b className="text-[13px] text-white">{new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { dateStyle: 'full', timeZone: 'Asia/Riyadh' }).format(new Date())}</b></div>
        </header>
        <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">سجل عقود مقاولي الباطن</h2>
        <p className="mt-1 text-xs font-extrabold text-slate-500">{contracts.length} عقد حسب التصفية الحالية · القيم بالريال السعودي</p></div>
        <div className="mt-3 overflow-x-auto rounded-md border border-slate-300"><table className="register-table w-full min-w-[1050px] border-collapse">
          <colgroup><col style={{ width: '17%' }} /><col style={{ width: '17%' }} /><col style={{ width: '9%' }} /><col style={{ width: '12%' }} /><col style={{ width: '12%' }} /><col style={{ width: '12%' }} /><col style={{ width: '7%' }} /><col style={{ width: '7%' }} /><col style={{ width: '7%' }} /></colgroup>
          <thead><tr>{['العقد / المشروع','المقاول','الحالة','قيمة العقد','مستخلصات مسددة','المتبقي','الإنجاز','بداية العقد','نهاية العقد'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
          <tbody>{contracts.map(c => <tr key={c.id}>
            <td className={voucherTdClass + ' whitespace-normal'}><b className="block break-all font-black text-brand-navy" dir="ltr">{c.number}</b><span className="mt-0.5 block text-[10px] text-slate-500">{c.projectName || '—'}</span></td>
            <td className={voucherTdClass + ' whitespace-normal font-bold'}>{c.subcontractorName}</td>
            <td className={voucherTdClass + ' whitespace-normal'}>{(statuses[c.status] || statuses.draft).label}</td>
            <td className={voucherTdClass + ' font-black tabular-nums'}>{money(c.totalAmount)}</td>
            <td className={voucherTdClass + ' tabular-nums'}>{money(paid(c))}</td>
            <td className={voucherTdClass + ' tabular-nums'}>{money(Number(c.totalAmount || 0) - paid(c))}</td>
            <td className={voucherTdClass + ' tabular-nums'}>{Math.min(100, Math.max(0, Number(c.progressPercentage || 0)))}%</td>
            <td className={voucherTdClass + ' tabular-nums'} dir="ltr">{c.startDate || '—'}</td>
            <td className={voucherTdClass + ' tabular-nums'} dir="ltr">{c.endDate || '—'}</td>
          </tr>)}</tbody>
          <tfoot><tr className="bg-slate-100 font-black">
            <td colSpan={3} className={voucherTdClass + ' whitespace-normal'}>الإجمالي ({contracts.length} عقد)</td>
            <td className={voucherTdClass + ' tabular-nums'}>{money(contracts.reduce((sum, c) => sum + Number(c.totalAmount || 0), 0))}</td>
            <td className={voucherTdClass + ' tabular-nums'}>{money(contracts.reduce((sum, c) => sum + paid(c), 0))}</td>
            <td className={voucherTdClass + ' tabular-nums'}>{money(contracts.reduce((sum, c) => sum + Number(c.totalAmount || 0) - paid(c), 0))}</td>
            <td colSpan={3} className={voucherTdClass}>—</td>
          </tr></tfoot>
        </table></div>
        <div className="jf-keep mt-8 grid grid-cols-1 gap-6 text-center font-extrabold text-slate-600 sm:grid-cols-3">
          <div className="border-t border-slate-400 pt-1.5">إعداد</div>
          <div className="border-t border-slate-400 pt-1.5">مراجعة الإدارة المالية</div>
          <div className="border-t border-slate-400 pt-1.5">اعتماد الإدارة</div>
        </div>
        <p className="mt-4 text-center text-[11px] font-bold text-slate-500">سجل مستخرج آليًا من نظام جيلكو للمصاعد · القيم بالريال السعودي</p>
      </div>
    </div>}
  </section>;
}
