import { Activity, AlertTriangle, BarChart3, Building2, CalendarDays, FileText, Users, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';

export type MaintenanceSection = 'dashboard' | 'contracts' | 'tickets' | 'visits' | 'assets' | 'reports' | 'technicians';

const sections = [
    { id: 'dashboard', title: 'نظرة عامة', icon: Activity },
    { id: 'tickets', title: 'التذاكر', icon: AlertTriangle },
    { id: 'visits', title: 'أوامر العمل', icon: CalendarDays },
    { id: 'technicians', title: 'إدارة الفنيين', icon: Users },
    { id: 'contracts', title: 'العقود', icon: FileText },
    { id: 'assets', title: 'سجل المصاعد', icon: Building2 },
    { id: 'reports', title: 'التقارير', icon: BarChart3 },
] as const;

export function MaintenanceWorkspace({ current, onNavigate, canViewReports, canViewTechnicians, children }: {
    current: MaintenanceSection;
    onNavigate: (section: MaintenanceSection) => void;
    canViewReports: boolean;
    canViewTechnicians: boolean;
    children: ReactNode;
}) {
    return <div dir="rtl" className="min-h-0 min-w-0 flex-1 overflow-auto bg-slate-100 print:block print:overflow-visible print:bg-white">
        <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-4 sm:px-6 sm:py-6">
            <header className="rounded-2xl border border-slate-200 bg-white px-4 pt-4 shadow-sm sm:px-6 sm:pt-5 print:hidden">
                <div className="mb-4 flex items-center gap-3 sm:mb-5">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-jilco-900 text-white"><Wrench size={22} aria-hidden="true" /></span>
                    <h1 className="text-xl font-black text-jilco-900 sm:text-2xl">الصيانة والخدمة الميدانية</h1>
                </div>
                <nav aria-label="أقسام الصيانة والخدمة الميدانية" className="flex flex-wrap gap-x-1.5 gap-y-0.5 sm:gap-x-4">
                    {sections.filter(section => (section.id !== 'reports' || canViewReports) && (section.id !== 'technicians' || canViewTechnicians)).map(({ id, title, icon: Icon }) => (
                        <button key={id} type="button" aria-current={current === id ? 'page' : undefined} onClick={() => onNavigate(id)}
                            className={`inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-t-md border-b-2 px-2 text-sm font-bold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-jilco-500 sm:px-3 ${current === id ? 'border-jilco-600 bg-slate-50 text-jilco-900' : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-jilco-900'}`}>
                            <Icon size={16} className="shrink-0" aria-hidden="true" />{title}
                        </button>
                    ))}
                </nav>
            </header>
            {children}
        </div>
    </div>;
}
