import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronUp, Circle, FileImage, FilePlus2, FileText, ListChecks, LockKeyhole, Paperclip, ShieldCheck, UserRound, X } from 'lucide-react';
import type { Attachment, Project, ProjectExecutionApproval, ProjectExecutionChecklistItem, ProjectFile, ProjectPhase } from '../../types';
import { derivePhaseExecution, deriveProjectExecution } from '../../lib/projectExecution';

export interface ProjectExecutionPanelProps {
  project: Project;
  phases: ProjectPhase[];
  today: string;
  canEdit: boolean;
  canApprove: boolean;
  assignees: { id: string; name: string }[];
  onUpdatePhase: (id: string, patch: Partial<ProjectPhase>) => Promise<boolean>;
  onUpdateProject: (patch: Partial<Project>) => Promise<boolean>;
  onUploadDocument?: (file: File) => Promise<boolean>;
  onOpenDocument?: (attachment: Attachment) => Promise<void>;
}

const phaseState = (phase: ProjectPhase, today: string) => {
  const derived = derivePhaseExecution(phase, today);
  if (derived.isLate) return { label: 'متأخرة', style: 'bg-amber-50 text-amber-900', dot: 'bg-amber-600' };
  if (derived.status === 'completed') return { label: 'مكتملة', style: 'bg-emerald-50 text-emerald-900', dot: 'bg-emerald-600' };
  if (derived.status === 'in_progress') return { label: 'قيد التنفيذ', style: 'bg-sky-50 text-sky-900', dot: 'bg-sky-600' };
  if (derived.status === 'stopped') return { label: 'متوقفة', style: 'bg-rose-50 text-rose-900', dot: 'bg-rose-600' };
  return { label: 'لم تبدأ', style: 'bg-slate-100 text-slate-700', dot: 'bg-slate-400' };
};

const formatDate = (value?: string) => {
  if (!value) return 'غير محدد';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', year: 'numeric' });
};

const approvalTone: Record<ProjectExecutionApproval['status'], string> = {
  not_required: 'bg-slate-100 text-slate-600',
  pending: 'bg-amber-50 text-amber-900',
  approved: 'bg-emerald-50 text-emerald-900',
  rejected: 'bg-rose-50 text-rose-900'
};

const approvalLabel: Record<ProjectExecutionApproval['status'], string> = {
  not_required: 'غير مطلوب', pending: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض'
};

