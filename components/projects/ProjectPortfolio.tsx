import React, { useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowUpLeft, BriefcaseBusiness, CheckCircle2, Clock3, FilePlus2, MapPin, Plus, Search, SlidersHorizontal, Users } from 'lucide-react';
import type { Project, ProjectExecutionApproval, ProjectPhase, ProjectStatus } from '../../types';
import { derivePhaseExecution, deriveProjectExecution } from '../../lib/projectExecution';

export interface ProjectPortfolioProps {
  projects: Project[];
  phases: ProjectPhase[];
  today: string;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  writeStatus: 'idle' | 'saving' | 'saved' | 'error';
  canEdit: boolean;
  onOpen: (id: string) => void;
  onCreate: () => void;
}

type PortfolioFilter = 'all' | 'attention' | 'active' | 'not_started' | 'completed';
type BlockerRecord = { description: string; owner: string; dueDate: string };

const projectStatusLabels: Record<ProjectStatus, string> = {
  not_started: 'لم يبدأ',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتمل',
  stopped: 'متوقف'
};

const projectStatusStyles: Record<ProjectStatus, string> = {
  not_started: 'bg-slate-100 text-slate-700',
  in_progress: 'bg-sky-50 text-sky-800',
  completed: 'bg-emerald-50 text-emerald-800',
  stopped: 'bg-rose-50 text-rose-800'
};

const formatDate = (value?: string) => {
  if (!value) return 'غير محدد';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('ar-SA', { day: 'numeric', month: 'short', year: 'numeric' });
};

interface ProjectAttention {
  project: Project;
  label: string;
  detail: string;
  kind: 'blocker' | 'late' | 'approval' | 'assignment' | 'stopped' | 'plan';
}

function getProjectAttention(project: Project, projectPhases: ProjectPhase[], today: string): ProjectAttention[] {
  const attention: ProjectAttention[] = [];
  const execution = deriveProjectExecution(projectPhases, today);
  const status = effectiveProjectStatus(project, projectPhases);
  projectPhases.forEach(phase => {
    const blocker = (phase as ProjectPhase & { blocker?: BlockerRecord | null }).blocker;
    if (blocker?.description?.trim()) {
      const owner = blocker.owner ? ` · المسؤول: ${blocker.owner}` : '';
      const dueDate = blocker.dueDate ? ` · مستهدف ${formatDate(blocker.dueDate)}` : '';
      attention.push({ project, label: 'عائق مسجل', detail: `${phase.name} · ${blocker.description}${owner}${dueDate}`, kind: 'blocker' });
    }
  });
  const latePhase = projectPhases.find(phase => derivePhaseExecution(phase, today).isLate);

  if (status === 'stopped') {
    attention.push({ project, label: 'مشروع متوقف', detail: 'راجع سبب الإيقاف وحدد الإجراء التالي', kind: 'stopped' });
  }
  if (latePhase) {
    attention.push({ project, label: 'مرحلة متأخرة', detail: `${latePhase.name} · الموعد ${formatDate(latePhase.endDate)}`, kind: 'late' });
  }

  const readyForDelivery = projectPhases.length > 0
    && projectPhases.every(phase => derivePhaseExecution(phase, today).status === 'completed')
    && (project.checklist || []).length > 0
    && (project.checklist || []).every(item => item.completed)
    && !!project.handoverDocumentId
    && (project.attachments || []).some(attachment => attachment.id === project.handoverDocumentId && attachment.type === 'pdf' && !!attachment.storagePath)
    && !projectPhases.some(phase => !!phase.blocker?.description?.trim());
  const pendingApprovals = [
    ...(project.approvals || []),
    ...projectPhases.flatMap(phase => phase.approvals || [])
  ].filter((approval: ProjectExecutionApproval) => approval.status === 'pending'
    && (approval.kind !== 'delivery' || readyForDelivery));
  if (pendingApprovals.length > 0) {
    attention.push({ project, label: 'اعتماد ينتظر القرار', detail: `${pendingApprovals.length} اعتماد${pendingApprovals.length === 1 ? '' : 'ات'} معلّق`, kind: 'approval' });
  }

  const unassigned = projectPhases.filter(phase => phase.status !== 'completed' && !phase.assignedTo && !phase.assignedToName).length;
  if (status === 'in_progress' && unassigned > 0) {
    attention.push({ project, label: 'مرحلة بلا مسؤول', detail: `${unassigned} مرحلة تحتاج إلى إسناد`, kind: 'assignment' });
  }
  if (status === 'in_progress' && execution.totalPhaseCount === 0) {
    attention.push({ project, label: 'خطة التنفيذ غير مضافة', detail: 'أضف مراحل المشروع للبدء بمتابعته', kind: 'plan' });
  }
  return attention;
}

