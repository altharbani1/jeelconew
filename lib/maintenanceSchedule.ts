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
