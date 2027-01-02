import React, { useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Project, ProjectLaborAllocation } from '../../types';
import { laborAllocationAmount, payrollGross, PROJECT_COST_CATEGORIES } from '../../lib/projectFinance.mjs';
import {
  voucherBtnClass, voucherBtnPrimaryClass, voucherIconBtnClass, voucherInputClass, voucherLabelClass,
  voucherSectionClass, voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from '../VoucherPrint';
import { fmtDate, fmtMoney, StatCards } from './projectUi';

type Finance = ReturnType<typeof import('../../lib/projectFinance.mjs').computeProjectFinance>;

export function ProjectFinancePanel({ project, finance, employees, payrolls, canEdit, onSaveAllocations }: {
  project: Project;
  finance: Finance;
  employees: any[];
  payrolls: any[];
  canEdit: boolean;
  onSaveAllocations: (allocations: ProjectLaborAllocation[]) => Promise<boolean>;
}) {
  const [employeeId, setEmployeeId] = useState('');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [days, setDays] = useState('');
  const [hours, setHours] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const lock = useRef(false);
  const payroll = useMemo(() => payrolls.find(item => item.employeeId === employeeId && item.month === month), [payrolls, employeeId, month]);
  const employee = employees.find(item => item.id === employeeId);
  const previewAmount = payroll ? laborAllocationAmount(payroll, { days: Number(days) || 0, hours: Number(hours) || 0 }) : 0;

  const addAllocation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (lock.current || !employee || !payroll || previewAmount <= 0) {
      setMessage('اختر موظفًا وشهرًا له مسير راتب، وحدد أيامًا أو ساعات.');
      return;
    }
    const allocation: ProjectLaborAllocation = {
      id: 'LAB-' + crypto.randomUUID(), employeeId: employee.id,
      employeeName: employee.name || payroll.employeeName || '', payrollId: payroll.id,
      month, days: Number(days) || undefined, hours: Number(hours) || undefined,
      amount: previewAmount, paid: payroll.status === 'paid',
      paidAmount: payroll.status === 'paid' ? previewAmount
        : payroll.status === 'partial' && payroll.netSalary > 0
          ? Math.round(previewAmount * Math.min(1, (payroll.paidAmount || 0) / payroll.netSalary) * 100) / 100 : 0,
      createdAt: new Date().toISOString(),
    };
    lock.current = true; setSaving(true); setMessage('');
    try {
      const saved = await onSaveAllocations([...(project.laborAllocations || []), allocation]);
      setMessage(saved ? 'أُضيف توزيع العمالة وحُسب في تكلفة المشروع.' : 'تعذر حفظ توزيع العمالة.');
      if (saved) { setDays(''); setHours(''); }
    } finally { lock.current = false; setSaving(false); }
  };

  const removeAllocation = async (id: string) => {
    if (lock.current) return;
    lock.current = true; setSaving(true);
    try {
      const saved = await onSaveAllocations((project.laborAllocations || []).filter(item => item.id !== id));
      setMessage(saved ? 'حُذف توزيع العمالة.' : 'تعذر حذف توزيع العمالة.');
    } finally { lock.current = false; setSaving(false); }
  };

  const distribution = PROJECT_COST_CATEGORIES.map(key => finance.categories[key])
    .filter(category => category.actual > 0)
    .map(category => ({ ...category, share: finance.actualCost ? Math.round(category.actual / finance.actualCost * 1000) / 10 : 0 }));

  return (
    <div className="grid gap-3">
      <StatCards items={[
        { label: 'قيمة العقد قبل الضريبة', value: fmtMoney(finance.revenue.beforeTax), hint: `شامل ${fmtMoney(finance.revenue.total)} ر.س` },
        { label: 'مطالب به / مفوتر', value: fmtMoney(finance.claimed), hint: `مفوتر ${fmtMoney(finance.invoiced)} · غير مفوتر ${fmtMoney(finance.unbilled)}` },
        { label: 'محصّل / متبقٍ', value: fmtMoney(finance.collected), hint: `متبقي الفواتير ${fmtMoney(finance.receivable)} ر.س`, tone: 'teal' },
        { label: 'ربح وهامش فعلي', value: finance.profit == null ? '—' : fmtMoney(finance.profit),
          hint: finance.margin == null ? 'لا قيمة عقد مرتبطة' : `هامش ${finance.margin}% · متوقع ${finance.forecastMargin}%`,
          tone: finance.profit != null && finance.profit < 0 ? 'red' : 'teal' },
        { label: 'ربح حتى اليوم (مفوتر قبل الضريبة − تكلفة فعلية)', value: fmtMoney(finance.profitToDate ?? 0),
          hint: `مفوتر قبل الضريبة ${fmtMoney(finance.invoicedBeforeVat ?? 0)} ر.س${finance.marginToDate == null ? '' : ` · هامش حتى اليوم ${finance.marginToDate}%`}`,
          tone: (finance.profitToDate ?? 0) < 0 ? 'red' : 'teal' },
      ]} />
      {finance.warnings.length > 0 && (
        <p role="status" className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
          {finance.warnings.join(' ')}
        </p>
      )}

      <section className={voucherSectionClass}>
        <h2 className={voucherSectionTitleClass}>التكاليف والربحية حسب البند</h2>
        <div className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead><tr>
              <th className={voucherThClass}>البند</th><th className={voucherThClass}>الميزانية</th>
              <th className={voucherThClass}>فعلي</th><th className={voucherThClass}>ملتزم</th>
              <th className={voucherThClass}>مدفوع نقدًا</th><th className={voucherThClass}>الانحراف عن الميزانية</th>
            </tr></thead>
            <tbody>
              {PROJECT_COST_CATEGORIES.map(key => {
                const category = finance.categories[key];
                return (
                  <tr key={key} className="hover:bg-slate-50">
                    <td className={`${voucherTdClass} font-black text-brand-navy`}>{category.label}</td>
                    <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(category.budget)}</td>
                    <td className={`${voucherTdClass} font-bold tabular-nums`} dir="ltr">{fmtMoney(category.actual)}</td>
                    <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(category.committed)}</td>
                    <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(category.paid)}</td>
                    <td className={`${voucherTdClass} font-black tabular-nums ${category.budget && category.variance < 0 ? 'text-rose-700' : 'text-brand-teal'}`} dir="ltr">
                      {category.budget ? fmtMoney(category.variance) : '—'}
                    </td>
                  </tr>);
              })}
              <tr className="bg-slate-50 font-black">
                <td className={voucherTdClass}>الإجمالي</td>
                <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(finance.budgetTotal)}</td>
                <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(finance.actualCost)}</td>
                <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(finance.committedCost)}</td>
                <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(finance.cashPaid)}</td>
                <td className={`${voucherTdClass} tabular-nums ${finance.budgetVariance < 0 ? 'text-rose-700' : 'text-brand-teal'}`} dir="ltr">
                  {finance.budgetTotal ? fmtMoney(finance.budgetVariance) : '—'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <p className="rounded border border-slate-200 bg-slate-50 p-2.5 text-xs font-bold">
            إيراد قبل الضريبة <b dir="ltr" className="tabular-nums">{fmtMoney(finance.revenue.beforeTax)}</b>
            {' '}· ضريبة 15% <b dir="ltr" className="tabular-nums">{fmtMoney(finance.revenue.tax)}</b>
            {' '}· شامل <b dir="ltr" className="tabular-nums">{fmtMoney(finance.revenue.total)}</b> ر.س
          </p>
          <p className="rounded border border-slate-200 bg-slate-50 p-2.5 text-xs font-bold">
            تكلفة متوقعة عند الإكمال <b dir="ltr" className="tabular-nums">{fmtMoney(finance.forecastCost)}</b> ر.س
            {finance.forecastProfit != null && <> · ربح متوقع <b dir="ltr" className="tabular-nums">{fmtMoney(finance.forecastProfit)}</b> ({finance.forecastMargin}%)</>}
            {finance.targetMargin != null && <> · المستهدف {finance.targetMargin}%</>}
          </p>
          <p className="rounded border border-slate-200 bg-slate-50 p-2.5 text-xs font-bold">
            تدفق نقدي: محصّل <b dir="ltr" className="tabular-nums">{fmtMoney(finance.collected)}</b>
            {' '}− مدفوع <b dir="ltr" className="tabular-nums">{fmtMoney(finance.cashPaid)}</b>
            {' '}= <b dir="ltr" className={`tabular-nums ${finance.cashFlow < 0 ? 'text-rose-700' : 'text-brand-teal'}`}>{fmtMoney(finance.cashFlow)}</b> ر.س
            <span className="block text-[11px] text-slate-500">مواد المخزون تكلفة غير نقدية ولا تدخل المدفوع.</span>
          </p>
        </div>
        {distribution.length > 0 && (
          <div className="mt-3" aria-label="توزيع التكلفة الفعلية">
            <p className={voucherLabelClass}>توزيع التكلفة الفعلية</p>
            <div className="flex h-3 overflow-hidden rounded bg-slate-100">
              {distribution.map((category, index) => (
                <span key={category.key} title={`${category.label} ${category.share}%`}
                  style={{ width: `${category.share}%`, background: ['#1b2b5b', '#087474', '#d39b35', '#64748b', '#94a3b8'][index % 5] }} />
              ))}
            </div>
            <p className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] font-bold text-slate-600">
              {distribution.map(category => <span key={category.key}>{category.label} {category.share}%</span>)}
            </p>
          </div>
        )}
      </section>

      <section className={voucherSectionClass}>
        <h2 className={voucherSectionTitleClass}>المستندات المرتبطة وسجل التكلفة</h2>
        <p className="mb-2 text-xs font-bold text-slate-600">
          مطالبات {finance.claims.length} · فواتير {finance.invoices.length} · سندات قبض {finance.receipts.length}
          {' '}· مشتريات {finance.purchases.length} · عقود باطن {finance.subcontracts.length}
          {' '}· مصروفات {finance.expenses.length} · صرف مواد {finance.materials.length}
        </p>
        <div className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full min-w-[860px] border-collapse text-[13px]">
            <thead><tr>
              <th className={voucherThClass}>التاريخ</th><th className={voucherThClass}>المصدر</th>
              <th className={voucherThClass}>المرجع</th><th className={voucherThClass}>البيان</th>
              <th className={voucherThClass}>فعلي</th><th className={voucherThClass}>ملتزم</th><th className={voucherThClass}>مدفوع</th>
            </tr></thead>
            <tbody>
              {finance.rows.map(row => (
                <tr key={row.id} className="hover:bg-slate-50">
                  <td className={voucherTdClass}>{fmtDate(row.date)}</td>
                  <td className={voucherTdClass}>{row.source}</td>
                  <td className={voucherTdClass} dir="ltr">{row.ref || '—'}</td>
                  <td className={`${voucherTdClass} whitespace-normal font-bold`}>{row.description}{row.status ? ` · ${row.status}` : ''}</td>
                  <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(row.actual)}</td>
                  <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(row.committed)}</td>
                  <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(row.paid)}</td>
                </tr>))}
              {!finance.rows.length && <tr><td colSpan={7} className="p-8 text-center font-bold text-slate-400">لا تكاليف مرتبطة بالمشروع بعد. اربط المشتريات والمصروفات وعقود الباطن بالمشروع من أقسامها.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className={voucherSectionClass}>
        <h2 className={voucherSectionTitleClass}>توزيع العمالة من الرواتب</h2>
        {canEdit && (
          <form onSubmit={addAllocation} className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label><span className={voucherLabelClass}>الموظف</span>
              <select className={voucherInputClass} value={employeeId} onChange={e => setEmployeeId(e.target.value)} required>
                <option value="">اختر موظفًا</option>
                {employees.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>
            <label><span className={voucherLabelClass}>شهر الراتب</span>
              <input className={voucherInputClass} type="month" value={month} onChange={e => setMonth(e.target.value)} required /></label>
            <label><span className={voucherLabelClass}>أيام على المشروع</span>
              <input className={voucherInputClass} type="number" min={0} max={31} step="0.5" value={days} onChange={e => setDays(e.target.value)} placeholder="مثال: 10" /></label>
            <label><span className={voucherLabelClass}>أو ساعات</span>
              <input className={voucherInputClass} type="number" min={0} step="0.5" value={hours} onChange={e => setHours(e.target.value)} placeholder="مثال: 40" /></label>
            <div className="flex items-end gap-2">
              <button type="submit" disabled={saving || !payroll || previewAmount <= 0} className={`${voucherBtnPrimaryClass} flex-1`}>
                <Plus size={15} /> {saving ? 'جارٍ الحفظ…' : 'إضافة التوزيع'}
              </button>
            </div>
            <p className="text-xs font-bold text-slate-600 sm:col-span-2 lg:col-span-5">
              {employeeId && month
                ? payroll
                  ? `إجمالي راتب الشهر قبل الخصومات ${fmtMoney(payrollGross(payroll))} ر.س · تكلفة التوزيع ${fmtMoney(previewAmount)} ر.س · حالة المسير ${payroll.status}`
                  : 'لا مسير راتب لهذا الموظف في الشهر المحدد، فلا يمكن حساب التكلفة.'
                : 'تُحسب التكلفة من إجمالي راتب الشهر ÷ 30 يومًا، أو بالساعة ÷ 240.'}
            </p>
          </form>
        )}
        {message && <p role="status" className="mb-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">{message}</p>}
        <div className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full min-w-[620px] border-collapse text-[13px]">
            <thead><tr>
              <th className={voucherThClass}>الموظف</th><th className={voucherThClass}>الشهر</th>
              <th className={voucherThClass}>المدة</th><th className={voucherThClass}>التكلفة</th>
              <th className={voucherThClass}>الحالة</th>{canEdit && <th className={voucherThClass}>حذف</th>}
            </tr></thead>
            <tbody>
              {(project.laborAllocations || []).map(allocation => (
                <tr key={allocation.id} className="hover:bg-slate-50">
                  <td className={`${voucherTdClass} font-bold`}>{allocation.employeeName}</td>
                  <td className={voucherTdClass} dir="ltr">{allocation.month}</td>
                  <td className={voucherTdClass}>{allocation.days ? `${allocation.days} يوم` : `${allocation.hours || 0} ساعة`}</td>
                  <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(allocation.amount)}</td>
                  <td className={voucherTdClass}>{allocation.paid ? 'مدفوع' : 'غير مدفوع'}</td>
                  {canEdit && <td className={voucherTdClass}>
                    <button type="button" disabled={saving} onClick={() => void removeAllocation(allocation.id)}
                      aria-label={`حذف توزيع ${allocation.employeeName}`} className={voucherIconBtnClass}><Trash2 size={14} /></button>
                  </td>}
                </tr>))}
              {!(project.laborAllocations || []).length && (
                <tr><td colSpan={canEdit ? 6 : 5} className="p-8 text-center font-bold text-slate-400">لا توزيع عمالة بعد.</td></tr>)}
            </tbody>
          </table>
        </div>
        {!canEdit && <p className="mt-2 text-xs font-bold text-slate-500">عرض فقط: إضافة توزيع العمالة للمدير.</p>}
        <span className="hidden">{voucherBtnClass}</span>
      </section>
    </div>
  );
}
