import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, Save } from 'lucide-react';
import type { Project, ProjectType } from '../../types';
import { createProjectPlan } from '../../lib/projectExecution';
import { contractAmounts, distributePhaseDates, PROJECT_COST_CATEGORIES, PROJECT_COST_LABELS, PROJECT_TYPE_LABELS } from '../../lib/projectFinance.mjs';
import {
  voucherBtnClass, voucherBtnPrimaryClass, voucherInputClass, voucherLabelClass,
  voucherSectionClass, voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from '../VoucherPrint';
import { fmtDate, fmtMoney, ProjectShell } from './projectUi';

export interface ProjectContractOption {
  id: string; number: string; clientName: string; customerId?: string; customerPhone?: string;
  siteName?: string; elevatorCount?: number; valueBeforeTax?: number; totalValue?: number;
  paymentTerms?: Array<{ name: string; percentage: number; status?: string }>;
  expectedDeliveryDate?: string;
}
export interface ProjectCustomerOption { id: string; name: string; phone?: string }
type Person = { id: string; name: string };

const budgetLabels = PROJECT_COST_LABELS as Record<string, string>;

export function ProjectForm({ initial, contracts, customers, people, teamPeople, today, nextNumber, onSave, onBack }: {
  initial?: Project;
  contracts: ProjectContractOption[];
  customers: ProjectCustomerOption[];
  people: Person[];
  teamPeople: Person[];
  today: string;
  nextNumber: string;
  onSave: (project: Project) => Promise<boolean>;
  onBack: () => void;
}) {
  const editing = Boolean(initial);
  const [contractId, setContractId] = useState(initial?.contractId || '');
  const [customerId, setCustomerId] = useState(initial?.customerId || '');
  const [clientName, setClientName] = useState(initial?.clientName || '');
  const [customerPhone, setCustomerPhone] = useState(initial?.customerPhone || '');
  const [name, setName] = useState(initial?.name || '');
  const [siteName, setSiteName] = useState(initial?.siteName || '');
  const [managerId, setManagerId] = useState(initial?.managerId || '');
  const [type, setType] = useState<ProjectType>(initial?.type || 'residential');
  const [count, setCount] = useState(initial?.elevatorCount || 1);
  const [startDate, setStartDate] = useState(initial?.startDate || today);
  const [endDate, setEndDate] = useState(initial?.endDate || '');
  const [beforeTax, setBeforeTax] = useState(String(initial?.contractValueBeforeTax || ''));
  const [targetMargin, setTargetMargin] = useState(String(initial?.targetMargin || ''));
  const [budget, setBudget] = useState<Record<string, string>>(() => Object.fromEntries(
    PROJECT_COST_CATEGORIES.map(key => [key, String(initial?.costBudget?.[key as keyof NonNullable<Project['costBudget']>] || '')])));
  const [team, setTeam] = useState<string[]>(initial?.teamMemberIds || []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const idRef = useRef(initial?.id || '');
  const amounts = contractAmounts(Number(beforeTax) || 0);
  const budgetTotal = PROJECT_COST_CATEGORIES.reduce((sum, key) => sum + (Number(budget[key]) || 0), 0);
  const contract = contracts.find(item => item.id === contractId);
  const previewPhases = useMemo(
    () => distributePhaseDates(createProjectPlan('preview', type), startDate, endDate),
    [type, startDate, endDate]);

  const applyContract = (id: string) => {
    setContractId(id);
    const selected = contracts.find(item => item.id === id);
    if (!selected) return;
    setClientName(selected.clientName || '');
    if (selected.customerId) setCustomerId(selected.customerId);
    if (selected.customerPhone) setCustomerPhone(selected.customerPhone);
    if (selected.siteName) setSiteName(selected.siteName);
    if (selected.elevatorCount) setCount(Math.max(1, Math.min(100, Math.trunc(selected.elevatorCount))));
    const value = selected.valueBeforeTax || (selected.totalValue ? selected.totalValue / 1.15 : 0);
    if (value) setBeforeTax(String(Math.round(value * 100) / 100));
    if (selected.expectedDeliveryDate && !endDate) setEndDate(selected.expectedDeliveryDate);
    if (!name) setName(selected.siteName ? `مشروع ${selected.siteName}` : `مشروع عقد ${selected.number}`);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    const manager = people.find(person => person.id === managerId);
    if (!name.trim() || !clientName.trim() || !siteName.trim() || !manager || !startDate || !endDate || endDate < startDate) {
      setError('أكمل اسم المشروع والعميل والموقع والمدير، وحدد تسليمًا في تاريخ البداية أو بعده.');
      return;
    }
    if (!idRef.current) idRef.current = 'PRJ-' + crypto.randomUUID();
    const project: Project = {
      ...(initial || {} as Project),
      id: idRef.current,
      number: initial?.number || nextNumber,
      name: name.trim(), clientName: clientName.trim(), customerId: customerId || undefined,
      customerPhone: customerPhone.trim() || undefined,
      siteName: siteName.trim(), elevatorCount: Math.max(1, Math.min(100, Math.trunc(count) || 1)),
      managerId: manager.id, managerName: manager.name,
      contractId: contract?.id || undefined, contractNumber: contract?.number || initial?.contractNumber,
      contractValueBeforeTax: amounts.beforeTax || undefined,
      contractTaxAmount: amounts.beforeTax ? amounts.tax : undefined,
      contractTotalValue: amounts.beforeTax ? amounts.total : undefined,
      type, startDate, endDate,
      status: initial?.status || 'not_started',
      progress: initial?.progress || 0,
      totalActualCost: initial?.totalActualCost || 0,
      totalExpectedCost: budgetTotal,
      costBudget: Object.fromEntries(PROJECT_COST_CATEGORIES.map(key => [key, Number(budget[key]) || 0])),
      targetMargin: Number(targetMargin) || undefined,
      teamMemberIds: team,
      notes: initial?.notes || '',
      checklist: initial?.checklist || [
        { id: 'operation', title: 'توثيق نتيجة اختبارات التشغيل والسلامة', completed: false },
        { id: 'punch-list', title: 'إغلاق الملاحظات الحرجة', completed: false },
        { id: 'handover', title: 'إرفاق محضر التسليم الموقّع بصيغة PDF', completed: false },
      ],
      approvals: initial?.approvals || [{ id: 'handover', title: 'اعتماد التسليم', kind: 'delivery', status: 'pending' }],
    };
    lock.current = true; setSaving(true); setError('');
    try {
      if (!await onSave(project)) setError('تعذر حفظ المشروع. تحقق من الاتصال والصلاحيات ثم أعد المحاولة.');
    } catch {
      setError('تعذر تأكيد الحفظ. أعد المحاولة للتحقق من المشروع نفسه دون تكراره.');
    } finally { lock.current = false; setSaving(false); }
  };

  const field = (label: string, control: React.ReactNode, span = '') => (
    <label className={span}><span className={voucherLabelClass}>{label}</span>{control}</label>
  );

  return (
    <ProjectShell title={editing ? 'تعديل المشروع' : 'مشروع جديد'}
      subtitle={editing ? (initial?.number || initial?.name) : `الرقم التالي ${nextNumber} · العقد أولًا فيعبّئ العميل والقيمة`}
      actions={<button type="button" onClick={onBack} disabled={saving} className={voucherBtnClass}><ArrowRight size={15} /> المشاريع</button>}>
      <form onSubmit={submit} className="grid gap-3">
        <div className="no-print flex flex-wrap items-center gap-2">
          <span className="text-xs font-extrabold text-slate-500">{editing ? 'عدّل ثم احفظ' : 'راجع الخطة ثم احفظ'}</span>
          <span className="flex-1" />
          <button type="button" onClick={onBack} disabled={saving} className={voucherBtnClass}>إلغاء</button>
          <button type="submit" disabled={saving} className={`${voucherBtnPrimaryClass} flex-1 sm:flex-none`}>
            <Save size={15} /> {saving ? 'جارٍ الحفظ…' : editing ? 'حفظ المشروع' : 'إنشاء المشروع وخطته'}
          </button>
        </div>
        {error && <p role="alert" className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-900">{error}</p>}

        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>العقد والعميل</h2>
          <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {field('العقد المرتبط', (
              <select className={voucherInputClass} value={contractId} onChange={event => applyContract(event.target.value)}>
                <option value="">بدون عقد مرتبط</option>
                {contracts.map(item => <option key={item.id} value={item.id}>{item.number} · {item.clientName}</option>)}
              </select>), 'sm:col-span-2 lg:col-span-3')}
            {field('العميل من ملف العملاء', (
              <select className={voucherInputClass} value={customerId} onChange={event => {
                setCustomerId(event.target.value);
                const customer = customers.find(item => item.id === event.target.value);
                if (customer) { setClientName(customer.name); if (customer.phone) setCustomerPhone(customer.phone); }
              }}>
                <option value="">اختر عميلًا مسجلًا</option>
                {customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
              </select>))}
            {field('اسم العميل *', <input className={voucherInputClass} value={clientName} onChange={e => setClientName(e.target.value)} maxLength={140} required />)}
            {field('جوال العميل (للواتساب)', <input className={voucherInputClass} dir="ltr" value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} inputMode="tel" placeholder="05xxxxxxxx" />)}
            {contract?.paymentTerms?.length ? (
              <div className="rounded border border-slate-200 bg-slate-50 p-2.5 sm:col-span-2 lg:col-span-3">
                <p className="text-xs font-extrabold text-slate-600">دفعات العقد</p>
                <p className="mt-1 text-xs font-bold text-slate-700">
                  {contract.paymentTerms.map(term => `${term.name} ${term.percentage}%`).join(' · ')}
                </p>
              </div>) : null}
          </fieldset>
        </section>

        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>بيانات المشروع والمواعيد</h2>
          <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {field('اسم المشروع *', <input className={voucherInputClass} value={name} onChange={e => setName(e.target.value)} maxLength={140} required />)}
            {field('الموقع *', <input className={voucherInputClass} value={siteName} onChange={e => setSiteName(e.target.value)} maxLength={180} required />)}
            {field('مدير المشروع *', (
              <select className={voucherInputClass} value={managerId} onChange={e => setManagerId(e.target.value)} required>
                <option value="">اختر المسؤول</option>
                {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>))}
            {field('نوع المشروع وقالب المراحل', (
              <select className={voucherInputClass} value={type} onChange={e => setType(e.target.value as ProjectType)}>
                {Object.entries(PROJECT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>))}
            {field('عدد المصاعد', <input className={voucherInputClass} type="number" min={1} max={100} value={count || ''} onChange={e => setCount(Number(e.target.value))} required />)}
            {field('رقم المشروع', <input className={voucherInputClass} dir="ltr" value={initial?.number || nextNumber} readOnly />)}
            {field('تاريخ البداية *', <input className={voucherInputClass} type="date" value={startDate} onChange={e => setStartDate(e.target.value)} required />)}
            {field('موعد التسليم المستهدف *', <input className={voucherInputClass} type="date" value={endDate} onChange={e => setEndDate(e.target.value)} required />)}
            {field('هامش مستهدف %', <input className={voucherInputClass} type="number" min={0} max={100} step="0.1" value={targetMargin} onChange={e => setTargetMargin(e.target.value)} placeholder="مثال: 25" />)}
          </fieldset>
          <div className="mt-3">
            <p className={voucherLabelClass}>فريق المشروع (يرى الفني مشاريعه فقط)</p>
            <div className="flex flex-wrap gap-2">
              {teamPeople.length ? teamPeople.map(person => (
                <label key={person.id} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded border px-3 py-1.5 text-xs font-extrabold sm:min-h-8 ${team.includes(person.id) ? 'border-brand-teal bg-teal-50 text-[#065f5f]' : 'border-slate-300 bg-white text-slate-600'}`}>
                  <input type="checkbox" className="accent-brand-teal" checked={team.includes(person.id)}
                    onChange={event => setTeam(previous => event.target.checked ? [...previous, person.id] : previous.filter(id => id !== person.id))} />
                  {person.name}
                </label>)) : <p className="text-xs font-bold text-slate-500">لا مستخدمون نشطون للإسناد.</p>}
            </div>
          </div>
        </section>

        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>قيمة العقد وميزانية التكلفة</h2>
          <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-3">
            {field('قيمة العقد قبل الضريبة (ر.س)', <input className={voucherInputClass} type="number" min={0} step="0.01" value={beforeTax} onChange={e => setBeforeTax(e.target.value)} placeholder="0.00" />)}
            {field('ضريبة القيمة المضافة 15%', <input className={voucherInputClass} dir="ltr" value={fmtMoney(amounts.tax)} readOnly />)}
            {field('الإجمالي شامل الضريبة', <input className={voucherInputClass} dir="ltr" value={fmtMoney(amounts.total)} readOnly />)}
          </fieldset>
          <fieldset disabled={saving} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {PROJECT_COST_CATEGORIES.map(key => (
              <span key={key}>{field(`ميزانية ${budgetLabels[key]}`, (
                <input className={voucherInputClass} type="number" min={0} step="0.01" value={budget[key]}
                  onChange={e => setBudget(previous => ({ ...previous, [key]: e.target.value }))} placeholder="0.00" />))}</span>
            ))}
          </fieldset>
          <p className="mt-2 text-xs font-extrabold text-slate-600">
            إجمالي ميزانية التكلفة <span dir="ltr" className="tabular-nums text-brand-navy">{fmtMoney(budgetTotal)}</span> ر.س
            {amounts.beforeTax > 0 && budgetTotal > 0 && <> · هامش الميزانية المتوقع {Math.round((amounts.beforeTax - budgetTotal) / amounts.beforeTax * 1000) / 10}%</>}
          </p>
        </section>

        {!editing && (
          <section className={voucherSectionClass}>
            <h2 className={voucherSectionTitleClass}>معاينة خطة المراحل بمواعيد موزعة</h2>
            <div className="overflow-x-auto rounded border border-slate-200">
              <table className="w-full min-w-[560px] border-collapse text-[13px]">
                <thead><tr><th className={voucherThClass}>#</th><th className={voucherThClass}>المرحلة</th><th className={voucherThClass}>البداية المخططة</th><th className={voucherThClass}>الموعد المستهدف</th></tr></thead>
                <tbody>
                  {previewPhases.map((phase, index) => (
                    <tr key={phase.id} className="hover:bg-slate-50">
                      <td className={voucherTdClass}>{index + 1}</td>
                      <td className={`${voucherTdClass} whitespace-normal font-bold`}>{phase.name.replace(/^\s*\d+[.)]\s*/, '')}</td>
                      <td className={voucherTdClass}>{fmtDate(phase.startDate)}</td>
                      <td className={voucherTdClass}>{fmtDate(phase.endDate)}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>
            {!endDate && <p className="mt-2 text-xs font-bold text-amber-800">حدد موعد التسليم لتوزيع مواعيد المراحل الوسطى تلقائيًا.</p>}
          </section>
        )}

        <div className="no-print flex flex-wrap gap-2">
          <button type="submit" disabled={saving} className={`${voucherBtnPrimaryClass} flex-1 sm:flex-none`}>
            <Save size={15} /> {saving ? 'جارٍ الحفظ…' : editing ? 'حفظ المشروع' : 'إنشاء المشروع وخطته'}
          </button>
          <button type="button" onClick={onBack} disabled={saving} className={voucherBtnClass}>إلغاء</button>
        </div>
      </form>
    </ProjectShell>
  );
}
