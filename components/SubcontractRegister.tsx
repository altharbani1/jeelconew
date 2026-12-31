import React from 'react';
import { ChevronDown, FileText, FolderOpen } from 'lucide-react';
import { Subcontract } from '../types';
import { voucherBtnClass, voucherFontStyle, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

const statuses = {
  draft: { label: 'مسودة', style: 'bg-slate-100 text-slate-600 border-slate-200' },
  active: { label: 'قيد التنفيذ', style: 'bg-[#e0f2f1] text-[#065f5b] border-[#bcdcdc]' },
  completed: { label: 'مكتمل', style: 'bg-green-100 text-green-800 border-green-200' },
  cancelled: { label: 'ملغي', style: 'bg-red-100 text-red-800 border-red-200' }
};
export function SubcontractRegister({ contracts, selectedId, onSelect, onRemove, canManage, busy }: {
  onRemove: (contract: Subcontract) => void; canManage: boolean; busy: boolean;
  contracts: Subcontract[]; selectedId: string | null; onSelect: (id: string | null) => void;
}) {
  const money = (value: number) => Number(value || 0).toLocaleString('ar-SA', { maximumFractionDigits: 2 });
  const paid = (c: Subcontract) => (c.payments || []).filter(p => p.status === 'paid').reduce((sum,p) => sum + Number(p.amount),0);
  return <section style={voucherFontStyle} className="overflow-hidden rounded-md border border-slate-300 bg-white text-[13px] text-[#14202e]" aria-label="جدول عقود الباطن">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-3 py-2">
      <div className="flex items-center gap-2 border-b-2 border-[#087474] pb-1 text-sm font-black text-[#1b2b5b]"><FileText size={15} className="text-[#087474]" /> العقود والالتزامات</div>
      <span className="text-xs font-extrabold text-slate-500">القيم بالريال السعودي · افتح العقد لإدارة المستخلصات والمرفقات</span>
    </div>
    <div className="hidden md:block overflow-x-auto"><table className="w-full min-w-[980px] border-collapse">
      <thead><tr>{['العقد / المشروع','المقاول','الحالة','قيمة العقد','مستخلصات مسددة','الإنجاز','نهاية العقد','التفاصيل'].map(h => <th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
      <tbody>{contracts.map(c => {
        const status = statuses[c.status] || statuses.draft;
        const progress = Math.min(100,Math.max(0,Number(c.progressPercentage || 0)));
        return <tr key={c.id} className={selectedId === c.id ? 'bg-[#eef6f6]' : 'hover:bg-slate-50'}>
          <td className={voucherTdClass + ' whitespace-normal'}><span className="block break-all font-black text-[#1b2b5b]" dir="ltr">{c.number}</span><span className="mt-0.5 block text-xs font-bold text-slate-500">{c.projectName || '—'}</span></td>
          <td className={voucherTdClass + ' whitespace-normal font-bold'}>{c.subcontractorName}</td>
          <td className={voucherTdClass + ' whitespace-normal'}><span className={'inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-black '+status.style}>{status.label}</span></td>
          <td className={voucherTdClass + ' font-black tabular-nums'}>{money(c.totalAmount)}</td>
          <td className={voucherTdClass + ' tabular-nums'}>{money(paid(c))}</td>
          <td className={voucherTdClass + ' min-w-[110px]'}><div className="text-xs tabular-nums mb-1">{progress}%</div><div role="progressbar" aria-label={'إنجاز العقد '+c.number} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-[#087474]" style={{width:progress+'%'}} /></div></td>
          <td className={voucherTdClass + ' tabular-nums'} dir="ltr">{c.endDate || '—'}</td>
          <td className={voucherTdClass + ' whitespace-normal'}><button aria-expanded={selectedId === c.id} aria-controls="subcontract-detail" onClick={() => onSelect(selectedId === c.id ? null : c.id)} className={voucherBtnClass}>{selectedId === c.id ? 'إغلاق' : 'فتح العقد'}<ChevronDown size={14}/></button><button disabled={!canManage || busy} onClick={() => onRemove(c)} className="ms-1.5 inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8">{c.archived ? 'استعادة' : 'إزالة'}</button></td>
        </tr>;
      })}</tbody>
    </table></div>
    <div className="divide-y divide-slate-200 md:hidden">{contracts.map(c => <div key={c.id} className="space-y-2 p-3">
      <div className="flex justify-between gap-3"><span className="break-all font-black text-[#1b2b5b]" dir="ltr">{c.number}</span><span className={'inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-black '+(statuses[c.status] || statuses.draft).style}>{(statuses[c.status] || statuses.draft).label}</span></div>
      <p className="break-words font-bold">{c.subcontractorName} <span className="text-slate-500">· {c.projectName}</span></p>
      <div className="flex flex-wrap justify-between gap-2 text-xs font-bold text-slate-500"><span>القيمة <b className="text-slate-800">{money(c.totalAmount)}</b></span><span>الإنجاز {Math.min(100,Math.max(0,c.progressPercentage || 0))}%</span></div>
      <button aria-expanded={selectedId === c.id} onClick={() => onSelect(selectedId === c.id ? null : c.id)} className={`${voucherBtnClass} w-full`}>{selectedId === c.id ? 'إغلاق التفاصيل' : 'فتح تفاصيل العقد'}</button><button disabled={!canManage || busy} onClick={() => onRemove(c)} className="inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45">{c.archived ? 'استعادة العقد' : 'حذف / أرشفة'}</button>
    </div>)}</div>
    {!contracts.length && <div className="px-3 py-10 text-center"><FolderOpen size={32} className="mx-auto text-slate-300 mb-3"/><p className="font-black text-slate-600">لا توجد عقود مطابقة</p><p className="mt-1 text-xs text-slate-500">غيّر البحث أو حالة العقد لعرض النتائج.</p></div>}
    <div className="border-t border-slate-300 bg-slate-50 px-3 py-2 text-xs font-extrabold text-slate-500">{contracts.length} عقد · إجمالي قيمة العقود الظاهرة: <span className="font-black text-[#1b2b5b] tabular-nums">{money(contracts.reduce((sum,c) => sum+Number(c.totalAmount || 0),0))}</span> ر.س</div>
  </section>;
}
