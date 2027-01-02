import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, FileText, Pencil, Trash2, Upload } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useData } from '../contexts/DataContext';
import { useHR } from '../contexts/HRContext';
import { useInventory } from '../contexts/InventoryContext';
import { useProject } from '../contexts/ProjectContext';
import { usePurchase } from '../contexts/PurchaseContext';
import { useSales } from '../contexts/SalesContext';
import { useSubcontract } from '../contexts/SubcontractContext';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { createProjectPlan, deriveProjectExecution } from '../lib/projectExecution';
import {
  computeProjectFinance, contractDeliveryDate, distributePhaseDates,
  effectiveContractBeforeTax, isContractEligibleForProject, nextProjectNumber,
  projectDisplayNumber, validateProjectContract, visibleProjectsForUser,
} from '../lib/projectFinance.mjs';
import { openProjectDocument, uploadProjectDocument } from '../services/projectDocuments';
import { projectContractWarning, resolveProjectContract } from '../lib/consistency.mjs';
import { supabase } from '../services/supabaseClient';
import { useConfirm } from './AppFeedback.tsx';
import { cloudService } from '../services/cloudService.ts';
import type { Project, ProjectActivityEntry, ProjectLaborAllocation, ProjectPhase } from '../types';
import {
  voucherBtnClass, voucherBtnNavyClass, voucherBtnPrimaryClass,
  voucherSectionClass, voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from './VoucherPrint';
import { ProjectExecutionPanel } from './projects/ProjectExecutionPanel';
import { ProjectFinancePanel } from './projects/ProjectFinancePanel';
import { ProjectForm } from './projects/ProjectForm';
import { ProjectMaterials } from './projects/ProjectMaterials';
import { effectiveProjectStatus, ProjectPortfolio } from './projects/ProjectPortfolio';
import { ProjectReports } from './projects/ProjectReports';
import { fmtDate, fmtMoney, ProgressBar, ProjectShell, StatCards, StatusBadge } from './projects/projectUi';

type View = 'portfolio' | 'create' | 'edit' | 'detail' | 'statement' | 'client_report';
type Tab = 'execution' | 'finance' | 'materials' | 'team' | 'documents' | 'activity';

const riyadhDate = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

const unwrap = (record: any): any => {
  if (!record || typeof record !== 'object') return record;
  if (record.data && typeof record.data === 'object' && !Array.isArray(record.data)) {
    return { ...record.data, id: record.id || record.data.id };
  }
  return record;
};
const unwrapAll = (records: any[] = []) => records.map(unwrap).filter(Boolean);

export function ProjectModule() {
  const confirmAction = useConfirm();
  const projectContext = useProject();
  const { currentUser, users, hasPermission } = useAuth();
  const { user } = useSupabaseAuth();
  const { config } = useData();
  const { customers, invoices, receipts, taxNotes } = useSales();
  const { purchaseInvoices, supplierPayments } = usePurchase();
  const { inventoryTransactions } = useInventory();
  const { hrEmployees, hrPayrolls } = useHR();
  const { subcontracts, subcontractors } = useSubcontract();

  const canView = hasPermission('view_projects');
  const role = currentUser?.role || user?.role || '';
  const canApprove = canView && ['admin', 'manager'].includes(role);
  const canEditExecution = canApprove || (canView && role === 'technician');
  const canViewFinance = canView && role !== 'technician'
    && (['admin', 'manager', 'accountant'].includes(role) || hasPermission('view_expenses'));
  const canViewInventory = hasPermission('view_inventory');

  const [view, setView] = useState<View>('portfolio');
  const [tab, setTab] = useState<Tab>('execution');
  const [today, setToday] = useState(riyadhDate);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [writeStatus, setWriteStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [uploading, setUploading] = useState(false);
  const pendingStoredId = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const allProjects = useMemo(() => unwrapAll(projectContext.projects) as Project[], [projectContext.projects]);
  const allPhases = useMemo(() => unwrapAll(projectContext.phases) as ProjectPhase[], [projectContext.phases]);
  const visibleProjects = useMemo(
    () => visibleProjectsForUser(allProjects, allPhases, (currentUser ? { id: currentUser.id, role } : null) as never) as Project[],
    [allProjects, allPhases, currentUser, role],
  );
  const visibleIds = useMemo(() => new Set(visibleProjects.map(project => project.id)), [visibleProjects]);
  const visiblePhases = useMemo(
    () => allPhases.filter(phase => visibleIds.has(phase.projectId)),
    [allPhases, visibleIds],
  );
  const project = visibleProjects.find(item => item.id === projectId);
  const projectPhases = useMemo(
    () => project ? allPhases.filter(phase => phase.projectId === project.id) : [],
    [allPhases, project],
  );

  const contracts = useMemo(() => unwrapAll(projectContext.contracts), [projectContext.contracts]);
  const claims = useMemo(() => unwrapAll(projectContext.claims), [projectContext.claims]);
  // Contract-link warnings are not financial data: shown even when the
  // viewer cannot see finance, so a missing link is never a silent 0.
  const contractWarnings = useMemo(() => new Map(visibleProjects.map(item =>
    [item.id, projectContractWarning(item, contracts)] as [string, string])
    .filter(([, warning]) => warning)), [visibleProjects, contracts]);
  const expenses = useMemo(() => unwrapAll(projectContext.expenses), [projectContext.expenses]);
  const customerRecords = useMemo(() => unwrapAll(customers), [customers]);
  const invoiceRecords = useMemo(() => unwrapAll(invoices), [invoices]);
  const receiptRecords = useMemo(() => unwrapAll(receipts), [receipts]);
  const purchaseRecords = useMemo(() => unwrapAll(purchaseInvoices), [purchaseInvoices]);
  const employeeRecords = useMemo(() => unwrapAll(hrEmployees).map(employee => ({
    ...employee, name: employee.name || employee.fullName || employee.employeeName || 'موظف',
  })), [hrEmployees]);
  const payrollRecords = useMemo(() => unwrapAll(hrPayrolls), [hrPayrolls]);

  const financeFor = (item: Project) => computeProjectFinance({
    project: item,
    contract: resolveProjectContract(item, contracts).contract || undefined,
    claims,
    invoices: invoiceRecords,
    receipts: receiptRecords,
    purchases: purchaseRecords,
    supplierPayments,
    taxNotes,
    allProjects,
    subcontracts,
    expenses,
    inventoryTransactions,
  });
  const financeByProject = useMemo(() => {
    const map = new Map<string, { revenueBeforeTax: number; collected: number; actualCost: number; margin: number | null; forecastMargin: number | null }>();
    if (canViewFinance) {
      visibleProjects.forEach(item => {
        const finance = financeFor(item);
        map.set(item.id, {
          revenueBeforeTax: finance.revenue.beforeTax,
          collected: finance.collected,
          actualCost: finance.actualCost,
          margin: finance.margin,
          forecastMargin: finance.forecastMargin,
        });
      });
    }
    return map;
    // financeFor reads the record arrays below; listing them keeps summaries current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleProjects, contracts, claims, invoiceRecords, receiptRecords, purchaseRecords, supplierPayments, taxNotes, allProjects, subcontracts, expenses, inventoryTransactions, canViewFinance]);
  const selectedFinance = useMemo(() => project ? financeFor(project) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, contracts, claims, invoiceRecords, receiptRecords, purchaseRecords, supplierPayments, taxNotes, allProjects, subcontracts, expenses, inventoryTransactions]);

  const people = useMemo(() => [...new Map([
    ...users.filter(person => person.status === 'active' && ['admin', 'manager', 'technician'].includes(person.role)),
    ...(currentUser ? [currentUser] : []),
  ].map(person => [person.id, { id: person.id, name: person.name, role: person.role }])).values()], [users, currentUser]);
  const managers = people.filter(person => ['admin', 'manager'].includes(person.role));
  const contractOptions = useMemo(() => contracts.flatMap(contract => {
    if (!contract.id || !contract.number) return [];
    // Draft/cancelled/ended contracts cannot start a project, and a
    // contract already linked to another project cannot be reused.
    if (!isContractEligibleForProject(contract)) return [];
    if (allProjects.some(item => item.contractId === contract.id && item.id !== projectId)) return [];
    const customerId = contract.customerId || contract.secondPartyId || undefined;
    const customer = customerRecords.find(item => item.id === customerId);
    return [{
      id: contract.id,
      number: contract.number,
      clientName: contract.secondPartyName || customer?.fullName || customer?.name || '',
      customerId,
      customerPhone: contract.customerPhone || contract.secondPartyPhone || customer?.phone || customer?.mobile,
      siteName: contract.location || contract.siteName,
      elevatorCount: contract.elevatorCount || contract.elevatorQuantity,
      valueBeforeTax: effectiveContractBeforeTax(contract, {}),
      totalValue: contract.totalValue,
      paymentTerms: contract.paymentTerms,
      expectedDeliveryDate: contractDeliveryDate(contract),
    }];
  }), [contracts, customerRecords, allProjects, projectId]);
  const customerOptions = useMemo(() => customerRecords.flatMap(customer => customer.id ? [{
    id: customer.id,
    name: customer.fullName || customer.name || customer.companyName || 'عميل',
    phone: customer.phone || customer.mobile,
  }] : []), [customerRecords]);

  useEffect(() => {
    const timer = window.setInterval(() => setToday(riyadhDate()), 60_000);
    const storedId = localStorage.getItem('jilco_nav_project_id');
    if (storedId) {
      localStorage.removeItem('jilco_nav_project_id');
      pendingStoredId.current = storedId;
    }
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const storedId = pendingStoredId.current;
    if (!storedId || !allProjects.length) return;
    pendingStoredId.current = null;
    if (visibleIds.has(storedId)) {
      setProjectId(storedId);
      setTab('execution');
      setView('detail');
    }
  }, [allProjects.length, visibleIds]);

  useEffect(() => {
    if (view !== 'portfolio' && view !== 'create' && projectId && allProjects.length && !project) {
      setView('portfolio');
      setProjectId(null);
    }
  }, [view, projectId, allProjects.length, project]);

  async function trackRpc<T>(operation: PromiseLike<T>): Promise<T> {
    try { return await operation; }
    catch (error) { setWriteStatus('error'); throw error; }
  }

  const activityEntry = (action: string, details?: string): ProjectActivityEntry => ({
    id: 'ACT-' + crypto.randomUUID(),
    at: new Date().toISOString(),
    by: currentUser?.name || user?.email || '',
    action,
    details,
  });

  const createProject = async (draft: Project) => {
    if (!canApprove || !user?.company_id) { setWriteStatus('error'); return false; }
    const linkedContract = draft.contractId
      ? contracts.find(contract => contract.id === draft.contractId) : undefined;
    const contractError = validateProjectContract({
      contract: linkedContract, projects: allProjects, exceptProjectId: draft.id,
    });
    if (draft.contractId && (!linkedContract || contractError)) {
      setWriteStatus('error');
      setMessage(contractError || 'العقد المرتبط غير موجود؛ حدّث البيانات ثم أعد المحاولة.');
      return false;
    }
    // Delivery date comes from the contract when the form left it empty.
    if (linkedContract && !draft.endDate) draft = { ...draft, endDate: contractDeliveryDate(linkedContract) };
    setWriteStatus('saving'); setMessage('');
    // Server reservation first; the form's local number is only a
    // preview/fallback when the RPC is absent.
    const reservedNumber = await cloudService.reserveDocumentNumber(
      'project', Number(riyadhDate().slice(0, 4)), draft.id).catch(() => null);
    if (reservedNumber) draft = { ...draft, number: reservedNumber };
    const projectDraft: Project = {
      ...draft,
      activityLog: draft.activityLog?.length ? draft.activityLog : [activityEntry('إنشاء المشروع', draft.number)],
      laborAllocations: draft.laborAllocations || [],
    };
    const plan = distributePhaseDates(createProjectPlan(projectDraft.id, projectDraft.type), projectDraft.startDate, projectDraft.endDate);
    const { data, error } = await trackRpc(supabase.rpc('create_project_execution', {
      p_project: projectDraft, p_phases: plan,
    }));
    if (error || data !== true) {
      console.error('Project creation failed', error);
      setWriteStatus('error');
      return false;
    }
    projectContext.setProjects(previous => previous.some(item => unwrap(item).id === projectDraft.id) ? previous : [projectDraft, ...previous]);
    projectContext.setPhases(previous => {
      const existingIds = new Set(previous.map(item => unwrap(item).id));
      return [...previous, ...plan.filter(item => !existingIds.has(item.id))];
    });
    setProjectId(projectDraft.id);
    setTab('execution');
    setView('detail');
    setWriteStatus('saved');
    return true;
  };

  const updatePhase = async (id: string, patch: Partial<ProjectPhase>) => {
    const phase = allPhases.find(item => item.id === id && item.projectId === projectId);
    if (!canEditExecution || !phase || !project || project.status === 'completed') {
      if (project?.status === 'completed') setMessage('المشروع مقفل؛ لا تُعدّل مراحله أو بياناته بعد الإقفال.');
      setWriteStatus('error'); return false;
    }
    setWriteStatus('saving');
    const { data, error } = await trackRpc(supabase.rpc('update_project_execution', {
      p_collection: 'jilco_phases',
      p_id: id,
      p_patch: { ...patch, __expected: { checklist: phase.checklist || [], approvals: phase.approvals || [] } },
    }));
    if (error || data?.id !== id) { setWriteStatus('error'); return false; }
    projectContext.setPhases(previous => previous.map(item => unwrap(item).id === id ? data : item));
    setWriteStatus('saved');
    return true;
  };

  const updateProject = async (patch: Partial<Project>, action?: string) => {
    if (!canApprove || !project) { setWriteStatus('error'); return false; }
    if (project.status === 'completed') {
      setWriteStatus('error');
      setMessage('المشروع مقفل؛ لا تُعدّل قيمته أو بنود تسليمه أو محضره بعد الإقفال.');
      return false;
    }
    if (patch.contractId && patch.contractId !== project.contractId) {
      const linkedContract = contracts.find(contract => contract.id === patch.contractId);
      const contractError = validateProjectContract({
        contract: linkedContract, projects: allProjects, exceptProjectId: project.id,
      });
      if (!linkedContract || contractError) {
        setWriteStatus('error');
        setMessage(contractError || 'العقد المرتبط غير موجود؛ حدّث البيانات ثم أعد المحاولة.');
        return false;
      }
    }
    setWriteStatus('saving');
    const finalPatch: Partial<Project> = action && !patch.activityLog
      ? { ...patch, activityLog: [...(project.activityLog || []), activityEntry(action)] }
      : patch;
    const { data, error } = await trackRpc(supabase.rpc('update_project_execution', {
      p_collection: 'jilco_projects',
      p_id: project.id,
      p_patch: {
        ...finalPatch,
        __expected: {
          checklist: project.checklist || [],
          approvals: project.approvals || [],
          attachments: project.attachments || [],
          files: project.files || [],
        },
      },
    }));
    if (error || data?.id !== project.id) { setWriteStatus('error'); return false; }
    projectContext.setProjects(previous => previous.map(item => unwrap(item).id === project.id ? data : item));
    setWriteStatus('saved');
    return true;
  };

  const saveEditedProject = async (draft: Project) => {
    if (!project) return false;
    const saved = await updateProject({
      number: draft.number,
      name: draft.name,
      clientName: draft.clientName,
      customerId: draft.customerId,
      customerPhone: draft.customerPhone,
      siteName: draft.siteName,
      elevatorCount: draft.elevatorCount,
      managerId: draft.managerId,
      managerName: draft.managerName,
      contractId: draft.contractId,
      contractNumber: draft.contractNumber,
      contractValueBeforeTax: draft.contractValueBeforeTax,
      contractTaxAmount: draft.contractTaxAmount,
      contractTotalValue: draft.contractTotalValue,
      type: draft.type,
      startDate: draft.startDate,
      endDate: draft.endDate,
      totalExpectedCost: draft.totalExpectedCost,
      costBudget: draft.costBudget,
      targetMargin: draft.targetMargin,
      teamMemberIds: draft.teamMemberIds,
    }, 'تعديل بيانات المشروع');
    if (saved) setView('detail');
    return saved;
  };

  const saveLaborAllocations = async (allocations: ProjectLaborAllocation[]) => {
    const previousCount = project?.laborAllocations?.length || 0;
    return updateProject(
      { laborAllocations: allocations },
      allocations.length > previousCount ? 'إضافة توزيع عمالة من الرواتب' : 'حذف توزيع عمالة',
    );
  };

  const deleteProject = async () => {
    if (!canApprove || !project) return;
    if (!(await confirmAction({ title: `حذف المشروع «${project.name}»`, message: 'لا يتم الحذف إلا إذا لم يبدأ المشروع وغير مرتبط بمستندات.', confirmLabel: 'حذف المشروع', danger: true }))) return;
    setWriteStatus('saving'); setMessage('');
    const { data, error } = await trackRpc(supabase.rpc('delete_project_execution', {
      p_id: project.id, p_expected: project,
    }));
    if (error || data !== true) {
      setWriteStatus('error');
      setMessage(error?.message || 'تعذر حذف المشروع؛ قد يكون بدأ أو مرتبطًا بمستندات.');
      return;
    }
    projectContext.setPhases(previous => previous.filter(phase => unwrap(phase).projectId !== project.id));
    projectContext.setProjects(previous => previous.filter(item => unwrap(item).id !== project.id));
    void projectContext.refreshProjects().catch(console.error);
    setProjectId(null);
    setView('portfolio');
    setWriteStatus('saved');
  };

  const rawRole = (user as any)?.role || '';
  if (rawRole && !['admin', 'manager', 'sales', 'accountant', 'technician'].includes(rawRole)) {
    return <p className="p-6 font-bold" role="alert">دور حسابك «{rawRole}» غير معروف في النظام، فلا يمكن تحديد صلاحياتك. تواصل مع مدير النظام لتصحيح الدور ثم سجّل الدخول من جديد.</p>;
  }
  if (!canView) return <p className="p-6" role="status">لا تتوفر لك صلاحية عرض المشاريع.</p>;

  if ((view === 'create' || view === 'edit') && canApprove) {
    return (
      <ProjectForm
        initial={view === 'edit' ? project : undefined}
        contracts={contractOptions}
        customers={customerOptions}
        people={managers}
        teamPeople={people}
        today={today}
        nextNumber={project?.number || nextProjectNumber(allProjects, Number(today.slice(0, 4)))}
        onSave={view === 'edit' ? saveEditedProject : createProject}
        onBack={() => setView(view === 'edit' && project ? 'detail' : 'portfolio')}
      />
    );
  }

  if (view === 'portfolio' || !project || !selectedFinance) {
    return (
      <ProjectPortfolio
        projects={visibleProjects}
        phases={visiblePhases}
        today={today}
        syncStatus={projectContext.syncStatus}
        writeStatus={writeStatus}
        canEdit={canApprove}
        canViewFinance={canViewFinance}
        financeByProject={financeByProject}
        contractWarnings={contractWarnings}
        onOpen={id => { setProjectId(id); setTab('execution'); setMessage(''); setView('detail'); }}
        onCreate={() => setView('create')}
      />
    );
  }

  if (view === 'client_report' || (view === 'statement' && canViewFinance)) {
    return (
      <ProjectReports
        project={project}
        phases={projectPhases}
        finance={selectedFinance}
        config={config}
        report={view}
        today={today}
        onBack={() => setView('detail')}
      />
    );
  }

  const execution = deriveProjectExecution(projectPhases, today);
  const status = effectiveProjectStatus(project, projectPhases);
  const isClosed = project.status === 'completed';
  const canEditProject = canApprove && !isClosed;
  const number = projectDisplayNumber(project);
  const tabs: Array<[Tab, string]> = [
    ['execution', 'التنفيذ'],
    ...(canViewFinance ? [['finance', 'المالية'] as [Tab, string]] : []),
    ['materials', 'المواد'],
    ['team', 'الفريق والمقاولون'],
    ['documents', 'الوثائق'],
    ['activity', 'سجل النشاط'],
  ];
  const linkedSubcontracts = subcontracts.filter(item =>
    ((item as any).projectId || (item as any).projectLegacyId) === project.id && !(item as any).archived);
  const materialIssues = inventoryTransactions.filter(item =>
    item.type === 'out' && item.referenceSource === 'project' && item.referenceId === project.id);
  const teamNames = (project.teamMemberIds || []).map(id =>
    people.find(person => person.id === id)?.name || users.find(person => person.id === id)?.name || id);
  const phaseAssignees = [...new Map(projectPhases
    .filter(phase => phase.assignedTo || phase.assignedToName)
    .map(phase => [phase.assignedTo || phase.assignedToName, phase.assignedToName || phase.assignedTo])).entries()];
  const timeline = [
    ...(project.activityLog || []).map(entry => ({
      id: entry.id, at: entry.at, title: entry.action,
      detail: [entry.by, entry.details].filter(Boolean).join(' · '),
    })),
    ...projectPhases.filter(phase => phase.actualEndDate).map(phase => ({
      id: `phase-${phase.id}`, at: phase.actualEndDate as string,
      title: `اكتملت مرحلة ${phase.name.replace(/^\s*\d+[.)]\s*/, '')}`,
      detail: phase.assignedToName || '',
    })),
    ...(project.approvals || []).filter(approval => approval.decidedAt).map(approval => ({
      id: `approval-${approval.id}`, at: approval.decidedAt as string,
      title: `${approval.title}: ${approval.status === 'approved' ? 'معتمد' : approval.status === 'rejected' ? 'مرفوض' : approval.status}`,
      detail: approval.decidedBy || '',
    })),
    ...(project.attachments || []).map(attachment => ({
      id: `doc-${attachment.id}`, at: attachment.date || '',
      title: `وثيقة: ${attachment.name}`, detail: '',
    })),
    ...(project.laborAllocations || []).filter(allocation => allocation.createdAt).map(allocation => ({
      id: `labor-${allocation.id}`, at: allocation.createdAt as string,
      title: `توزيع عمالة ${allocation.employeeName}`,
      detail: `${allocation.month} · ${fmtMoney(allocation.amount)} ر.س`,
    })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));

  const uploadDocument = async (file?: File) => {
    if (!file || !canApprove || !user?.company_id || uploading) return;
    setUploading(true); setMessage('');
    try {
      const saved = await uploadProjectDocument(
        user.company_id, project, file, today,
        patch => updateProject(patch, `رفع وثيقة ${file.name}`),
      );
      setMessage(saved ? 'رُفعت الوثيقة إلى ملف المشروع.' : 'تعذر رفع الوثيقة. الصيغ المدعومة PDF أو صورة حتى 10MB.');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <ProjectShell
      title={project.name}
      subtitle={`${number} · ${project.clientName}${project.siteName ? ` · ${project.siteName}` : ''}`}
      actions={<>
        <StatusBadge status={status} />
        <button type="button" onClick={() => setView('portfolio')} className={voucherBtnClass}>
          <ArrowRight size={15} /> المشاريع
        </button>
        {canEditProject && (
          <button type="button" onClick={() => setView('edit')} className={voucherBtnClass}>
            <Pencil size={15} /> تعديل
          </button>
        )}
        {isClosed && <span className="text-xs font-black text-emerald-800">مقفل — للاطلاع فقط</span>}
        {canViewFinance && (
          <button type="button" onClick={() => setView('statement')} className={voucherBtnNavyClass}>
            <FileText size={15} /> كشف التكاليف
          </button>
        )}
        <button type="button" onClick={() => setView('client_report')} className={voucherBtnClass}>
          <FileText size={15} /> تقرير العميل
        </button>
        {canApprove && status === 'not_started' && execution.progress === 0 && (
          <button type="button" onClick={() => void deleteProject()} className={voucherBtnClass}>
            <Trash2 size={15} /> حذف
          </button>
        )}
      </>}
      bottomNav={[
        ['التنفيذ', () => setTab('execution'), tab === 'execution'],
        ...(canViewFinance ? [['المالية', () => setTab('finance'), tab === 'finance'] as [string, () => void, boolean]] : []),
        ['المواد', () => setTab('materials'), tab === 'materials'],
        ['الفريق', () => setTab('team'), tab === 'team'],
      ]}>
      <StatCards items={[
        { label: 'نسبة الإنجاز', value: `${execution.progress}%`, hint: `${projectPhases.filter(phase => phase.status === 'completed').length} من ${projectPhases.length} مرحلة` },
        { label: 'التسليم المستهدف', value: fmtDate(project.endDate), hint: contractWarnings.get(project.id) || `العقد ${resolveProjectContract(project, contracts).contract?.number || project.contractNumber || ''}`, tone: contractWarnings.get(project.id) || execution.latePhaseCount ? 'red' : 'navy' },
        ...(canViewFinance ? [
          { label: 'قيمة العقد قبل الضريبة', value: fmtMoney(selectedFinance.revenue.beforeTax), hint: contractWarnings.get(project.id) ? `⚠ ${contractWarnings.get(project.id)} — القيمة غير محسوبة` : `شامل ${fmtMoney(selectedFinance.revenue.total)} ر.س`, tone: contractWarnings.get(project.id) ? 'red' as const : 'navy' as const },
          { label: 'المحصّل / الهامش المتوقع', value: fmtMoney(selectedFinance.collected),
            hint: selectedFinance.forecastMargin == null ? 'لا هامش قبل قيمة عقد مكتملة' : `هامش متوقع ${selectedFinance.forecastMargin}%`,
            tone: 'teal' as const },
        ] : [
          { label: 'مدير المشروع', value: project.managerName || 'غير مسند', hint: `${teamNames.length} عضو فريق` },
          { label: 'المصاعد', value: String(project.elevatorCount || '—'), hint: project.siteName || '' },
        ]),
      ]} />
      <div className="rounded-md border border-slate-300 bg-white p-3">
        <ProgressBar value={execution.progress} late={execution.latePhaseCount > 0} />
        <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs font-bold text-slate-600">
          <div className="flex gap-1"><dt>العميل</dt><dd className="text-brand-navy">{project.clientName}</dd></div>
          {project.siteName && <div className="flex gap-1"><dt>الموقع</dt><dd>{project.siteName}</dd></div>}
          {project.managerName && <div className="flex gap-1"><dt>المدير</dt><dd>{project.managerName}</dd></div>}
          <div className="flex gap-1"><dt>البداية</dt><dd>{fmtDate(project.startDate)}</dd></div>
          <div className="flex gap-1"><dt>التسليم</dt><dd>{fmtDate(project.endDate)}</dd></div>
          {writeStatus === 'error' && <dd role="status" className="text-rose-700">تعذر آخر حفظ أو مزامنة.</dd>}
        </dl>
      </div>
      {message && <p role="status" className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">{message}</p>}

      <nav aria-label="تبويبات ملف المشروع" className="flex gap-1.5 overflow-x-auto rounded-md border border-slate-300 bg-white p-2">
        {tabs.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)}
            className={tab === value ? voucherBtnNavyClass : voucherBtnClass}>{label}</button>
        ))}
      </nav>

      {tab === 'execution' && (
        <ProjectExecutionPanel
          key={project.id}
          project={project}
          phases={projectPhases}
          today={today}
          canEdit={canEditExecution && !isClosed}
          canApprove={canEditProject}
          assignees={people}
          onUpdatePhase={updatePhase}
          onUpdateProject={patch => updateProject(patch)}
          onUploadDocument={canEditProject && user?.company_id
            ? file => uploadProjectDocument(user.company_id as string, project, file, today,
              patch => updateProject(patch, `رفع وثيقة ${file.name}`))
            : undefined}
          onOpenDocument={openProjectDocument}
        />
      )}

      {tab === 'finance' && canViewFinance && (
        <ProjectFinancePanel
          project={project}
          finance={selectedFinance}
          employees={employeeRecords}
          payrolls={payrollRecords}
          canEdit={canEditProject}
          onSaveAllocations={saveLaborAllocations}
        />
      )}

      {tab === 'materials' && (
        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>مواد المشروع</h2>
          {canEditProject && canViewInventory
            ? <div className="mb-3"><ProjectMaterials project={project} /></div>
            : <p className="mb-3 text-xs font-bold text-slate-500">صرف المواد للمدير مع صلاحية المخزون؛ السجل أدناه للاطلاع.</p>}
          <div className="overflow-x-auto rounded border border-slate-200">
            <table className="w-full min-w-[640px] border-collapse text-[13px] print:min-w-0 print:table-fixed print:[&_th]:whitespace-normal print:[&_td]:whitespace-normal print:[&_td]:break-words">
              <thead><tr>
                <th className={voucherThClass}>التاريخ</th><th className={voucherThClass}>الصنف</th>
                <th className={voucherThClass}>الكمية</th>
                {canViewFinance && <th className={voucherThClass}>التكلفة</th>}
                <th className={voucherThClass}>ملاحظة</th>
              </tr></thead>
              <tbody>
                {materialIssues.map(item => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className={voucherTdClass}>{fmtDate(item.date)}</td>
                    <td className={`${voucherTdClass} font-bold`}>{item.productName || 'صنف'}</td>
                    <td className={`${voucherTdClass} tabular-nums`}>{item.quantity}</td>
                    {canViewFinance && (
                      <td className={`${voucherTdClass} tabular-nums`} dir="ltr">
                        {item.unitCost == null ? 'غير مسجلة' : fmtMoney(Number(item.quantity) * Number(item.unitCost))}
                      </td>
                    )}
                    <td className={`${voucherTdClass} whitespace-normal`}>{item.notes || '—'}</td>
                  </tr>
                ))}
                {!materialIssues.length && (
                  <tr><td colSpan={canViewFinance ? 5 : 4} className="p-8 text-center font-bold text-slate-400">لا صرف مواد مرتبط بالمشروع بعد.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'team' && (
        <div className="grid gap-3 lg:grid-cols-2">
          <section className={voucherSectionClass}>
            <h2 className={voucherSectionTitleClass}>فريق المشروع</h2>
            <dl className="grid gap-2 text-[13px]">
              <div className="flex justify-between gap-3 border-b border-slate-100 pb-2">
                <dt className="font-bold text-slate-500">مدير المشروع</dt><dd className="font-black text-brand-navy">{project.managerName || 'غير مسند'}</dd>
              </div>
              <div>
                <dt className="mb-1 font-bold text-slate-500">أعضاء الفريق</dt>
                <dd className="flex flex-wrap gap-1.5">
                  {teamNames.length ? teamNames.map(name => (
                    <span key={name} className="rounded bg-teal-50 px-2 py-1 text-xs font-black text-teal-900">{name}</span>
                  )) : <span className="text-slate-400">لا أعضاء محددين؛ عدّل المشروع لإضافة الفريق.</span>}
                </dd>
              </div>
              <div>
                <dt className="mb-1 font-bold text-slate-500">مسؤولو المراحل</dt>
                <dd className="grid gap-1">
                  {phaseAssignees.length ? phaseAssignees.map(([id, name]) => (
                    <span key={String(id)} className="text-xs font-bold">{name}</span>
                  )) : <span className="text-slate-400">لا مسؤولي مراحل بعد.</span>}
                </dd>
              </div>
            </dl>
            {canEditProject && <button type="button" onClick={() => setView('edit')} className={`${voucherBtnPrimaryClass} mt-3`}>تعديل الفريق</button>}
          </section>
          <section className={voucherSectionClass}>
            <h2 className={voucherSectionTitleClass}>مقاولو الباطن المرتبطون</h2>
            <div className="grid gap-2">
              {linkedSubcontracts.map(item => {
                const subcontractor = subcontractors.find(record => record.id === item.subcontractorId);
                return (
                  <article key={item.id} className="rounded border border-slate-200 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-black text-brand-navy">{item.subcontractorName || subcontractor?.name || 'مقاول باطن'}</h3>
                      <span dir="ltr" className="text-[11px] font-bold text-slate-500">{item.number}</span>
                    </div>
                    <p className="mt-1 text-xs font-bold text-slate-600">{item.scopeOfWork || 'نطاق غير محدد'}</p>
                    <p className="mt-1 text-xs font-bold text-slate-500">
                      الحالة {item.status} · الإنجاز {item.progressPercentage || 0}%
                      {canViewFinance && <> · قيمة العقد <span dir="ltr" className="tabular-nums">{fmtMoney(item.totalAmount)}</span> ر.س</>}
                    </p>
                  </article>
                );
              })}
              {!linkedSubcontracts.length && <p className="p-6 text-center font-bold text-slate-400">لا عقود باطن مرتبطة بالمشروع بعد.</p>}
            </div>
          </section>
        </div>
      )}

      {tab === 'documents' && (
        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>وثائق المشروع ومحضر التسليم</h2>
          {canEditProject && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <input ref={fileInput} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden"
                onChange={event => void uploadDocument(event.target.files?.[0])} />
              <button type="button" disabled={uploading} onClick={() => fileInput.current?.click()} className={voucherBtnPrimaryClass}>
                <Upload size={15} /> {uploading ? 'جارٍ الرفع…' : 'رفع وثيقة'}
              </button>
              <span className="text-xs font-bold text-slate-500">PDF أو صورة حتى 10MB، ومنها محضر التسليم الموقّع.</span>
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {(project.attachments || []).map(attachment => (
              <button key={attachment.id} type="button" onClick={() => void openProjectDocument(attachment)}
                className="min-h-11 rounded border border-slate-200 bg-white px-3 py-2 text-right hover:bg-slate-50">
                <span className="block truncate text-[13px] font-black text-brand-navy">{attachment.name}</span>
                <span className="mt-0.5 block text-[11px] font-bold text-slate-500">
                  {fmtDate(attachment.date)}{project.handoverDocumentId === attachment.id ? ' · محضر التسليم' : ''}
                </span>
              </button>
            ))}
            {(project.files || []).map(file => (
              <a key={file.id} href={file.url} target="_blank" rel="noreferrer"
                className="min-h-11 rounded border border-slate-200 bg-white px-3 py-2 hover:bg-slate-50">
                <span className="block truncate text-[13px] font-black text-brand-navy">{file.name}</span>
                <span className="mt-0.5 block text-[11px] font-bold text-slate-500">{fmtDate(file.date)}</span>
              </a>
            ))}
            {!(project.attachments || []).length && !(project.files || []).length && (
              <p className="p-6 text-center font-bold text-slate-400 sm:col-span-2">لا وثائق مرفقة بعد.</p>
            )}
          </div>
        </section>
      )}

      {tab === 'activity' && (
        <section className={voucherSectionClass}>
          <h2 className={voucherSectionTitleClass}>سجل نشاط المشروع</h2>
          <ol className="grid gap-0">
            {timeline.map(entry => (
              <li key={entry.id} className="grid grid-cols-[110px_1fr] gap-3 border-b border-slate-100 py-2.5 last:border-b-0 sm:grid-cols-[170px_1fr]">
                <time className="text-[11px] font-bold text-slate-500">
                  {entry.at ? new Date(entry.at).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' }) : 'غير محدد'}
                </time>
                <div>
                  <p className="text-[13px] font-black text-brand-navy">{entry.title}</p>
                  {entry.detail && <p className="mt-0.5 text-xs font-bold text-slate-500">{entry.detail}</p>}
                </div>
              </li>
            ))}
            {!timeline.length && <li className="p-8 text-center font-bold text-slate-400">لا نشاط مسجل بعد.</li>}
          </ol>
        </section>
      )}
    </ProjectShell>
  );
}
