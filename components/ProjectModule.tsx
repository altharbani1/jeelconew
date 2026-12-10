import React, { useEffect, useState } from 'react';
import { ArrowRight, FileText } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useProject } from '../contexts/ProjectContext';
import { useSupabaseAuth } from '../contexts/SupabaseAuthContext';
import { createProjectPlan } from '../lib/projectExecution';
import { supabase } from '../services/supabaseClient';
import type { Project, ProjectPhase } from '../types';
import { ProjectCreateForm } from './projects/ProjectCreateForm';
import { ProjectExecutionPanel } from './projects/ProjectExecutionPanel';
import { ProjectPortfolio } from './projects/ProjectPortfolio';
import { ProjectReports } from './projects/ProjectReports';
import { openProjectDocument, uploadProjectDocument } from '../services/projectDocuments';
import { ProjectDetailsEditor } from './projects/ProjectDetailsEditor';
import { ProjectMaterials } from './projects/ProjectMaterials';

const riyadhDate = () => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date());

export function ProjectModule() {
    const { projects, phases, contracts, syncStatus, setProjects, setPhases, refreshProjects } = useProject();
    const { currentUser, users, hasPermission } = useAuth();
    const { user } = useSupabaseAuth();
    const canView = hasPermission('view_projects');
    const canApprove = canView && (currentUser?.role === 'admin' || currentUser?.role === 'manager');
    const canEdit = canApprove || (canView && currentUser?.role === 'technician');
    const people = [...new Map([
        ...users.filter(person => person.status === 'active' && ['admin', 'manager', 'technician'].includes(person.role)),
        ...(currentUser ? [currentUser] : [])
    ].map(person => [person.id, { id: person.id, name: person.name }])).values()];
    const [view, setView] = useState<'portfolio' | 'create' | 'execution' | 'statement' | 'client_report'>('portfolio');
    const [today, setToday] = useState(riyadhDate);
    const [projectId, setProjectId] = useState<string | null>(null);
    const [writeStatus, setWriteStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

    async function trackRpc<T>(operation: PromiseLike<T>): Promise<T> {
        try { return await operation; }
        catch (error) { setWriteStatus('error'); throw error; }
    }

    useEffect(() => {
        const timer = window.setInterval(() => setToday(riyadhDate()), 60_000);
        const storedId = localStorage.getItem('jilco_nav_project_id');
        if (storedId) {
            localStorage.removeItem('jilco_nav_project_id');
            setProjectId(storedId);
            setView('execution');
        }
        return () => window.clearInterval(timer);
    }, []);

    const project = projects.find(item => item.id === projectId) as Project | undefined;
    const createProject = async (draft: Project) => {
        if (!canApprove || !user?.company_id) { setWriteStatus('error'); return false; }
        setWriteStatus('saving');
        const template = createProjectPlan(draft.id, draft.type);
        const plan = template.map((phase, index) => ({
            ...phase,
            startDate: index === 0 ? draft.startDate : '',
            endDate: index === template.length - 1 ? draft.endDate : ''
        }));
        const { data, error } = await trackRpc(supabase.rpc('create_project_execution', { p_project: draft, p_phases: plan }));
        if (error || data !== true) {
            console.error('Project creation failed', error);
            setWriteStatus('error');
            return false;
        }
        setProjects(previous => previous.some(item => item.id === draft.id) ? previous : [draft, ...previous]);
        setPhases(previous => {
            const existingIds = new Set(previous.map(item => item.id));
            return [...previous, ...plan.filter(item => !existingIds.has(item.id))];
        });
        setProjectId(draft.id);
        setView('execution');
        setWriteStatus('saved');
        return true;
    };

    const updatePhase = async (id: string, patch: Partial<ProjectPhase>) => {
        const phase = phases.find(item => item.id === id && item.projectId === projectId);
        if (!canEdit || !phase) { setWriteStatus('error'); return false; }
        setWriteStatus('saving');
        const { data, error } = await trackRpc(supabase.rpc('update_project_execution', {
            p_collection: 'jilco_phases', p_id: id, p_patch: { ...patch, __expected: { checklist: phase.checklist || [], approvals: phase.approvals || [] } }
        }));
        if (error || data?.id !== id) { setWriteStatus('error'); return false; }
        setPhases(previous => previous.map(item => item.id === id ? data : item));
        setWriteStatus('saved');
        return true;
    };

    const updateProject = async (patch: Partial<Project>) => {
        if (!canApprove || !project) { setWriteStatus('error'); return false; }
        setWriteStatus('saving');
        const { data, error } = await trackRpc(supabase.rpc('update_project_execution', {
            p_collection: 'jilco_projects', p_id: project.id, p_patch: { ...patch, __expected: { checklist: project.checklist || [], approvals: project.approvals || [], attachments: project.attachments || [], files: project.files || [] } }
        }));
        if (error || data?.id !== project.id) { setWriteStatus('error'); return false; }
        setProjects(previous => previous.map(item => item.id === project.id ? data : item));
        setWriteStatus('saved');
        return true;
    };

    const deleteProject = async (): Promise<string | null> => {
        if (!canApprove || !project) { setWriteStatus('error'); return 'لا تملك صلاحية الحذف.'; }
        setWriteStatus('saving');
        const { data, error } = await trackRpc(supabase.rpc('delete_project_execution', { p_id: project.id, p_expected: project }));
        if (error || data !== true) { setWriteStatus('error'); return error?.message || 'تعذر تأكيد حذف المشروع.'; }
        setPhases(previous => previous.filter(phase => phase.projectId !== project.id));
        setProjects(previous => previous.filter(item => item.id !== project.id));
        void refreshProjects().catch(console.error);
        setProjectId(null);
        setView('portfolio');
        setWriteStatus('saved');
        return null;
    };

    if (!canView) return <p className="p-6" role="status">لا تتوفر لك صلاحية عرض المشاريع.</p>;
    if (view === 'create' && canApprove) {
        const options = contracts.flatMap(record => {
            const contract = record.data || record;
            return record.id && contract.number ? [{ id: record.id, number: contract.number,
                clientName: contract.secondPartyName || '', siteName: contract.location,
                elevatorCount: contract.elevatorCount }] : [];
        });
        const managerIds = new Set(users.filter(person => person.status === 'active' && ['admin', 'manager'].includes(person.role)).map(person => person.id));
        if (currentUser) managerIds.add(currentUser.id);
        return <ProjectCreateForm contracts={options} people={people.filter(person => managerIds.has(person.id))} today={today} onSave={createProject} onBack={() => setView('portfolio')} />;
    }
    if (view === 'portfolio' || !project) {
        return <ProjectPortfolio projects={projects} phases={phases} today={today} syncStatus={syncStatus} writeStatus={writeStatus} canEdit={canApprove}
            onOpen={id => { setProjectId(id); setView('execution'); }} onCreate={() => setView('create')} />;
    }
    const canViewCosts = hasPermission('view_expenses');
    if (view === 'client_report' || (view === 'statement' && canViewCosts)) {
        return <ProjectReports projectId={project.id} report={view} onBack={() => setView('execution')} />;
    }
    const companyId = user?.company_id;
    return <section dir="rtl" className="min-h-0 flex-1 overflow-auto bg-slate-50">
        <div className="mx-auto max-w-[1480px] px-6 py-5">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <button onClick={() => setView('portfolio')} className="inline-flex items-center gap-2 rounded-md px-2 py-2 text-sm font-bold text-jilco-900 hover:bg-slate-200"><ArrowRight size={16} aria-hidden="true" /> محفظة المشاريع</button>
                <div className="flex flex-wrap items-center gap-2">
                    {canApprove && hasPermission('view_inventory') && <div key={project.id} className="contents"><ProjectMaterials project={project} /></div>}
                    {canViewCosts && <button onClick={() => setView('statement')} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-jilco-900">كشف التكاليف</button>}
                    <button onClick={() => setView('client_report')} className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-jilco-900"><FileText size={16} aria-hidden="true" /> تقرير العميل</button>
                </div>
            </div>
            <header className="mb-5">
                <h1 className="text-2xl font-black text-jilco-950">{project.name}</h1>
                <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">
                    <div className="flex gap-1"><dt className="font-bold">العميل</dt><dd>{project.clientName}</dd></div>
                    {project.siteName && <div className="flex gap-1"><dt className="font-bold">الموقع</dt><dd>{project.siteName}</dd></div>}
                    {project.managerName && <div className="flex gap-1"><dt className="font-bold">مدير المشروع</dt><dd>{project.managerName}</dd></div>}
                    {project.contractNumber && <div className="flex gap-1"><dt className="font-bold">العقد</dt><dd>{project.contractNumber}</dd></div>}
                    {project.elevatorCount && <div className="flex gap-1"><dt className="font-bold">المصاعد</dt><dd>{project.elevatorCount}</dd></div>}
                    {project.endDate && <div className="flex gap-1"><dt className="font-bold">التسليم المستهدف</dt><dd><time dateTime={project.endDate}>{project.endDate}</time></dd></div>}
                </dl>
            </header>
            {canApprove && project.status !== 'completed' && <div key={'edit-' + project.id}><ProjectDetailsEditor project={project} people={people.filter(person => users.some(user => user.id === person.id && ['admin','manager'].includes(user.role)))} onSave={updateProject} onDelete={deleteProject} /></div>}
            <ProjectExecutionPanel key={project.id} project={project} phases={phases.filter(phase => phase.projectId === project.id)} today={today}
                canEdit={canEdit} canApprove={canApprove} assignees={people} onUpdatePhase={updatePhase} onUpdateProject={updateProject}
                onUploadDocument={canApprove && companyId ? file => uploadProjectDocument(companyId, project, file, today, updateProject) : undefined}
                onOpenDocument={openProjectDocument} />
        </div>
    </section>;
}