function effectiveProjectStatus(project: Project, projectPhases: ProjectPhase[]): ProjectStatus {
  if (project.status === 'not_started' && projectPhases.some(phase =>
    phase.status === 'in_progress' || phase.status === 'completed' || phase.status === 'stopped' || phase.status === 'late'
    || (phase.progressPercentage || 0) > 0 || !!phase.actualStartDate
  )) return 'in_progress';
  return project.status;
}

const attentionStyle: Record<ProjectAttention['kind'], { icon: React.ElementType; chip: string; mark: string }> = {
  blocker: { icon: AlertTriangle, chip: 'text-rose-900 bg-rose-50', mark: 'bg-rose-600' },
  late: { icon: Clock3, chip: 'text-amber-900 bg-amber-50', mark: 'bg-amber-500' },
  approval: { icon: CheckCircle2, chip: 'text-indigo-900 bg-indigo-50', mark: 'bg-indigo-500' },
  assignment: { icon: Users, chip: 'text-sky-900 bg-sky-50', mark: 'bg-sky-500' },
  stopped: { icon: AlertTriangle, chip: 'text-rose-900 bg-rose-50', mark: 'bg-rose-500' },
  plan: { icon: FilePlus2, chip: 'text-slate-800 bg-slate-100', mark: 'bg-slate-500' }
};

