import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowUpLeft, CheckCircle2, Plus, Search } from 'lucide-react';
import type { Project, ProjectPhase, ProjectStatus } from '../../types';
import { derivePhaseExecution, deriveProjectExecution } from '../../lib/projectExecution';
import { projectDisplayNumber } from '../../lib/projectFinance.mjs';
import { voucherBtnClass, voucherBtnNavyClass, voucherBtnPrimaryClass, voucherInputClass, voucherTdClass, voucherThClass } from '../VoucherPrint';
import { fmtDate, fmtMoney, ProgressBar, ProjectShell, StatCards, StatusBadge } from './projectUi';
import { ListPager, pageSlice } from '../PagedList.tsx';

export interface ProjectFinanceSummary {
  revenueBeforeTax: number; collected: number; actualCost: number;
  margin: number | null; forecastMargin: number | null;
}
type Filter = 'all' | 'attention' | 'in_progress' | 'not_started' | 'completed' | 'stopped';

export function effectiveProjectStatus(project: Project, phases: ProjectPhase[]): ProjectStatus {
  if (project.status === 'not_started' && phases.some(phase =>
    phase.status === 'in_progress' || phase.status === 'completed' || phase.status === 'stopped' || phase.status === 'late'
    || (phase.progressPercentage || 0) > 0 || !!phase.actualStartDate)) return 'in_progress';
  return project.status;
}

export function projectAttention(project: Project, phases: ProjectPhase[], today: string): string[] {
  const items: string[] = [];
  const status = effectiveProjectStatus(project, phases);
  phases.forEach(phase => {
    if (phase.blocker?.description?.trim()) items.push(`عائق: ${phase.blocker.description}`);
  });
  if (status === 'stopped') items.push('مشروع متوقف');
  const late = phases.find(phase => derivePhaseExecution(phase, today).isLate);
  if (late) items.push(`مرحلة متأخرة: ${late.name.replace(/^\s*\d+[.)]\s*/, '')} · ${fmtDate(late.endDate)}`);
  const pending = [...(project.approvals || []), ...phases.flatMap(phase => phase.approvals || [])]
    .filter(approval => approval.status === 'pending').length;
  if (pending) items.push(`${pending} اعتماد معلّق`);
  const unassigned = phases.filter(phase => phase.status !== 'completed' && !phase.assignedTo && !phase.assignedToName).length;
  if (status === 'in_progress' && unassigned) items.push(`${unassigned} مرحلة بلا مسؤول`);
  if (status === 'in_progress' && !phases.length) items.push('خطة التنفيذ غير مضافة');
  return items;
}