function Checklist({
  title,
  items,
  canEdit,
  onToggle,
  onSeed
}: {
  title: string;
  items: ProjectExecutionChecklistItem[];
  canEdit: boolean;
  onToggle: (item: ProjectExecutionChecklistItem) => void;
  onSeed?: () => void;
}) {
  const done = items.filter(item => item.completed).length;
  return (
    <section aria-label={title} className="border-b border-slate-200 py-4 last:border-b-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-black text-brand-navy"><ListChecks size={16} className="text-brand-teal" />{title}</h3>
        <span className="font-mono text-[11px] font-bold tabular-nums text-slate-600">{done}/{items.length}</span>
      </div>
      {items.length ? (
        <ul className="space-y-1.5">
          {items.map(item => (
            <li key={item.id}>
              <button type="button" disabled={!canEdit} aria-pressed={item.completed} onClick={() => onToggle(item)} className="flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-right transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal disabled:cursor-default">
                <span className={`mt-0.5 flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded border ${item.completed ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-400 bg-white text-transparent'}`}>{item.completed ? <Check size={12} strokeWidth={3} /> : <Circle size={8} />}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-xs font-bold ${item.completed ? 'text-slate-500 line-through decoration-slate-400' : 'text-slate-800'}`}>{item.title}</span>
                  {(item.completedAt || item.completedBy || item.notes) && <span className="mt-1 block text-[10px] leading-5 text-slate-500">{[item.completedBy, item.completedAt ? formatDate(item.completedAt) : '', item.notes].filter(Boolean).join(' · ')}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : onSeed && canEdit ? (
        <div className="rounded-md bg-slate-50 px-3 py-3">
          <p className="text-xs leading-5 text-slate-600">لم تُضف قائمة فحص التسليم لهذا المشروع.</p>
          <button type="button" onClick={onSeed} className="mt-2 text-xs font-black text-brand-teal underline decoration-slate-300 underline-offset-4 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal">إضافة قائمة الجاهزية الأساسية</button>
        </div>
      ) : <p className="text-xs text-slate-500">لا توجد بنود فحص مسجلة.</p>}
    </section>
  );
}

export const ProjectExecutionPanel: React.FC<ProjectExecutionPanelProps> = ({
  project, phases, today, canEdit, canApprove, assignees, onUpdatePhase, onUpdateProject, onUploadDocument, onOpenDocument
}) => {
  const [expandedPhase, setExpandedPhase] = useState<string | null>(() => phases.find(phase => phase.status === 'in_progress')?.id || phases.find(phase => derivePhaseExecution(phase, today).isLate)?.id || phases[0]?.id || null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [documentError, setDocumentError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [openingDocument, setOpeningDocument] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [progressDraft, setProgressDraft] = useState<Record<string, string>>({});
  const [blockerDrafts, setBlockerDrafts] = useState<Record<string, { description: string; owner: string; dueDate: string }>>({});
  const execution = useMemo(() => deriveProjectExecution(phases, today), [phases, today]);
  const projectPending = (project.approvals || []).filter(approval => approval.status === 'pending').length;
  const pendingPhaseApprovals = phases.reduce((total, phase) => total + (phase.approvals || []).filter(approval => approval.status === 'pending').length, 0);
  const blockers = useMemo(() => {
    const rows = phases.flatMap(phase => {
      const state = phaseState(phase, today);
      const items = [] as { id: string; projectId: string; title: string; detail: string; tone: 'amber' | 'sky' | 'rose' }[];
      if (phase.blocker?.description?.trim()) {
        const owner = phase.blocker.owner ? ` · المسؤول: ${phase.blocker.owner}` : '';
        const dueDate = phase.blocker.dueDate ? ` · مستهدف ${formatDate(phase.blocker.dueDate)}` : '';
        items.push({ id: `${phase.id}-blocker`, projectId: project.id, title: 'عائق مسجل', detail: `${phase.name} · ${phase.blocker.description}${owner}${dueDate}`, tone: 'rose' });
      }
      if (state.label === 'متأخرة') items.push({ id: `${phase.id}-late`, projectId: project.id, title: 'موعد المرحلة تجاوز المستهدف', detail: `${phase.name} · ${formatDate(phase.endDate)}`, tone: 'amber' });
      if (phase.status !== 'completed' && phase.status !== 'stopped' && !phase.assignedTo && !phase.assignedToName) items.push({ id: `${phase.id}-owner`, projectId: project.id, title: 'المرحلة تحتاج مسؤولاً', detail: phase.name, tone: 'sky' });
      const pending = (phase.approvals || []).filter(approval => approval.status === 'pending');
      pending.forEach(approval => items.push({ id: `${phase.id}-${approval.id}`, projectId: project.id, title: 'اعتماد ينتظر القرار', detail: `${phase.name} · ${approval.title}`, tone: 'rose' }));
      return items;
    });
    (project.approvals || []).filter(approval => approval.status === 'pending').forEach(approval => rows.push({ id: `project-${approval.id}`, projectId: project.id, title: 'اعتماد ينتظر القرار', detail: approval.title, tone: 'rose' }));
    return rows;
  }, [phases, project, today]);

  const updateBusy = useRef(false);
  const runUpdate = async (key: string, update: () => Promise<boolean>, success: string) => {
    if (updateBusy.current) return;
    updateBusy.current = true;
    setBusyKey(key);
    setMessage('');
    try {
      const saved = await update();
      setMessage(saved ? success : 'لم يتم حفظ التغيير. قد تكون البيانات تغيرت في جلسة أخرى. حدّث الصفحة لمراجعة أحدث نسخة ثم أعد التعديل.');
    } catch {
      setMessage('تعذر حفظ التغيير. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      updateBusy.current = false;
      setBusyKey(null);
    }
  };

  const patchPhase = (phase: ProjectPhase, patch: Partial<ProjectPhase>, success = 'تم حفظ تحديث المرحلة.') =>
    runUpdate(`phase:${phase.id}`, () => onUpdatePhase(phase.id, patch), success);

  const saveBlocker = (phase: ProjectPhase) => {
    const draft = blockerDrafts[phase.id] || phase.blocker || { description: '', owner: '', dueDate: '' };
    if (draft.description.trim() === (phase.blocker?.description || '') && draft.owner === (phase.blocker?.owner || '') && draft.dueDate === (phase.blocker?.dueDate || '')) return;
    const blocker = draft.description.trim() ? { ...draft, description: draft.description.trim() } : null;
    void patchPhase(phase, { blocker }, blocker ? 'تم حفظ العائق.' : 'تم إغلاق العائق.');
  };

  const updateChecklist = (scope: 'project' | ProjectPhase, item: ProjectExecutionChecklistItem) => {
    const checklist = (scope === 'project' ? project.checklist : scope.checklist) || [];
    const updated = checklist.map(current => current.id === item.id
      ? { ...current, completed: !current.completed, completedAt: !current.completed ? today : undefined }
      : current);
    if (scope === 'project') return runUpdate(`project-check:${item.id}`, () => onUpdateProject({ checklist: updated }), 'تم تحديث قائمة الجاهزية.');
    return patchPhase(scope, { checklist: updated }, 'تم تحديث فحص المرحلة.');
  };

  const seedProjectChecklist = () => {
    const checklist: ProjectExecutionChecklistItem[] = [
      { id: `QC-${project.id}-operation`, title: 'تسجيل نتيجة اختبار التشغيل', completed: false },
      { id: `QC-${project.id}-specification`, title: 'تأكيد مطابقة المواصفات المعتمدة', completed: false },
      { id: `QC-${project.id}-handover`, title: 'تجهيز وثائق الضمان والتسليم', completed: false }
    ];
    void runUpdate('project-checklist-seed', () => onUpdateProject({ checklist }), 'أُضيفت قائمة الجاهزية للمشروع.');
  };

  const addDeliveryApproval = () => {
    const approvals: ProjectExecutionApproval[] = [...(project.approvals || []), { id: `AP-${project.id}-${Date.now()}`, title: 'اعتماد التسليم', kind: 'delivery', status: 'pending' }];
    void runUpdate('project-approval-add', () => onUpdateProject({ approvals }), 'أُضيف اعتماد التسليم.');
  };

  const updateApproval = (approval: ProjectExecutionApproval, status: 'approved' | 'rejected') => {
    if (approval.kind === 'delivery' && !readyForDelivery) return;
    const approvals = (project.approvals || []).map(current => current.id === approval.id
      ? { ...current, status }
      : current);
    void runUpdate(`approval:${approval.id}`, () => onUpdateProject({ approvals }), status === 'approved' ? 'تم اعتماد التسليم.' : 'سُجّل رفض الاعتماد.');
  };

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || updateBusy.current) return;
    updateBusy.current = true;
    setDocumentError('');
    setBusyKey('document-upload');
    try {
      const uploaded = await onUploadDocument?.(file);
      if (!uploaded) setDocumentError('تعذر رفع الملف. أعد المحاولة أو تواصل مع مسؤول النظام.');
    } catch {
      setDocumentError('تعذر رفع الملف. تحقق من الاتصال ثم أعد المحاولة.');
    } finally {
      updateBusy.current = false;
      setBusyKey(null);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const openAttachment = async (attachment: Attachment) => {
    if (!onOpenDocument) return;
    setOpeningDocument(attachment.id);
    setDocumentError('');
    try { await onOpenDocument(attachment); }
    catch { setDocumentError('تعذر فتح الملف. قد تحتاج إلى صلاحية وصول أو إعادة المحاولة.'); }
    finally { setOpeningDocument(null); }
  };

  const attachments = project.attachments || [];
  const legacyFiles = project.files || [];
  const signedPdf = attachments.some(attachment => attachment.id === project.handoverDocumentId && attachment.type === 'pdf' && !!attachment.storagePath);
  const allPhasesCompleted = phases.length > 0 && phases.every(phase => derivePhaseExecution(phase, today).status === 'completed');
  const hasCompletedChecklist = (project.checklist || []).length > 0 && (project.checklist || []).every(item => item.completed);
  const blockersCleared = !phases.some(phase => !!phase.blocker?.description?.trim());
  const readyForDelivery = allPhasesCompleted && hasCompletedChecklist && signedPdf && blockersCleared;
  const deliveryApproval = (project.approvals || []).some(approval => approval.kind === 'delivery' && approval.status === 'approved');
  const canCloseProject = canApprove && allPhasesCompleted && hasCompletedChecklist && deliveryApproval && signedPdf && blockersCleared;
  const totalChecklist = (project.checklist || []).length + phases.reduce((total, phase) => total + (phase.checklist || []).length, 0);
  const completedChecklist = (project.checklist || []).filter(item => item.completed).length + phases.reduce((total, phase) => total + (phase.checklist || []).filter(item => item.completed).length, 0);

  const metrics = [
    { label: 'مراحل مكتملة', value: `${execution.completedPhaseCount}/${execution.totalPhaseCount}`, suffix: '' },
    { label: 'مراحل متأخرة', value: String(execution.latePhaseCount), suffix: '' },
    { label: 'بنود جاهزية', value: totalChecklist ? `${completedChecklist}/${totalChecklist}` : '—', suffix: '' },
    { label: 'اعتمادات معلقة', value: String(projectPending + pendingPhaseApprovals), suffix: '' }
  ];

  return (
    <div dir="rtl" className="space-y-5 text-slate-900">
      <section className="overflow-hidden rounded-md border border-slate-200 bg-white ">
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#f7f9fa] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <ActivityMark progress={execution.progress} />
            <div>
              <h2 className="text-sm font-black text-brand-navy">مسار التنفيذ</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">تابع المراحل والمسؤوليات والاستعداد للتسليم.</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs font-bold text-slate-600"><span className="font-mono text-lg font-black tabular-nums text-brand-navy">{execution.progress}%</span> إنجاز</div>
        </div>
        <div className="grid grid-cols-1 divide-x sm:grid-cols-2 sm:grid-cols-4 divide-x-reverse divide-slate-200">
          {metrics.map(metric => <div key={metric.label} className="px-5 py-3"><p className="text-[10px] font-bold text-slate-500">{metric.label}</p><p className="mt-1 font-mono text-lg font-black tabular-nums text-brand-navy">{metric.value}{metric.suffix}</p></div>)}
        </div>
        <div className="h-1 bg-slate-100"><div className="h-full bg-[#35778b] transition-[width] duration-300" style={{ width: `${execution.progress}%` }} /></div>
      </section>

      <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(0,1.65fr)_minmax(310px,0.85fr)]">
        <section aria-labelledby="project-phases-heading" className="overflow-hidden rounded-md border border-slate-200 bg-white ">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div><h2 id="project-phases-heading" className="text-sm font-black text-brand-navy">مراحل المشروع</h2><p className="mt-1 text-[11px] text-slate-500">المواعيد والمسؤول عن كل خطوة.</p></div>
            <span className="text-xs font-bold tabular-nums text-slate-600">{phases.length} مراحل</span>
          </div>
          {phases.length ? <ol className="divide-y divide-slate-100">
            {phases.map((phase, index) => {
              const state = phaseState(phase, today);
              const derived = derivePhaseExecution(phase, today);
              const displayPhaseName = phase.name.replace(/^\s*\d+[.)]\s*/, '');
              const isOpen = expandedPhase === phase.id;
              const progress = derived.status === 'completed' ? 100 : Math.max(0, Math.min(100, Math.round(phase.progressPercentage || 0)));
              return (
                <li key={phase.id} className="relative px-5 py-4">
                  {index < phases.length - 1 && <span aria-hidden="true" className="absolute right-[34px] top-[54px] bottom-[-1px] w-px bg-slate-200" />}
                  <div className="flex items-start gap-3">
                    <span className={`relative z-10 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white text-[11px] font-black text-white  ${state.dot}`}>{index + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-black text-slate-900">{displayPhaseName}</h3>
                            <span className={`rounded px-2 py-0.5 text-[10px] font-black ${state.style}`}>{state.label}</span>
                          </div>
                          <div className="mt-2 flex items-center gap-4 text-[11px] text-slate-600">
                            <span className="inline-flex items-center gap-1.5"><CalendarDays size={13} className="text-slate-500" />مخطط {formatDate(phase.startDate)} – {formatDate(phase.endDate)}</span>
                            {(phase.actualStartDate || phase.actualEndDate) && <span className="inline-flex items-center gap-1.5">فعلي {formatDate(phase.actualStartDate)} – {formatDate(phase.actualEndDate)}</span>}
                            <span className="inline-flex items-center gap-1.5"><UserRound size={13} className="text-slate-500" />{phase.assignedToName || 'لا يوجد مسؤول'}</span>
                            {derived.readiness.checklistTotal > 0 && <span className="inline-flex items-center gap-1.5"><ListChecks size={13} />{derived.readiness.checklistCompleted}/{derived.readiness.checklistTotal} فحوص</span>}
                          </div>
                          {phase.blocker?.description && <p className="mt-2 flex items-start gap-1.5 text-xs leading-5 text-rose-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" />عائق: {phase.blocker.description}{phase.blocker.owner ? ` · ${phase.blocker.owner}` : ''}{phase.blocker.dueDate ? ` · ${formatDate(phase.blocker.dueDate)}` : ''}</p>}
                          {!phase.blocker?.description && phase.notes && <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-600">{phase.notes}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <div className="w-28">
                            <div className="mb-1 flex justify-between text-[10px] font-bold text-slate-500"><span>التقدم</span><span className="font-mono tabular-nums">{progress}%</span></div>
                            <div role="progressbar" aria-label={`إنجاز ${phase.name}`} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-slate-200"><div className={`h-full rounded-full ${state.dot}`} style={{ width: `${progress}%` }} /></div>
                          </div>
                          <button type="button" aria-expanded={isOpen} aria-controls={`phase-controls-${phase.id}`} aria-label={`${isOpen ? 'إخفاء' : 'عرض'} تفاصيل ${phase.name}`} onClick={() => setExpandedPhase(isOpen ? null : phase.id)} className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal">{isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
                        </div>
                      </div>
                      {isOpen && <div id={`phase-controls-${phase.id}`} className="mt-4 border-t border-slate-100 pt-4">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <label className="text-[10px] font-bold text-slate-600">البداية المخططة<input disabled={!canEdit || busyKey === `phase:${phase.id}`} type="date" value={phase.startDate || ''} onChange={event => void patchPhase(phase, { startDate: event.target.value })} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100" /></label>
                          <label className="text-[10px] font-bold text-slate-600">البداية الفعلية<input disabled={!canEdit || busyKey === `phase:${phase.id}`} type="date" value={phase.actualStartDate || ''} onChange={event => void patchPhase(phase, { actualStartDate: event.target.value })} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100" /></label>
                          <label className="text-[10px] font-bold text-slate-600">الموعد المستهدف<input disabled={!canEdit || busyKey === `phase:${phase.id}`} type="date" value={phase.endDate || ''} onChange={event => void patchPhase(phase, { endDate: event.target.value })} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100" /></label>
                          <label className="text-[10px] font-bold text-slate-600">النهاية الفعلية<input disabled={!canEdit || busyKey === `phase:${phase.id}`} type="date" value={phase.actualEndDate || ''} onChange={event => void patchPhase(phase, { actualEndDate: event.target.value })} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100" /></label>
                        </div>
                        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <label className="text-[10px] font-bold text-slate-600">المسؤول<select disabled={!canApprove || busyKey === `phase:${phase.id}`} value={assignees.some(person => person.id === phase.assignedTo) ? phase.assignedTo : (phase.assignedTo || phase.assignedToName ? '__legacy_assignee__' : '')} onChange={event => { const person = assignees.find(candidate => candidate.id === event.target.value); void patchPhase(phase, { assignedTo: person?.id || '', assignedToName: person?.name || '' }); }} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100"><option value="">اختر مسؤولاً</option>{!assignees.some(person => person.id === phase.assignedTo) && (phase.assignedTo || phase.assignedToName) && <option value="__legacy_assignee__" disabled>{phase.assignedToName || 'مسؤول سابق'} (محفوظ سابقًا)</option>}{assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select>{!assignees.some(person => person.id === phase.assignedTo) && (phase.assignedTo || phase.assignedToName) && <span className="mt-1 block text-[10px] font-normal text-amber-800">التعيين السابق محفوظ؛ اختر مستخدمًا نشطًا لتحديثه.</span>}</label>
                          <label className="text-[10px] font-bold text-slate-600">الحالة<select disabled={!canEdit || busyKey === `phase:${phase.id}`} value={derived.isLate ? 'in_progress' : derived.status} onChange={event => void patchPhase(phase, { status: event.target.value as ProjectPhase['status'] })} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100"><option value="not_started">لم تبدأ</option><option value="in_progress">قيد التنفيذ</option><option value="completed">مكتملة</option><option value="stopped">متوقفة</option></select></label>
                          <label className="text-[10px] font-bold text-slate-600">نسبة الإنجاز<input disabled={!canEdit || busyKey === `phase:${phase.id}`} type="number" min="0" max="100" value={progressDraft[phase.id] ?? String(progress)} onChange={event => setProgressDraft(previous => ({ ...previous, [phase.id]: event.target.value }))} onBlur={event => { const value = Number(event.target.value); if (Number.isFinite(value) && value !== progress) void patchPhase(phase, { progressPercentage: Math.max(0, Math.min(100, value)) }); }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100" /></label>
                        </div>
                        <label className="mt-3 block text-[10px] font-bold text-slate-600">ملاحظات التنفيذ<textarea disabled={!canEdit || busyKey === `phase:${phase.id}`} value={notesDraft[phase.id] ?? phase.notes ?? ''} onChange={event => setNotesDraft(previous => ({ ...previous, [phase.id]: event.target.value }))} onBlur={event => { if (event.target.value !== (phase.notes || '')) void patchPhase(phase, { notes: event.target.value }); }} rows={2} className="mt-1 block w-full resize-y rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-5 text-slate-900 disabled:bg-slate-100" placeholder="سجّل ملاحظة مرتبطة بالتنفيذ أو التسليم" /></label>
                        <fieldset className="mt-4 rounded-md border border-slate-200 bg-slate-50/70 p-3">
                          <legend className="px-1 text-[10px] font-black text-slate-700">عائق المرحلة</legend>
                          <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(120px,1fr)_minmax(130px,1fr)_auto]">
                            <label className="text-[10px] font-bold text-slate-600">وصف العائق<input disabled={!canEdit || busyKey === `phase:${phase.id}`} type="text" value={blockerDrafts[phase.id]?.description ?? phase.blocker?.description ?? ''} onChange={event => setBlockerDrafts(previous => ({ ...previous, [phase.id]: { description: event.target.value, owner: previous[phase.id]?.owner ?? phase.blocker?.owner ?? '', dueDate: previous[phase.id]?.dueDate ?? phase.blocker?.dueDate ?? '' } }))} onBlur={() => saveBlocker(phase)} placeholder="ما الذي يمنع تقدم هذه المرحلة؟" className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100" /></label>
                            <label className="text-[10px] font-bold text-slate-600">المسؤول عن المتابعة<input disabled={!canEdit || busyKey === `phase:${phase.id}`} type="text" value={blockerDrafts[phase.id]?.owner ?? phase.blocker?.owner ?? ''} onChange={event => setBlockerDrafts(previous => ({ ...previous, [phase.id]: { description: previous[phase.id]?.description ?? phase.blocker?.description ?? '', owner: event.target.value, dueDate: previous[phase.id]?.dueDate ?? phase.blocker?.dueDate ?? '' } }))} onBlur={() => saveBlocker(phase)} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100" /></label>
                            <label className="text-[10px] font-bold text-slate-600">موعد المعالجة<input disabled={!canEdit || busyKey === `phase:${phase.id}`} type="date" value={blockerDrafts[phase.id]?.dueDate ?? phase.blocker?.dueDate ?? ''} onChange={event => setBlockerDrafts(previous => ({ ...previous, [phase.id]: { description: previous[phase.id]?.description ?? phase.blocker?.description ?? '', owner: previous[phase.id]?.owner ?? phase.blocker?.owner ?? '', dueDate: event.target.value } }))} onBlur={() => saveBlocker(phase)} className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100" /></label>
                            {phase.blocker?.description && canEdit && <button type="button" onClick={() => { setBlockerDrafts(previous => ({ ...previous, [phase.id]: { description: '', owner: '', dueDate: '' } })); void patchPhase(phase, { blocker: null }, 'تم إغلاق العائق.'); }} className="mb-0.5 inline-flex h-9 items-center gap-1 rounded-md border border-slate-300 px-2 text-[10px] font-bold text-slate-700 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal"><X size={13} /> إغلاق</button>}
                          </div>
                        </fieldset>
                        <Checklist title="فحوص المرحلة" items={phase.checklist || []} canEdit={canEdit && busyKey !== `phase:${phase.id}`} onToggle={item => void updateChecklist(phase, item)} />
                        {!canEdit && <p className="mt-2 inline-flex items-center gap-1 text-[10px] text-slate-500"><LockKeyhole size={12} /> لديك صلاحية عرض فقط.</p>}
                      </div>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol> : <div className="px-5 py-10 text-center"><FilePlus2 size={22} className="mx-auto text-slate-400" /><p className="mt-3 text-sm font-bold text-slate-700">لا توجد مراحل لهذا المشروع</p><p className="mt-1 text-xs text-slate-500">أضف خطة تنفيذ لبدء تسجيل التقدم والمسؤوليات.</p></div>}
          {message && <p role="status" className={`border-t px-5 py-3 text-xs font-bold ${message.startsWith('تعذر') || message.startsWith('لم يتم') ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{message}</p>}
        </section>

        <aside className="space-y-4">
          <section aria-labelledby="project-blockers-heading" className="rounded-md border border-slate-200 bg-white p-4 ">
            <div className="flex items-center justify-between gap-3">
              <div><h2 id="project-blockers-heading" className="flex items-center gap-2 text-sm font-black text-brand-navy"><AlertTriangle size={16} className="text-amber-600" />عوائق المتابعة</h2><p className="mt-1 text-[11px] text-slate-500">مواعيد ومسؤوليات وقرارات معلقة.</p></div>
              <span className={`rounded-md px-2 py-1 text-[10px] font-black tabular-nums ${blockers.length ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900'}`}>{blockers.length}</span>
            </div>
            {blockers.length ? <ul className="mt-3 divide-y divide-slate-100">
              {blockers.slice(0, 5).map(blocker => <li key={blocker.id} className="flex gap-2.5 py-2.5">
                <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${blocker.tone === 'amber' ? 'bg-amber-600' : blocker.tone === 'rose' ? 'bg-rose-600' : 'bg-sky-600'}`} />
                <span><span className="block text-xs font-bold text-slate-800">{blocker.title}</span><span className="mt-1 block text-[10px] leading-4 text-slate-600">{blocker.detail}</span></span>
              </li>)}
            </ul> : <p className="mt-4 rounded-md bg-emerald-50 px-3 py-3 text-xs font-semibold text-emerald-900">لا توجد عوائق متابعة ظاهرة حاليًا.</p>}
          </section>

          <section aria-labelledby="project-quality-heading" className="rounded-md border border-slate-200 bg-white px-4 ">
            <div className="border-b border-slate-200 py-4">
              <h2 id="project-quality-heading" className="flex items-center gap-2 text-sm font-black text-brand-navy"><ShieldCheck size={16} className="text-brand-teal" />الجودة والجاهزية للتسليم</h2>
              <p className="mt-1 text-[11px] leading-5 text-slate-500">سجل الفحوص المطلوبة قبل إقفال المشروع.</p>
            </div>
            <Checklist title="قائمة التسليم" items={project.checklist || []} canEdit={canEdit && busyKey === null} onToggle={item => void updateChecklist('project', item)} onSeed={seedProjectChecklist} />
            <div className="border-t border-slate-200 py-4">
              <div className="mb-3 flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-black text-brand-navy"><CheckCircle2 size={16} className="text-brand-teal" />اعتماد التسليم</h3>{canApprove && !(project.approvals || []).some(approval => approval.kind === 'delivery') && <button type="button" onClick={addDeliveryApproval} disabled={busyKey !== null || !readyForDelivery} title={!readyForDelivery ? 'أكمل الفحوص وحدد محضر PDF وأغلق العوائق أولاً' : undefined} className="text-[10px] font-black text-brand-teal hover:underline disabled:cursor-not-allowed disabled:text-slate-400">+ طلب اعتماد</button>}</div>
              {(project.approvals || []).length ? <ul className="space-y-2">
                {(project.approvals || []).map(approval => <li key={approval.id} className="rounded-md border border-slate-200 px-3 py-2.5">
                  <div className="flex items-start justify-between gap-3"><span className="text-xs font-bold text-slate-800">{approval.title}</span><span className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-black ${approvalTone[approval.status]}`}>{approvalLabel[approval.status]}</span></div>
                  {(approval.decidedBy || approval.decidedAt || approval.notes) && <p className="mt-1.5 text-[10px] leading-4 text-slate-600">{[approval.decidedBy, approval.decidedAt ? formatDate(approval.decidedAt) : '', approval.notes].filter(Boolean).join(' · ')}</p>}
                  {approval.status === 'pending' && canApprove && <>
                    {approval.kind === 'delivery' && !readyForDelivery && <p className="mt-2 text-[10px] leading-4 text-slate-600">يصبح الاعتماد متاحًا بعد اكتمال المراحل والفحوص واختيار محضر PDF وإغلاق العوائق.</p>}
                    <div className="mt-2 flex gap-2"><button type="button" disabled={busyKey !== null || (approval.kind === 'delivery' && !readyForDelivery)} onClick={() => updateApproval(approval, 'approved')} className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-700 px-2.5 text-[10px] font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"><Check size={13} /> اعتماد</button><button type="button" disabled={busyKey !== null || (approval.kind === 'delivery' && !readyForDelivery)} onClick={() => updateApproval(approval, 'rejected')} className="inline-flex h-8 items-center gap-1 rounded-md border border-rose-200 px-2.5 text-[10px] font-bold text-rose-800 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"><X size={13} /> رفض</button></div>
                  </>}
                </li>)}
              </ul> : <p className="text-xs leading-5 text-slate-600">لا يوجد طلب اعتماد تسليم مسجل.</p>}
            </div>
          </section>
        </aside>
      </div>

      <section aria-labelledby="project-documents-heading" className="overflow-hidden rounded-md border border-slate-200 bg-white ">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div><h2 id="project-documents-heading" className="flex items-center gap-2 text-sm font-black text-brand-navy"><Paperclip size={16} />وثائق المشروع</h2><p className="mt-1 text-[11px] text-slate-500">العقد، المخططات، وثائق الفحص والتسليم.</p></div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-bold tabular-nums text-slate-600">{attachments.length + legacyFiles.length} ملف</span>
            {canApprove && <label className="flex items-center gap-2 text-[10px] font-bold text-slate-600">محضر التسليم
              <select value={project.handoverDocumentId || ''} onChange={event => void runUpdate('handover-document', () => onUpdateProject({ handoverDocumentId: event.target.value || null }), 'تم تحديث محضر التسليم.')} disabled={busyKey !== null} className="h-9 max-w-64 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 disabled:bg-slate-100">
                <option value="">اختر ملف PDF مرفوعًا</option>
                {attachments.filter(attachment => attachment.type === 'pdf' && attachment.storagePath).map(attachment => <option key={attachment.id} value={attachment.id}>{attachment.name}</option>)}
              </select>
            </label>}
            {canEdit && onUploadDocument && <>
              <input ref={fileInput} id="project-document-upload" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={handleUpload} className="sr-only" />
              <button type="button" onClick={() => fileInput.current?.click()} disabled={busyKey === 'document-upload'} className="inline-flex h-9 items-center gap-2 rounded-md bg-brand-navy px-3 text-xs font-bold text-white hover:bg-[#142146] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal disabled:opacity-50"><FilePlus2 size={15} />{busyKey === 'document-upload' ? 'جارٍ الرفع…' : 'رفع وثيقة'}</button>
            </>}
          </div>
        </div>
        {documentError && <p role="alert" className="border-b border-rose-200 bg-rose-50 px-5 py-2.5 text-xs font-bold text-rose-900">{documentError}</p>}
        {attachments.length + legacyFiles.length ? <ul className="grid grid-cols-1 divide-x sm:grid-cols-2 divide-x-reverse divide-y divide-slate-100 lg:grid-cols-3 xl:grid-cols-4">
          {attachments.map(attachment => <li key={`attachment-${attachment.id}`} className="flex min-w-0 items-center gap-3 px-4 py-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600">{attachment.type === 'image' ? <FileImage size={17} /> : <FileText size={17} />}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold text-slate-800">{attachment.name}</span><span className="mt-1 block text-[10px] text-slate-500">{attachment.type === 'image' ? 'صورة' : 'PDF'} · {formatDate(attachment.date)}</span></span>
            {onOpenDocument && <button type="button" onClick={() => void openAttachment(attachment)} disabled={openingDocument === attachment.id} aria-label={`فتح ${attachment.name}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal disabled:opacity-50"><ArrowDownToLine size={15} /></button>}
          </li>)}
          {legacyFiles.map((file: ProjectFile) => <li key={`file-${file.id}`} className="flex min-w-0 items-center gap-3 px-4 py-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600">{file.type === 'image' ? <FileImage size={17} /> : <FileText size={17} />}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold text-slate-800">{file.name}</span><span className="mt-1 block text-[10px] text-slate-500">{file.type === 'contract' ? 'عقد' : file.type === 'invoice' ? 'فاتورة' : file.type === 'image' ? 'صورة' : 'وثيقة'} · {formatDate(file.date)}</span></span>
            {/^https:\/\//i.test(file.url) && <a href={file.url} target="_blank" rel="noreferrer" aria-label={`فتح ${file.name}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal"><ArrowDownToLine size={15} /></a>}
          </li>)}
        </ul> : <div className="flex items-center gap-3 px-5 py-5 text-xs text-slate-600"><FileText size={17} className="text-slate-400" /> لا توجد وثائق مسجلة لهذا المشروع.</div>}
      </section>

      <section aria-labelledby="project-close-heading" className="flex items-center justify-between gap-6 rounded-md border border-slate-200 bg-white px-5 py-4 ">
        <div>
          <h2 id="project-close-heading" className="text-sm font-black text-brand-navy">إقفال المشروع</h2>
          <p className="mt-1 text-xs text-slate-600">يلزم اكتمال المراحل والفحوص، اعتماد التسليم، اختيار محضر PDF، وإغلاق العوائق.</p>
          {!canCloseProject && project.status !== 'completed' && <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] font-semibold text-slate-600">
            <CloseRequirement ready={allPhasesCompleted} label="المراحل مكتملة" />
            <CloseRequirement ready={hasCompletedChecklist} label="الفحوص مكتملة" />
            <CloseRequirement ready={deliveryApproval} label="اعتماد التسليم مقبول" />
            <CloseRequirement ready={signedPdf} label="محضر PDF محدد" />
            <CloseRequirement ready={blockersCleared} label="العوائق مغلقة" />
          </ul>}
          {message && <p role="status" className={`mt-2 text-xs font-bold ${message.startsWith('تعذر') || message.startsWith('لم يتم') ? 'text-rose-800' : 'text-emerald-800'}`}>{message}</p>}
        </div>
        {project.status === 'completed' ? <span className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md bg-emerald-50 px-4 text-xs font-black text-emerald-900"><CheckCircle2 size={16} /> المشروع مقفل</span> : <button type="button" disabled={!canCloseProject || busyKey === 'project-close'} onClick={() => void runUpdate('project-close', () => onUpdateProject({ status: 'completed' }), 'تم إقفال المشروع.')} className="inline-flex h-11 shrink-0 items-center gap-2 rounded-md bg-brand-navy px-4 text-xs font-black text-white hover:bg-[#142146] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600">{busyKey === 'project-close' ? 'جارٍ الإقفال…' : 'إقفال المشروع'}<CheckCircle2 size={16} /></button>}
      </section>
    </div>
  );
};

function ActivityMark({ progress }: { progress: number }) {
  return <span className="flex h-9 w-9 items-center justify-center rounded-md bg-brand-teal-soft text-brand-teal" aria-hidden="true"><span className="relative flex h-4 w-4 items-end gap-0.5"><i className="h-2 w-1 rounded-sm bg-current opacity-70" /><i className="h-3 w-1 rounded-sm bg-current opacity-85" /><i className={`w-1 rounded-sm bg-current ${progress > 0 ? 'h-4' : 'h-1'}`} /></span></span>;
}

function CloseRequirement({ ready, label }: { ready: boolean; label: string }) {
  return <li className={`inline-flex items-center gap-1 ${ready ? 'text-emerald-800' : 'text-slate-600'}`}><span className={`h-1.5 w-1.5 rounded-full ${ready ? 'bg-emerald-700' : 'bg-slate-400'}`} aria-hidden="true" />{label}</li>;
}
