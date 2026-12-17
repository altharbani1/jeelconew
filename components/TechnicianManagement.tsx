import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import type { Employee, MaintenanceTicket, MaintenanceVisit } from '../types';
import { technicianTotals } from '../lib/maintenanceSchedule';
import { ReviewPanel, useFieldReview } from './FieldReview';

const Users = React.lazy(() => import('./UserManagementModule').then(m => ({ default: m.UserManagementModule })));
const action = 'min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold text-jilco-900 hover:bg-sky-50';
const headers = ['الفني','حالة الحساب','مهام اليوم','مكتملة','جارية','متأخرة','قادمة','بانتظار الاعتماد'];

type Props = {
  technicians: Employee[];
  employees: Employee[];
  visits: MaintenanceVisit[];
  tickets: MaintenanceTicket[];
  today: string;
  logo?: string;
  onVisit?: (id?: string) => void;
  onTicket?: (id?: string) => void;
  onFilter: () => void;
  history: (id: string) => React.ReactNode;
};

export function TechnicianManagement({ technicians, employees, visits, tickets, today, logo, onVisit, onTicket, onFilter, history }: Props) {
  const { isAdmin, hasPermission } = useAuth();
  const state = useFieldReview();
  const { data, run, busy, error } = state;
  const [employee, setEmployee] = useState('');
  const [creating, create] = useState(false);
  const [copy, setCopy] = useState('');
  const panel = useRef<HTMLDetailsElement>(null);
  const links = useRef<HTMLDetailsElement>(null);
  useEffect(() => { void run(); }, []);
  const totals = technicianTotals(visits, today, data?.reports ?? []);
  const active = new Set(technicians.map(t => t.id));
  const ids = new Set([...active, ...totals.keys()]);
  for (const ticket of tickets) if (ticket.technicianId) ids.add(ticket.technicianId);
  for (const report of data?.reports ?? []) ids.add(report.employee);
  const names = new Map(employees.map(t => [t.id,t.name]));
  const linked = new Set(data?.users?.filter(u => u.role === 'technician' && u.status === 'active' && u.linked).map(u => u.employee));
  const available = technicians.filter(t => !linked.has(t.id));
  const selected = employee && active.has(employee) ? employee : undefined;
  const open = (link = false) => {
    if (panel.current) panel.current.open = true;
    if (links.current) links.current.open = link;
    panel.current?.scrollIntoView({ block: 'nearest' });
  };
  const choose = (id: string) => {
    setEmployee(id);
    onFilter();
    if (id && data?.reviewer) open();
  };
  async function copyLink() {
    const url = new URL('/technician', location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopy('تم نسخ رابط البوابة');
    } catch { setCopy(url); }
  }

  return <>
    <section className="rounded-2xl border bg-white p-4 space-y-4">
      <div className="flex flex-wrap gap-2">
        {isAdmin && hasPermission('view_users') && <button disabled={busy || !data?.users || !available.length} className={action + " disabled:opacity-50"} onClick={() => create(true)}>إنشاء حساب فني</button>}
        {isAdmin && data?.users && <button className={action} onClick={() => open(true)}>ربط الموظف</button>}
        {onVisit && <button className={action} onClick={() => onVisit(selected)}>إسناد زيارة</button>}
        {onTicket && <button className={action} onClick={() => onTicket(selected)}>إسناد بلاغ</button>}
        {data?.reviewer && <button className={action} onClick={() => open()}>مراجعة التقارير</button>}
        <button className={action} onClick={copyLink}>نسخ رابط بوابة الفنيين</button>
        <button className={action} disabled={busy} onClick={() => run()}>تحديث التقارير والحسابات</button>
      </div>
      {isAdmin && data?.users && !available.length && <p role="status">لا يوجد موظف فني نشط متاح لإنشاء حساب جديد.</p>}
      {copy && <p role="status" className="break-all text-sky-900">{copy}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-center text-sm">
          <caption className="text-start pb-3 text-slate-600">مهام اليوم هي الزيارات المجدولة أو المؤجلة لليوم بتوقيت الرياض. اختر اسم الفني لعرض سجله.</caption>
          <thead className="bg-slate-100 text-slate-700"><tr>{headers.map(h => <th className="p-3" key={h}>{h}</th>)}</tr></thead>
          <tbody>{Array.from(ids, id => {
            const counts = totals.get(id);
            const unavailable = busy ? '…' : 'غير متاح';
            return <tr key={id} className={id === employee ? 'bg-sky-50' : 'border-b'}>
              <th scope="row"><button className="p-3 text-sky-800 underline" onClick={() => choose(id)}>
                {names.get(id) || id}{!active.has(id) && ' (سابق)'}
              </button></th>
              <td>{!data?.users ? unavailable : linked.has(id) && active.has(id) ? 'نشط ومرتبط' : 'لا يوجد ربط نشط'}</td>
              <td>{counts?.today ?? 0}</td><td>{counts?.completed ?? 0}</td><td>{counts?.running ?? 0}</td>
              <td className="text-red-800">{counts?.overdue ?? 0}</td><td>{counts?.upcoming ?? 0}</td>
              <td>{data?.reviewer ? counts?.waiting ?? 0 : unavailable}</td>
            </tr>;
          })}</tbody>
        </table>
        {!ids.size && <p className="p-4">لا يوجد فنيون لعرضهم</p>}
      </div>
      {employee && <div className="flex items-center justify-between">
        <h2 className="font-bold">سجل أعمال وتقارير {names.get(employee) || employee}</h2>
        <button className={action} onClick={() => choose('')}>عرض الكل</button>
      </div>}
    </section>
    <ReviewPanel technicians={technicians} reportStaff={employees} logo={logo} state={state} employee={employee} panel={panel} links={links} />
    {employee && history(employee)}
    {creating && isAdmin && <React.Suspense fallback="…"><Users technicianEmployees={available} onTechnicianClose={(created) => {
      create(false);
      if (created) void run().then(() => open(true));
    }} /></React.Suspense>}
  </>;
}