export const ProjectPortfolio: React.FC<{
  projects: Project[]; phases: ProjectPhase[]; today: string;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  writeStatus: 'idle' | 'saving' | 'saved' | 'error';
  canEdit: boolean; canViewFinance: boolean;
  financeByProject: Map<string, ProjectFinanceSummary>;
  contractWarnings?: Map<string, string>;
  onOpen: (id: string) => void; onCreate: () => void;
}> = ({ projects, phases, today, syncStatus, writeStatus, canEdit, canViewFinance, financeByProject, contractWarnings, onOpen, onCreate }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [listPage, setListPage] = useState(1);
  const phasesByProject = useMemo(() => {
    const grouped = new Map<string, ProjectPhase[]>();
    phases.forEach(phase => grouped.set(phase.projectId, [...(grouped.get(phase.projectId) || []), phase]));
    return grouped;
  }, [phases]);
  const attentionByProject = useMemo(() => new Map(projects.map(project => {
    const items = projectAttention(project, phasesByProject.get(project.id) || [], today);
    const warning = contractWarnings?.get(project.id);
    // A project with no linked contract is an explicit attention item,
    // never a silent zero in the contract-value total (package C).
    if (warning) items.push(warning);
    return [project.id, items] as [string, string[]];
  })), [projects, phasesByProject, today, contractWarnings]);
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('ar');
    return projects.filter(project => {
      const status = effectiveProjectStatus(project, phasesByProject.get(project.id) || []);
      const matchesQuery = !needle || [project.name, project.number, project.clientName, project.contractNumber, project.siteName, project.managerName]
        .filter(Boolean).join(' ').toLocaleLowerCase('ar').includes(needle);
      return matchesQuery && (filter === 'all'
        || (filter === 'attention' && (attentionByProject.get(project.id)?.length || 0) > 0)
        || status === filter);
    });
  }, [projects, phasesByProject, attentionByProject, query, filter]);
  const active = projects.filter(project => effectiveProjectStatus(project, phasesByProject.get(project.id) || []) === 'in_progress');
  const attentionCount = [...attentionByProject.values()].reduce((sum, items) => sum + items.length, 0);
  // Contract value covers running AND upcoming (not-started) projects:
  // counting in-progress only read 0 while signed contracts sat in
  // not-started projects (package C). Completed/stopped stay out.
  const contractProjects = projects.filter(project =>
    ['in_progress', 'not_started'].includes(effectiveProjectStatus(project, phasesByProject.get(project.id) || [])));
  const activeFinance = contractProjects.map(project => financeByProject.get(project.id)).filter(Boolean) as ProjectFinanceSummary[];
  const contractValue = activeFinance.reduce((sum, item) => sum + item.revenueBeforeTax, 0);
  const collected = activeFinance.reduce((sum, item) => sum + item.collected, 0);
  const unlinkedCount = contractProjects.filter(project => contractWarnings?.get(project.id)).length;
  const margins = activeFinance.map(item => item.forecastMargin).filter((value): value is number => value != null);
  const avgMargin = margins.length ? Math.round(margins.reduce((sum, value) => sum + value, 0) / margins.length * 10) / 10 : null;
  const hasError = writeStatus === 'error' || syncStatus === 'error';
  // First load: an empty list while syncing is "not loaded yet", not zero
  // projects. Never present it as an empty register.
  const loading = (syncStatus === 'syncing' || syncStatus === 'idle') && projects.length === 0;
  const syncCopy = hasError ? 'تعذرت المزامنة أو الحفظ' : loading ? 'جارٍ تحميل المشاريع…' : writeStatus === 'saving' || syncStatus === 'syncing' ? 'جارٍ الحفظ…' : 'البيانات متزامنة';
  const filters: Array<[Filter, string]> = [
    ['all', 'الكل'], ['attention', 'يحتاج متابعة'], ['in_progress', 'قيد التنفيذ'],
    ['not_started', 'لم يبدأ'], ['stopped', 'متوقف'], ['completed', 'مكتمل'],
  ];
  return (
    <ProjectShell title="المشاريع" subtitle="تنفيذ ومال في مكان واحد: مراحل، تكاليف، تحصيل وهامش"
      actions={<>
        <span role="status" className={`hidden rounded px-2.5 py-1.5 text-xs font-extrabold sm:inline ${hasError ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{syncCopy}</span>
        {canEdit && <button type="button" onClick={onCreate} className={voucherBtnPrimaryClass}><Plus size={15} /> مشروع جديد</button>}
      </>}
      bottomNav={[
        ['المشاريع', () => setFilter('all'), filter === 'all'],
        ['جارية', () => setFilter('in_progress'), filter === 'in_progress'],
        ['متابعة', () => setFilter('attention'), filter === 'attention'],
        ...(canEdit ? [['جديد', onCreate, false] as [string, () => void, boolean]] : []),
      ]}>
      {loading && <p role="status" className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">جارٍ تحميل المشاريع من السحابة… الأعداد تظهر بعد اكتمال التحميل، ولا تعني «لا مشاريع».</p>}
      <StatCards items={[
        { label: 'مشاريع نشطة', value: loading ? '…' : String(active.length), hint: loading ? 'جارٍ التحميل…' : `${projects.length} مشروع في السجل` },
        { label: 'يحتاج متابعة', value: String(attentionCount), tone: attentionCount ? 'red' : 'teal', hint: attentionCount ? 'عوائق وتأخير واعتمادات' : 'لا عناصر عاجلة' },
        ...(canViewFinance ? [
          { label: 'قيمة عقود الجارية والمقبلة قبل الضريبة', value: fmtMoney(contractValue), hint: `المحصّل ${fmtMoney(collected)} ر.س · ${contractProjects.length} مشروع${unlinkedCount ? ` · ⚠ ${unlinkedCount} بلا عقد مرتبط (قيمته غير محسوبة)` : ''}`, tone: unlinkedCount ? 'red' as const : 'navy' as const },
          { label: 'هامش متوقع متوسط', value: avgMargin == null ? '—' : `${avgMargin}%`, hint: avgMargin == null ? 'يرتبط بقيمة العقد والتكاليف' : 'بعد التكلفة الفعلية والملتزمة', tone: 'teal' as const },
        ] : [
          { label: 'مكتملة', value: String(projects.filter(p => p.status === 'completed').length) },
          { label: 'متوقفة', value: String(projects.filter(p => p.status === 'stopped').length), tone: 'red' as const },
        ]),
      ]} />
      {attentionCount > 0 && (
        <section className="rounded-md border border-slate-300 bg-white p-3" aria-label="يحتاج متابعة">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-black text-brand-navy">
            <AlertTriangle size={16} className="text-amber-600" /> يحتاج متابعة
            <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-900">{attentionCount} إجراء</span>
          </h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {projects.flatMap(project => (attentionByProject.get(project.id) || []).slice(0, 1).map(detail => ({ project, detail })))
              .slice(0, 4).map(({ project, detail }) => (
                <button key={project.id} type="button" onClick={() => onOpen(project.id)}
                  className="min-h-10 rounded border border-slate-200 bg-white px-3 py-2 text-right hover:bg-slate-50">
                  <span className="block truncate text-xs font-black text-brand-navy">{project.name}</span>
                  <span className="mt-0.5 block truncate text-[11px] font-bold text-slate-600">{detail}</span>
                </button>))}
          </div>
        </section>
      )}
      <section className="rounded-md border border-slate-300 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5" aria-label="تصفية المشاريع">
            {filters.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
                className={filter === value ? voucherBtnNavyClass : voucherBtnClass}>{label}</button>
            ))}
          </div>
          <span className="flex-1" />
          <label className="relative block w-full sm:w-[300px]">
            <span className="sr-only">بحث في المشاريع</span>
            <Search size={15} aria-hidden="true" className="absolute right-2.5 top-2.5 text-slate-500" />
            <input value={query} onChange={event => setQuery(event.target.value)}
              placeholder="الرقم، المشروع، العميل، العقد أو الموقع" className={`${voucherInputClass} pr-8`} />
          </label>
        </div>
        <p className="mt-2 text-xs font-bold text-slate-500">{visible.length} من {projects.length} مشروع</p>
      </section>
      <section className="overflow-x-auto rounded-md border border-slate-300 bg-white" aria-label="سجل المشاريع">
        <table className="w-full min-w-[980px] border-collapse text-[13px]">
          <thead><tr>
            <th className={voucherThClass}>المشروع</th><th className={voucherThClass}>العميل / الموقع</th>
            <th className={voucherThClass}>المدير</th><th className={voucherThClass}>الخطوة القادمة</th>
            <th className={voucherThClass}>الإنجاز</th>
            {canViewFinance && <th className={voucherThClass}>التكلفة حتى الآن</th>}
            {canViewFinance && <th className={voucherThClass}>الهامش</th>}
            <th className={voucherThClass}>الحالة</th><th className={voucherThClass}>فتح</th>
          </tr></thead>
          <tbody>
            {pageSlice<any>(visible, listPage).map(project => {
              const projectPhases = [...(phasesByProject.get(project.id) || [])].sort((a, b) => a.phaseIndex - b.phaseIndex);
              const execution = deriveProjectExecution(projectPhases, today);
              const status = effectiveProjectStatus(project, projectPhases);
              const next = projectPhases.find(phase => derivePhaseExecution(phase, today).status !== 'completed');
              const finance = financeByProject.get(project.id);
              return (
                <tr key={project.id} className="hover:bg-slate-50">
                  <td className={voucherTdClass}>
                    <button type="button" onClick={() => onOpen(project.id)} className="text-right">
                      <span className="block max-w-[240px] truncate font-black text-brand-navy">{project.name || 'مشروع بلا اسم'}</span>
                      <span dir="ltr" className="mt-0.5 block text-right text-[11px] font-bold text-slate-500">{projectDisplayNumber(project)}</span>
                      {contractWarnings?.get(project.id) && <span className="mt-0.5 block text-[11px] font-black text-rose-700">⚠ {contractWarnings.get(project.id)}</span>}
                    </button>
                  </td>
                  <td className={voucherTdClass}>
                    <span className="block font-bold">{project.clientName || 'عميل غير محدد'}</span>
                    {project.siteName && <span className="mt-0.5 block text-[11px] text-slate-500">{project.siteName}</span>}
                  </td>
                  <td className={voucherTdClass}>{project.managerName || 'غير مسند'}</td>
                  <td className={voucherTdClass}>
                    {next ? <>
                      <span className="block max-w-[190px] truncate font-bold">{next.name.replace(/^\s*\d+[.)]\s*/, '')}</span>
                      <span className="mt-0.5 block text-[11px] text-slate-500">{fmtDate(next.endDate)} · {next.assignedToName || 'بلا مسؤول'}</span>
                    </> : <span className="text-slate-500">جميع المراحل مكتملة</span>}
                  </td>
                  <td className={voucherTdClass}><ProgressBar value={execution.progress} late={execution.latePhaseCount > 0} /></td>
                  {canViewFinance && <td className={`${voucherTdClass} tabular-nums`} dir="ltr">{finance ? fmtMoney(finance.actualCost) : '—'}</td>}
                  {canViewFinance && <td className={`${voucherTdClass} font-black tabular-nums ${finance?.forecastMargin != null && finance.forecastMargin < 0 ? 'text-rose-700' : 'text-brand-teal'}`}>
                    {finance?.forecastMargin == null ? '—' : `${finance.forecastMargin}%`}</td>}
                  <td className={voucherTdClass}><StatusBadge status={status} /></td>
                  <td className={voucherTdClass}>
                    <button type="button" onClick={() => onOpen(project.id)} aria-label={`فتح المشروع ${project.name}`}
                      className="grid h-[30px] w-[30px] place-items-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">
                      <ArrowUpLeft size={15} /></button>
                  </td>
                </tr>
              );
            })}
            {!visible.length && (
              <tr><td colSpan={canViewFinance ? 9 : 7} className="p-10 text-center">
                <CheckCircle2 size={22} className="mx-auto text-slate-400" />
                <p className="mt-2 font-bold text-slate-600">{loading ? 'جارٍ تحميل المشاريع…' : projects.length ? 'لا توجد مشاريع مطابقة.' : 'لا توجد مشاريع بعد.'}</p>
                {!projects.length && !loading && canEdit && (
                  <button type="button" onClick={onCreate} className={`${voucherBtnPrimaryClass} mt-3`}><Plus size={15} /> مشروع جديد</button>)}
              </td></tr>
            )}
          </tbody>
        </table>
        <ListPager total={visible.length} page={listPage} onPage={setListPage} />
      </section>
    </ProjectShell>
  );
};