export const ProjectPortfolio: React.FC<ProjectPortfolioProps> = ({ projects, phases, today, syncStatus, writeStatus, canEdit, onOpen, onCreate }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PortfolioFilter>('all');

  const phasesByProject = useMemo(() => {
    const grouped = new Map<string, ProjectPhase[]>();
    phases.forEach(phase => grouped.set(phase.projectId, [...(grouped.get(phase.projectId) || []), phase]));
    return grouped;
  }, [phases]);

  const attentionItems = useMemo(
    () => projects.flatMap(project => getProjectAttention(project, phasesByProject.get(project.id) || [], today)),
    [projects, phasesByProject, today]
  );

  const visibleProjects = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('ar');
    return projects.filter(project => {
      const projectPhases = phasesByProject.get(project.id) || [];
      const status = effectiveProjectStatus(project, projectPhases);
      const attention = getProjectAttention(project, projectPhases, today).length > 0;
      const matchesQuery = !normalizedQuery || [project.name, project.clientName, project.id, project.contractNumber, project.siteName, project.managerName]
        .filter(Boolean).join(' ').toLocaleLowerCase('ar').includes(normalizedQuery);
      const matchesFilter = filter === 'all'
        || (filter === 'attention' && attention)
        || (filter === 'active' && status === 'in_progress')
        || status === filter;
      return matchesQuery && matchesFilter;
    });
  }, [projects, phasesByProject, today, query, filter]);

  const overview = useMemo(() => ({
    active: projects.filter(project => effectiveProjectStatus(project, phasesByProject.get(project.id) || []) === 'in_progress').length,
    attention: attentionItems.length,
    completed: projects.filter(project => project.status === 'completed').length
  }), [projects, attentionItems]);

  const hasSaveError = writeStatus === 'error' || syncStatus === 'error';
  const isSaving = !hasSaveError && (writeStatus === 'saving' || syncStatus === 'syncing');
  const syncCopy = writeStatus === 'error' ? 'تعذر حفظ آخر تعديل مشروع' : syncStatus === 'error' ? 'تعذرت مزامنة البيانات' : isSaving ? 'جارٍ حفظ التغييرات' : writeStatus === 'saved' ? 'آخر تعديل مشروع محفوظ' : syncStatus === 'synced' ? 'البيانات متزامنة' : 'جارٍ الاتصال بالسحابة';
  const syncTone = hasSaveError ? 'text-rose-800 bg-rose-50' : isSaving ? 'text-sky-800 bg-sky-50' : 'text-emerald-800 bg-emerald-50';

  return (
    <main dir="rtl" className="flex-1 min-h-0 overflow-y-auto bg-[#eef2f5] text-slate-900">
      <div className="mx-auto max-w-[1600px] space-y-6 px-8 py-7">
        <header className="flex items-start justify-between gap-6">
          <div>
            <h1 className="text-[28px] font-black tracking-tight text-[#12334a]">محفظة المشاريع</h1>
            <p className="mt-1 text-sm text-slate-600">رتّب المتابعة حسب ما يحتاج تدخلك، ثم افتح سجل التنفيذ.</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className={`inline-flex h-10 items-center gap-2 rounded-lg px-3 text-xs font-bold ${syncTone}`}>
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${hasSaveError ? 'bg-rose-600' : isSaving ? 'bg-sky-600 animate-pulse' : 'bg-emerald-600'}`} />
              {syncCopy}
            </span>
            {canEdit && <button onClick={onCreate} className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#12334a] px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#194761] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d39b35] focus-visible:ring-offset-2"><Plus size={18} /> مشروع جديد</button>}
          </div>
        </header>

        <section aria-labelledby="project-attention-heading" className="grid grid-cols-[minmax(0,1fr)_300px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 id="project-attention-heading" className="flex items-center gap-2 text-base font-black text-[#12334a]"><AlertTriangle size={18} className="text-amber-600" /> يحتاج متابعة</h2>
                <p className="mt-1 text-xs text-slate-500">العناصر مرتبة حسب الحالة التي تتطلب إجراءً.</p>
              </div>
              <span className="rounded-md bg-amber-50 px-2.5 py-1 text-xs font-black tabular-nums text-amber-900">{attentionItems.length} إجراء</span>
            </div>
            {attentionItems.length === 0 ? (
              <div className="flex min-h-[94px] items-center gap-3 border-t border-slate-100 text-sm text-slate-600">
                <CheckCircle2 size={20} className="text-emerald-700" /> لا توجد عناصر عاجلة في المشاريع الحالية.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                {attentionItems.slice(0, 4).map((item, index) => {
                  const { icon: Icon, chip, mark } = attentionStyle[item.kind];
                  return (
                    <button key={`${item.project.id}-${item.kind}-${index}`} onClick={() => onOpen(item.project.id)} className="group flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-3 text-right transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d39b35]">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${chip}`}><Icon size={17} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 truncate text-xs font-black text-slate-900">{item.project.name}<span className={`h-1.5 w-1.5 shrink-0 rounded-full ${mark}`} /></span>
                        <span className="mt-1 block truncate text-[11px] font-bold text-slate-600">{item.label} <span className="font-normal text-slate-500">· {item.detail}</span></span>
                      </span>
                      <ArrowUpLeft size={15} className="shrink-0 text-slate-400 transition-transform group-hover:-translate-x-0.5 group-hover:-translate-y-0.5" />
                    </button>
                  );
                })}
              </div>
            )}
            {attentionItems.length > 4 && <p className="mt-3 text-left text-[11px] font-bold text-slate-500">+ {attentionItems.length - 4} عناصر أخرى ضمن التصفية</p>}
          </div>
          <aside className="flex flex-col justify-between border-r border-slate-200 bg-[#f7f9fa] p-5">
            <div>
              <p className="text-xs font-bold text-slate-500">متابعة التنفيذ</p>
              <p className="mt-2 text-4xl font-black tabular-nums leading-none text-[#12334a]">{overview.active}<span className="mr-2 text-sm font-bold text-slate-500">نشط</span></p>
            </div>
            <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-4">
              <div><p className="text-[11px] font-bold text-slate-500">إجراءات مطلوبة</p><p className="mt-1 text-xl font-black tabular-nums text-amber-800">{overview.attention}</p></div>
              <div><p className="text-[11px] font-bold text-slate-500">مكتمل</p><p className="mt-1 text-xl font-black tabular-nums text-emerald-800">{overview.completed}</p></div>
            </div>
          </aside>
        </section>

        <section aria-labelledby="project-register-heading" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-6 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 id="project-register-heading" className="text-base font-black text-[#12334a]">سجل المشاريع</h2>
              <p className="mt-1 text-xs text-slate-500">{visibleProjects.length} من {projects.length} مشروع</p>
            </div>
            <div className="flex items-center gap-3">
              <label className="relative block w-[310px]">
                <span className="sr-only">بحث في المشاريع</span>
                <Search size={16} aria-hidden="true" className="absolute right-3 top-3 text-slate-500" />
                <input value={query} onChange={event => setQuery(event.target.value)} placeholder="اسم المشروع، العميل، العقد أو الموقع" className="h-10 w-full rounded-lg border border-slate-300 bg-white pr-9 pl-3 text-sm font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-500 focus:border-[#45687c] focus:outline-none focus:ring-2 focus:ring-[#45687c]/20" />
              </label>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1" aria-label="تصفية المشاريع">
                <SlidersHorizontal size={15} className="mx-2 text-slate-500" aria-hidden="true" />
                {([
                  ['all', 'الكل'], ['attention', 'متابعة'], ['active', 'نشط'], ['not_started', 'لم يبدأ'], ['completed', 'مكتمل']
                ] as [PortfolioFilter, string][]).map(([value, label]) => (
                  <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)} className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#45687c] ${filter === value ? 'bg-white text-[#12334a] shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{label}</button>
                ))}
              </div>
            </div>
          </div>

          <table className="w-full border-collapse text-right text-sm">
            <thead className="bg-[#f7f9fa] text-[11px] font-bold text-slate-600">
              <tr>
                <th scope="col" className="px-5 py-3">المشروع</th>
                <th scope="col" className="px-4 py-3">العميل / الموقع</th>
                <th scope="col" className="px-4 py-3">المسؤول</th>
                <th scope="col" className="px-4 py-3">المراحل</th>
                <th scope="col" className="px-4 py-3">الخطوة القادمة</th>
                <th scope="col" className="px-4 py-3">الإنجاز</th>
                <th scope="col" className="px-4 py-3">الحالة</th>
                <th scope="col" className="px-5 py-3 text-left">فتح</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleProjects.map(project => {
                const projectPhases = phasesByProject.get(project.id) || [];
                const execution = deriveProjectExecution(projectPhases, today);
                const effectiveStatus = effectiveProjectStatus(project, projectPhases);
                const late = execution.latePhaseCount > 0;
                const nextPhase = projectPhases.find(phase => derivePhaseExecution(phase, today).status !== 'completed');
                const nextDate = nextPhase?.startDate || nextPhase?.endDate;
                return (
                  <tr key={project.id} className="group transition-colors hover:bg-slate-50">
                    <th scope="row" className="px-5 py-3.5 text-right font-bold">
                      <button onClick={() => onOpen(project.id)} className="text-right focus-visible:outline-none focus-visible:underline focus-visible:decoration-2 focus-visible:underline-offset-4">
                        <span className="block max-w-[250px] truncate text-sm font-black text-[#12334a] group-hover:text-[#245a75]">{project.name || 'مشروع بلا اسم'}</span>
                        <span className="mt-1 block font-mono text-[10px] font-medium text-slate-500" dir="ltr">{project.contractNumber || project.id}</span>
                      </button>
                    </th>
                    <td className="px-4 py-3.5">
                      <span className="block font-bold text-slate-800">{project.clientName || 'عميل غير محدد'}</span>
                      {project.siteName && <span className="mt-1 flex items-center gap-1 text-[11px] text-slate-500"><MapPin size={12} /> {project.siteName}</span>}
                    </td>
                    <td className="px-4 py-3.5 text-xs font-semibold text-slate-700">{project.managerName || 'غير مسند'}</td>
                    <td className="px-4 py-3.5">
                      <span className="font-bold tabular-nums text-slate-800">{execution.completedPhaseCount}<span className="mx-1 text-slate-400">/</span>{execution.totalPhaseCount}</span>
                      <span className="mr-1 text-[11px] text-slate-500">مكتملة</span>
                      {late && <span className="mr-2 text-[11px] font-bold text-amber-800">· {execution.latePhaseCount} متأخرة</span>}
                    </td>
                    <td className="px-4 py-3.5">
                      {nextPhase ? <><span className="block max-w-[190px] truncate text-xs font-bold text-slate-800">{nextPhase.name.replace(/^\s*\d+[.)]\s*/, '')}</span><span className="mt-1 block text-[10px] text-slate-500">{nextDate ? formatDate(nextDate) : 'موعد غير محدد'} · {nextPhase.assignedToName || 'مسؤول غير محدد'}</span></> : <span className="text-xs text-slate-500">جميع المراحل مكتملة</span>}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex w-36 items-center gap-2">
                        <div role="progressbar" aria-label={`إنجاز ${project.name}`} aria-valuenow={execution.progress} aria-valuemin={0} aria-valuemax={100} className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                          <div className={`h-full rounded-full ${late ? 'bg-amber-600' : 'bg-[#2b6b83]'}`} style={{ width: `${execution.progress}%` }} />
                        </div>
                        <span className="w-9 text-left font-mono text-xs font-bold tabular-nums text-slate-700">{execution.progress}%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5"><span className={`inline-flex rounded-md px-2.5 py-1 text-[11px] font-black ${projectStatusStyles[effectiveStatus]}`}>{projectStatusLabels[effectiveStatus]}</span></td>
                    <td className="px-5 py-3.5 text-left"><button onClick={() => onOpen(project.id)} aria-label={`فتح المشروع ${project.name}`} className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 text-slate-600 transition-colors hover:border-slate-300 hover:bg-white hover:text-[#12334a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d39b35]"><ArrowUpLeft size={17} /></button></td>
                  </tr>
                );
              })}
              {visibleProjects.length === 0 && (
                <tr><td colSpan={8} className="px-5 py-12 text-center">
                  <BriefcaseBusiness size={24} className="mx-auto text-slate-400" />
                  <p className="mt-3 text-sm font-bold text-slate-700">{projects.length ? 'لم نعثر على مشاريع مطابقة' : 'لا توجد مشاريع في السجل بعد'}</p>
                  <p className="mt-1 text-xs text-slate-500">{projects.length ? 'عدّل البحث أو اختر حالة أخرى.' : 'أنشئ أول مشروع لبدء متابعة التنفيذ والمراحل.'}</p>
                  {!projects.length && canEdit && <button onClick={onCreate} className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg bg-[#12334a] px-4 text-xs font-bold text-white hover:bg-[#194761] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d39b35]"><Plus size={15} /> مشروع جديد</button>}
                </td></tr>
              )}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
};
