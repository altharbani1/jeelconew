import type {
  ProjectApprovalStatus,
  ProjectExecutionApproval,
  ProjectExecutionChecklistItem,
  ProjectExecutionStatus,
  ProjectPhase,
  ProjectType
} from '../types';

export type ProjectPlanTemplate = ProjectType;

export interface PhaseExecutionInput {
  status?: string | null;
  endDate?: string | null;
  progressPercentage?: number | null;
  approvals?: ProjectExecutionApproval[] | null;
  checklist?: ProjectExecutionChecklistItem[] | null;
}

export interface PhaseExecutionSummary {
  status: ProjectExecutionStatus;
  isLate: boolean;
  readiness: {
    ready: boolean;
    checklistCompleted: number;
    checklistTotal: number;
    approvalsPending: number;
    approvalsRejected: number;
  };
}

export interface ProjectExecutionSummary {
  progress: number;
  latePhaseCount: number;
  completedPhaseCount: number;
  totalPhaseCount: number;
}

const PLAN_PHASES: Record<ProjectPlanTemplate, string[]> = {
  residential: [
    'التجهيزات المدنية وتجهيز البئر',
    'تركيب السكك والأبواب (الميكانيكا)',
    'تركيب الماكينة والمحرك',
    'الأعمال الكهربائية والكنترول',
    'التشغيل التجريبي والتسليم'
  ],
  commercial: [
    'اعتماد المخططات وتجهيز الموقع',
    'التجهيزات المدنية وتجهيز البئر',
    'تركيب السكك والأبواب',
    'تركيب الماكينة والأنظمة الكهربائية',
    'الاختبار والتشغيل والتسليم'
  ],
  maintenance: [
    'معاينة الموقع وتشخيص العطل',
    'تنفيذ أعمال الصيانة',
    'اختبار المصعد وتسليم الموقع'
  ],
  modernization: [
    'معاينة المصعد واعتماد نطاق التحديث',
    'فك المكونات وتجهيز الموقع',
    'تركيب المكونات والأنظمة الجديدة',
    'الاختبار وضبط التشغيل',
    'التسليم والتدريب'
  ]
};

function todayKey(today: string | Date | undefined): string {
  if (!today) return new Date().toISOString().slice(0, 10);
  if (today instanceof Date) return today.toISOString().slice(0, 10);
  return today.slice(0, 10);
}

function normalizedStatus(status: string | null | undefined): ProjectExecutionStatus {
  switch (status) {
    case 'in_progress':
    case 'completed':
    case 'stopped':
    case 'not_started':
      return status;
    // `late` was historically persisted as a phase status. Lateness is now
    // derived from the due date while the underlying status stays active.
    case 'late':
    default:
      return status === 'late' ? 'in_progress' : 'not_started';
  }
}

function approvalStatus(approval: ProjectExecutionApproval): ProjectApprovalStatus {
  return approval?.status ?? 'pending';
}

export function derivePhaseExecution(
  phase: PhaseExecutionInput,
  today?: string | Date
): PhaseExecutionSummary {
  const status = normalizedStatus(phase.status);
  const dueDate = phase.endDate?.slice(0, 10) ?? '';
  const isLate = status !== 'completed' && status !== 'stopped' && !!dueDate && todayKey(today) > dueDate;
  const checklist = Array.isArray(phase.checklist) ? phase.checklist : [];
  const approvals = Array.isArray(phase.approvals) ? phase.approvals : [];
  const checklistCompleted = checklist.filter(item => item?.completed === true).length;
  const approvalsPending = approvals.filter(item => approvalStatus(item) === 'pending').length;
  const approvalsRejected = approvals.filter(item => approvalStatus(item) === 'rejected').length;
  const approvalsComplete = approvals.every(item => {
    const current = approvalStatus(item);
    return current === 'approved' || current === 'not_required';
  });

  return {
    status,
    isLate,
    readiness: {
      ready: checklistCompleted === checklist.length && approvalsComplete,
      checklistCompleted,
      checklistTotal: checklist.length,
      approvalsPending,
      approvalsRejected
    }
  };
}

export function deriveProjectExecution(
  phases: Array<PhaseExecutionInput> | null | undefined,
  today?: string | Date
): ProjectExecutionSummary {
  const safePhases = Array.isArray(phases) ? phases : [];
  if (safePhases.length === 0) {
    return { progress: 0, latePhaseCount: 0, completedPhaseCount: 0, totalPhaseCount: 0 };
  }

  const summaries = safePhases.map(phase => derivePhaseExecution(phase, today));
  const progress = Math.round(safePhases.reduce((sum, phase, index) => {
    if (summaries[index].status === 'completed') return sum + 100;
    const value = Number(phase.progressPercentage);
    return sum + (Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0);
  }, 0) / safePhases.length);

  return {
    progress,
    latePhaseCount: summaries.filter(summary => summary.isLate).length,
    completedPhaseCount: summaries.filter(summary => summary.status === 'completed').length,
    totalPhaseCount: safePhases.length
  };
}

export function createProjectPlan(
  projectId: string,
  template: ProjectPlanTemplate = 'residential',
  date = ''
): ProjectPhase[] {
  const names = PLAN_PHASES[template] ?? PLAN_PHASES.residential;
  return names.map((name, index) => ({
    id: `PH-${projectId}-${index + 1}`,
    projectId,
    name: `${index + 1}. ${name}`,
    phaseIndex: (index % 3) as ProjectPhase['phaseIndex'],
    status: 'not_started',
    startDate: date,
    endDate: '',
    expectedCost: 0,
    actualCost: 0,
    progressPercentage: 0,
    assignedTo: '',
    assignedToName: '',
    approvals: [],
    checklist: []
  }));
}
