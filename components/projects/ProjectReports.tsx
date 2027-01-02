import React from 'react';
import { printDocument } from '../../lib/pdfShareService';
import { ArrowRight, Printer } from 'lucide-react';
import type { CompanyConfig, Project, ProjectPhase } from '../../types';
import { deriveProjectExecution } from '../../lib/projectExecution';
import { projectDisplayNumber, PROJECT_COST_CATEGORIES } from '../../lib/projectFinance.mjs';
import { ShareButton } from '../ShareButton';
import { voucherBtnClass, voucherBtnNavyClass, voucherFontStyle, voucherTdClass, voucherThClass } from '../VoucherPrint';
import { fmtDate, fmtMoney, ProjectShell, statusLabels } from './projectUi';
import { effectiveProjectStatus } from './ProjectPortfolio';

type Finance = ReturnType<typeof import('../../lib/projectFinance.mjs').computeProjectFinance>;

export function ProjectPrintDocument({ project, phases, finance, config, kind, today }: {
  project: Project;
  phases: ProjectPhase[];
  finance: Finance;
  config: CompanyConfig | null;
  kind: 'statement' | 'client_report';
  today: string;
}) {
  const progress = phases.length ? deriveProjectExecution(phases, today).progress : project.progress || 0;
  const number = projectDisplayNumber(project);
  const title = kind === 'statement' ? 'كشف تكاليف وربحية مشروع' : 'تقرير إنجاز مشروع';
  const info: Array<[string, string]> = [
    ['رقم المشروع', number],
    ['اسم المشروع', project.name],
    ['العميل', project.clientName],
    ['الموقع', project.siteName || '—'],
    ['العقد', project.contractNumber || '—'],
    ['الحالة', statusLabels[effectiveProjectStatus(project, phases)] || effectiveProjectStatus(project, phases)],
    ['البداية', fmtDate(project.startDate)],
    ['التسليم المستهدف', fmtDate(project.endDate)],
    ['نسبة الإنجاز', `${progress}%`],
  ];
  return (
    <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle}
      className="print-document jf-print-doc jf-project-document relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white print:py-1.5">
        <div className="flex items-center gap-3">
          {config?.logo
            ? <img src={config.logo} alt="" className="h-11 w-11 rounded bg-white object-contain p-1" />
            : <span className="grid h-11 w-11 place-items-center rounded bg-white text-lg font-black italic text-brand-navy">J</span>}
          <div>
            <p className="text-base font-black">{config?.headerTitle || 'جيلكو للمصاعد'}</p>
            <p className="text-[11px] font-bold text-teal-100">جيلكو المالية | JEELCO Finance</p>
          </div>
        </div>
        <div className="text-left text-[11px] font-bold leading-5">
          {config?.commercialRegistration && <p>السجل <span dir="ltr">{config.commercialRegistration}</span></p>}
          {config?.taxNumber && <p>الرقم الضريبي <span dir="ltr">{config.taxNumber}</span></p>}
          <p>تاريخ التقرير {fmtDate(today)}</p>
        </div>
      </header>
      <h2 className="my-3 text-center text-[22px] font-black text-brand-navy">{title}</h2>
      <dl className="overflow-hidden rounded border border-slate-300">
        {info.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr]">
            <dt className="bg-slate-100 px-2.5 py-1.5 text-xs font-black text-slate-600">{label}</dt>
            <dd className="px-2.5 py-1.5 text-[13px] font-bold">{value}</dd>
          </div>
        ))}
      </dl>

      {kind === 'statement' ? (
        <>
          <h3 className="mb-2 mt-4 border-b-2 border-brand-teal pb-1.5 text-sm font-black text-brand-navy">الإيراد والتحصيل</h3>
          <table className="w-full border-collapse text-[13px]">
            <tbody>
              {[
                ['قيمة العقد قبل الضريبة', finance.revenue.beforeTax],
                ['ضريبة القيمة المضافة 15%', finance.revenue.tax],
                ['الإجمالي شامل الضريبة', finance.revenue.total],
                ['مطالب به', finance.claimed],
                ['مفوتر', finance.invoiced],
                ['محصّل', finance.collected],
                ['متبقي الفواتير', finance.receivable],
              ].map(([label, value]) => (
                <tr key={label as string}>
                  <td className={voucherTdClass}>{label}</td>
                  <td className={`${voucherTdClass} text-left font-black tabular-nums`} dir="ltr">{fmtMoney(value)} ر.س</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3 className="mb-2 mt-4 border-b-2 border-brand-teal pb-1.5 text-sm font-black text-brand-navy">التكاليف حسب البند ومصدرها</h3>
          <table className="w-full table-fixed border-collapse text-[12px] [&_td]:px-1.5 [&_th]:px-1.5">
            <colgroup><col className="w-[24%]" /><col className="w-[19%]" /><col className="w-[19%]" /><col className="w-[19%]" /><col className="w-[19%]" /></colgroup>
            <thead><tr>
              <th className={voucherThClass}>البند</th><th className={voucherThClass}>الميزانية</th>
              <th className={voucherThClass}>فعلي</th><th className={voucherThClass}>ملتزم</th>
              <th className={voucherThClass}>الانحراف</th>
            </tr></thead>
            <tbody>
              {PROJECT_COST_CATEGORIES.map(key => {
                const category = finance.categories[key];
                return (
                  <tr key={key}>
                    <td className={`${voucherTdClass} font-bold`}>{category.label}</td>
                    <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(category.budget)}</td>
                    <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(category.actual)}</td>
                    <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(category.committed)}</td>
                    <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{category.budget ? fmtMoney(category.variance) : '—'}</td>
                  </tr>);
              })}
            </tbody>
            <tfoot><tr className="font-black">
              <td className={voucherTdClass}>الإجمالي</td>
              <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(finance.budgetTotal)}</td>
              <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(finance.actualCost)}</td>
              <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(finance.committedCost)}</td>
              <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{finance.budgetTotal ? fmtMoney(finance.budgetVariance) : '—'}</td>
            </tr></tfoot>
          </table>
          <h3 className="mb-2 mt-4 border-b-2 border-brand-teal pb-1.5 text-sm font-black text-brand-navy">سجل المستندات المرتبطة</h3>
          <table className="w-full table-fixed border-collapse text-[12px] [&_td]:px-1.5 [&_th]:px-1.5">
            <colgroup><col className="w-[13%]" /><col className="w-[13%]" /><col className="w-[13%]" /><col className="w-[33%]" /><col className="w-[14%]" /><col className="w-[14%]" /></colgroup>
            <thead><tr>
              <th className={voucherThClass}>التاريخ</th><th className={voucherThClass}>المصدر</th>
              <th className={voucherThClass}>المرجع</th><th className={voucherThClass}>البيان</th>
              <th className={voucherThClass}>فعلي</th><th className={voucherThClass}>ملتزم</th>
            </tr></thead>
            <tbody>
              {finance.rows.map(row => (
                <tr key={row.id}>
                  <td className={voucherTdClass}>{fmtDate(row.date)}</td>
                  <td className={voucherTdClass}>{row.source}</td>
                  <td className={voucherTdClass} dir="ltr">{row.ref || '—'}</td>
                  <td className={voucherTdClass} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{row.description}</td>
                  <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(row.actual)}</td>
                  <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{fmtMoney(row.committed)}</td>
                </tr>))}
              {!finance.rows.length && <tr><td colSpan={6} className="p-6 text-center font-bold text-slate-400">لا تكاليف مرتبطة بعد.</td></tr>}
            </tbody>
          </table>
          <div className="jf-keep mt-4 grid gap-2 rounded border border-slate-300 bg-slate-50 p-3 text-[13px] font-bold sm:grid-cols-3">
            <p>ربح فعلي <b dir="ltr" className="tabular-nums">{finance.profit == null ? '—' : fmtMoney(finance.profit)}</b>
              {finance.margin != null && <> · هامش {finance.margin}%</>}</p>
            <p>ربح متوقع <b dir="ltr" className="tabular-nums">{finance.forecastProfit == null ? '—' : fmtMoney(finance.forecastProfit)}</b>
              {finance.forecastMargin != null && <> · هامش {finance.forecastMargin}%</>}</p>
            <p>تدفق نقدي <b dir="ltr" className="tabular-nums">{fmtMoney(finance.cashFlow)}</b> ر.س</p>
          </div>
          {finance.warnings.length > 0 && <p className="mt-2 text-xs font-bold text-amber-900">{finance.warnings.join(' ')}</p>}
        </>
      ) : (
        <>
          <h3 className="mb-2 mt-4 border-b-2 border-brand-teal pb-1.5 text-sm font-black text-brand-navy">مراحل الإنجاز</h3>
          <table className="w-full table-fixed border-collapse text-[12px] [&_td]:px-1.5 [&_th]:px-1.5">
            <colgroup><col className="w-[6%]" /><col className="w-[30%]" /><col className="w-[19%]" /><col className="w-[19%]" /><col className="w-[12%]" /><col className="w-[14%]" /></colgroup>
            <thead><tr>
              <th className={voucherThClass}>#</th><th className={voucherThClass}>المرحلة</th>
              <th className={voucherThClass}>البداية المخططة</th><th className={voucherThClass}>الموعد المستهدف</th>
              <th className={voucherThClass}>الإنجاز</th><th className={voucherThClass}>الحالة</th>
            </tr></thead>
            <tbody>
              {[...phases].sort((a, b) => a.phaseIndex - b.phaseIndex).map((phase, index) => {
                const pct = phase.status === 'completed' ? 100 : Math.max(0, Math.min(100, Math.round(phase.progressPercentage || 0)));
                return (
                  <tr key={phase.id}>
                    <td className={voucherTdClass}>{index + 1}</td>
                    <td className={`${voucherTdClass} font-bold`} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{phase.name.replace(/^\s*\d+[.)]\s*/, '')}</td>
                    <td className={voucherTdClass}>{fmtDate(phase.startDate)}</td>
                    <td className={voucherTdClass}>{fmtDate(phase.endDate)}</td>
                    <td className={`${voucherTdClass} tabular-nums`}>{pct}%</td>
                    <td className={voucherTdClass}>{phase.status === 'completed' ? 'مكتملة' : phase.status === 'in_progress' ? 'قيد التنفيذ' : phase.status === 'stopped' ? 'متوقفة' : 'لم تبدأ'}</td>
                  </tr>);
              })}
              {!phases.length && <tr><td colSpan={6} className="p-6 text-center font-bold text-slate-400">لا مراحل مسجلة.</td></tr>}
            </tbody>
          </table>
          <p className="jf-keep mt-4 text-center text-sm font-black text-brand-navy">نلتزم بتقديم أعلى معايير الجودة والسلامة. شكرًا لتعاملكم مع جيلكو للمصاعد.</p>
        </>
      )}
      <footer className="mt-4 border-t border-slate-300 pt-2 text-center text-[11px] font-bold text-slate-500">
        {[config?.footerText, config?.contactPhone, config?.contactEmail, config?.website].filter(Boolean).join(' · ')}
      </footer>
    </div>
  );
}

