import React from 'react';
import type { ProjectStatus } from '../../types';
import { voucherFontStyle } from '../VoucherPrint';

export const NAVY = '#1b2b5b';
export const TEAL = '#087474';

export const fmtMoney = (value: unknown) => {
  const numeric = Number(value);
  return Number.isFinite(numeric)
    ? numeric.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '0.00';
};
export const fmtDate = (value?: string) => {
  if (!value) return 'غير محدد';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value
    : date.toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', year: 'numeric' });
};

export const statusLabels: Record<ProjectStatus, string> = {
  not_started: 'لم يبدأ', in_progress: 'قيد التنفيذ', completed: 'مكتمل', stopped: 'متوقف',
};
export const statusStyles: Record<ProjectStatus, string> = {
  not_started: 'bg-slate-100 text-slate-700',
  in_progress: 'bg-teal-50 text-teal-900',
  completed: 'bg-emerald-50 text-emerald-900',
  stopped: 'bg-rose-50 text-rose-900',
};

export function ProjectShell({ title, subtitle, actions, children, bottomNav }: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  bottomNav?: Array<[string, () => void, boolean]>;
}) {
  return (
    <main dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-y-auto bg-brand-surface text-[13px] text-brand-ink">
      <header className="no-print sticky top-0 z-20 border-b border-slate-300 bg-white">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[15px] font-black text-brand-navy">{title}</h1>
            {subtitle && <p className="truncate text-xs font-bold text-slate-500">{subtitle}</p>}
          </div>
          {actions}
        </div>
      </header>
      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3 print:p-0">{children}</div>
      {bottomNav && (
        <nav aria-label="تنقل المشاريع" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy pb-[env(safe-area-inset-bottom)] sm:hidden">
          {bottomNav.map(([label, action, active]) => (
            <button key={label} type="button" onClick={action} aria-pressed={active}
              className={`min-h-11 flex-1 px-1 py-3 text-xs font-extrabold ${active ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>
              {label}
            </button>
          ))}
        </nav>
      )}
    </main>
  );
}

export function StatCards({ items }: { items: Array<{ label: string; value: string; hint?: string; tone?: 'teal' | 'red' | 'navy' }> }) {
  return (
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="مؤشرات المشاريع">
      {items.map(item => (
        <div key={item.label} className="rounded-md border border-slate-300 bg-white p-3">
          <p className="text-xs font-extrabold text-slate-500">{item.label}</p>
          <p dir="ltr" className={`mt-1 text-right text-xl font-black tabular-nums ${item.tone === 'red' ? 'text-rose-700' : item.tone === 'teal' ? 'text-brand-teal' : 'text-brand-navy'}`}>{item.value}</p>
          {item.hint && <p className="mt-0.5 text-[11px] font-bold text-slate-500">{item.hint}</p>}
        </div>
      ))}
    </section>
  );
}

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-black ${statusStyles[status] || 'bg-slate-100 text-slate-700'}`}>{statusLabels[status] || status}</span>;
}

export function ProgressBar({ value, late }: { value: number; late?: boolean }) {
  const pct = Math.max(0, Math.min(100, Math.round(value || 0)));
  return (
    <div className="flex min-w-[110px] items-center gap-2">
      <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
        <div className={`h-full rounded-full ${late ? 'bg-amber-600' : 'bg-brand-teal'}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-9 text-left text-xs font-black tabular-nums text-slate-700">{pct}%</span>
    </div>
  );
}
