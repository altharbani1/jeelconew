import { MaintenanceContract, MaintenanceVisit } from '../types';

const parseDate = (value: string) => {
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new Error('تاريخ عقد الصيانة غير صالح');
    }
    return date;
};

export const maintenanceVisitDates = (contract: Pick<MaintenanceContract, 'startDate' | 'endDate' | 'visitsPerYear'>): string[] => {
    const start = parseDate(contract.startDate);
    const end = parseDate(contract.endDate);
    if (end <= start || !Number.isInteger(contract.visitsPerYear) || contract.visitsPerYear < 1 || contract.visitsPerYear > 366) {
        throw new Error('تحقق من تواريخ العقد وعدد الزيارات السنوية (١ إلى ٣٦٦)');
    }
    const dates: string[] = [];
    let cycleStart = start;
    while (cycleStart < end) {
        const nextYear = cycleStart.getUTCFullYear() + 1;
        const lastDay = new Date(Date.UTC(nextYear, start.getUTCMonth() + 1, 0)).getUTCDate();
        const anniversary = new Date(Date.UTC(nextYear, start.getUTCMonth(), Math.min(start.getUTCDate(), lastDay)));
        const cycleEnd = anniversary < end ? anniversary : end;
        // A partial year receives the proportional number of visits, rounded up.
        const count = Math.ceil(contract.visitsPerYear * (cycleEnd.getTime() - cycleStart.getTime()) / (anniversary.getTime() - cycleStart.getTime()));
        for (let index = 1; index <= count; index++) {
            dates.push(new Date(cycleStart.getTime() + (cycleEnd.getTime() - cycleStart.getTime()) * index / count).toISOString().slice(0, 10));
        }
        if (dates.length > 10000) throw new Error('مدة العقد تتجاوز الحد المسموح للجدولة');
        cycleStart = anniversary;
    }
    return dates;
};

export const canReplaceMaintenanceVisit = (visit: MaintenanceVisit, today: string) =>
    !visit.ticketId
    && (visit.status === 'pending' || visit.status === 'rescheduled')
    && (!visit.workOrderStatus || visit.workOrderStatus === 'not_started')
    && visit.scheduledDate >= today;

export function visitPeriod(visit: MaintenanceVisit, today: string) {
    if (visit.status !== 'pending' && visit.status !== 'rescheduled') return undefined;
    return visit.scheduledDate === today ? 'today' : visit.scheduledDate < today ? 'overdue' : 'upcoming';
}

export function technicianTotals(visits: MaintenanceVisit[], today: string, reports: {employee: string; approved?: string}[]) {
    const totals = new Map<string, {today: number; completed: number; running: number; overdue: number; upcoming: number; waiting: number}>();
    function row(id: string) {
        if (!totals.has(id)) totals.set(id, {today: 0, completed: 0, running: 0, overdue: 0, upcoming: 0, waiting: 0});
        return totals.get(id)!;
    }
    for (const visit of visits) {
        if (!visit.technicianId) continue;
        const counts = row(visit.technicianId);
        const period = visitPeriod(visit, today);
        if (period) counts[period]++;
        if (visit.status === 'completed') counts.completed++;
        if (visit.workOrderStatus === 'in_progress') counts.running++;
    }
    for (const report of reports) if (!report.approved) row(report.employee).waiting++;
    return totals;
}