export function ProjectReports({ project, phases, finance, config, report, today, onBack }: {
  project: Project;
  phases: ProjectPhase[];
  finance: Finance;
  config: CompanyConfig | null;
  report: 'statement' | 'client_report';
  today: string;
  onBack: () => void;
}) {
  const number = projectDisplayNumber(project);
  const label = report === 'statement' ? 'كشف تكاليف المشروع' : 'تقرير إنجاز المشروع';
  return (
    <ProjectShell title={label} subtitle={`${project.name} · ${number}`}
      actions={<button type="button" onClick={onBack} className={voucherBtnClass}><ArrowRight size={15} /> ملف المشروع</button>}>
      <div className="no-print flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة</button>
        <ShareButton elementId="printable-area"
          fileName={`${label.replace(/\s+/g, '_')}_${number}`}
          documentTitle={`${label} رقم ${number}`}
          documentType="project" documentLabel={label} documentNumber={number}
          recipientName={project.clientName} recipientPhone={project.customerPhone || ''}
          className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
        <span className="text-xs font-bold text-slate-500">المشروع محفوظ، فالطباعة وPDF وواتساب متاحة. الإرسال بزر صريح فقط.</span>
      </div>
      <ProjectPrintDocument project={project} phases={phases} finance={finance} config={config} kind={report} today={today} />
    </ProjectShell>
  );
}
