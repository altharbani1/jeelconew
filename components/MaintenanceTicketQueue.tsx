import { CalendarPlus, Plus, Printer, Search, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MaintenanceTicket, TicketPriority, TicketStatus } from '../types';
import { useConfirm } from './AppFeedback.tsx';

export const ticketStatusLabels: Record<TicketStatus, string> = {
    open: 'مفتوحة', in_progress: 'قيد التنفيذ', on_hold: 'معلّقة', awaiting_parts: 'بانتظار القطع',
    awaiting_customer: 'بانتظار العميل', resolved: 'تم الحل', closed: 'مغلقة', cancelled: 'ملغاة',
};

export const isActiveTicket = (ticket: MaintenanceTicket) => !['closed', 'cancelled', 'resolved'].includes(ticket.status);

const priorities: Record<TicketPriority, { label: string; rank: number; style: string }> = {
    critical: { label: 'حرجة', rank: 0, style: 'bg-red-100 text-red-900' },
    high: { label: 'مرتفعة', rank: 1, style: 'bg-orange-100 text-orange-900' },
    medium: { label: 'متوسطة', rank: 2, style: 'bg-sky-100 text-sky-900' },
    low: { label: 'منخفضة', rank: 3, style: 'bg-slate-100 text-slate-800' },
};

type Queue = 'active' | 'unassigned' | 'response_overdue' | 'overdue' | 'resolved' | 'all';

interface Props {
    initialQueue?: Queue;
    tickets: MaintenanceTicket[];
    customer: (id: string) => string;
    technician: (id?: string) => string;
    dueDate: (ticket: MaintenanceTicket) => string;
    overdue: (ticket: MaintenanceTicket) => boolean;
    responseOverdue: (ticket: MaintenanceTicket) => boolean;
    onCreate?: () => void;
    onEdit?: (ticket: MaintenanceTicket) => void;
    onDispatch?: (ticket: MaintenanceTicket) => void;
    canDispatch: (ticket: MaintenanceTicket) => boolean;
    onDelete?: (ticket: MaintenanceTicket) => Promise<void>;
    onPrint: (ticket: MaintenanceTicket) => void;
    onSharePdf: (ticket: MaintenanceTicket) => void;
    onShare: (ticket: MaintenanceTicket) => void;
}

export function MaintenanceTicketQueue({ initialQueue = 'active', tickets, customer, technician, dueDate, overdue, responseOverdue, onCreate, onEdit, onDispatch, canDispatch, onDelete, onPrint, onShare, onSharePdf }: Props) {
    const confirmAction = useConfirm();
    const [queue, setQueue] = useState<Queue>(initialQueue);
    const [query, setQuery] = useState('');
    const [priority, setPriority] = useState('all');
    const [status, setStatus] = useState('all');
    const [limit, setLimit] = useState(40);
    useEffect(() => setLimit(40), [query, queue, priority, status]);
    const [feedback, setFeedback] = useState('');
    const [deleting, setDeleting] = useState<string>();
    const [viewing, setViewing] = useState<MaintenanceTicket>();
    const queues: { key: Queue; label: string; matches: (ticket: MaintenanceTicket) => boolean }[] = [
        { key: 'active', label: 'نشطة', matches: isActiveTicket },
        { key: 'unassigned', label: 'بلا فني', matches: ticket => isActiveTicket(ticket) && !ticket.technicianId },
        { key: 'response_overdue', label: 'تجاوزت موعد الاستجابة', matches: responseOverdue },
        { key: 'overdue', label: 'تجاوزت موعد الحل', matches: overdue },
        { key: 'resolved', label: 'بانتظار الإغلاق', matches: ticket => ticket.status === 'resolved' },
        { key: 'all', label: 'جميع التذاكر', matches: () => true },
    ];
    const normalizedQuery = query.trim().toLocaleLowerCase('ar');
    const rows = tickets.filter(ticket =>
        queues.find(item => item.key === queue)?.matches(ticket) &&
        (priority === 'all' || ticket.priority === priority) && (status === 'all' || ticket.status === status) &&
        [ticket.number, customer(ticket.customerId), ticket.elevatorLocation, ticket.elevatorNumber, ticket.description, technician(ticket.technicianId)]
            .some(field => field?.toLocaleLowerCase('ar').includes(normalizedQuery))
    ).sort((a, b) => (priorities[a.priority]?.rank ?? 2) - (priorities[b.priority]?.rank ?? 2) ||
        Number(overdue(b)) - Number(overdue(a)) || dueDate(a).localeCompare(dueDate(b)) || b.reportedDate.localeCompare(a.reportedDate));

    async function remove(ticket: MaintenanceTicket) {
        if (!onDelete || deleting || !(await confirmAction({ title: `حذف التذكرة ${ticket.number}`, message: 'ستُحذف التذكرة نهائيًا.', confirmLabel: 'حذف التذكرة', danger: true }))) return;
        setDeleting(ticket.id);
        setFeedback('');
        try { await onDelete(ticket); }
        catch (error) { setFeedback(error instanceof Error ? error.message : 'تعذر حذف التذكرة.'); }
        finally { setDeleting(undefined); }
    }

    const filterClass = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm';
    const actionClass = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-bold hover:bg-slate-50';
    return (
        <section aria-label="قائمة متابعة التذاكر" className="space-y-4">
            <header className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-black text-slate-900">متابعة التذاكر</h2>
                {onCreate && <button type="button" onClick={onCreate} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-jilco-900 px-4 text-sm font-bold text-white"><Plus size={18} /> بلاغ جديد</button>}
            </header>
            <div className="flex flex-wrap gap-2" role="group" aria-label="قوائم متابعة التذاكر">
                {queues.map(item => <button key={item.key} type="button" aria-pressed={queue === item.key} onClick={() => { setQueue(item.key); setStatus('all'); }} className={`min-h-11 rounded-lg border px-3 text-sm font-bold ${queue === item.key ? 'border-jilco-900 bg-jilco-900 text-white' : 'border-slate-300 bg-white text-slate-800'}`}>
                    {item.label} <span className="ms-1 tabular-nums">{tickets.filter(item.matches).length}</span>
                </button>)}
            </div>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_1fr_1fr]">
                <label className="relative"><span className="sr-only">بحث التذاكر</span><Search aria-hidden="true" size={17} className="absolute start-3 top-3.5 text-slate-500" /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="رقم التذكرة، العميل، الموقع أو الفني" className={`${filterClass} ps-9`} /></label>
                <select aria-label="تصفية الأولوية" value={priority} onChange={event => setPriority(event.target.value)} className={filterClass}><option value="all">كل الأولويات</option>{Object.entries(priorities).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}</select>
                <select aria-label="تصفية الحالة" value={status} onChange={event => setStatus(event.target.value)} className={filterClass}><option value="all">كل الحالات</option>{Object.entries(ticketStatusLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select>
            </div>
            {feedback && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">{feedback}</p>}
            <p role="status" className="text-sm text-slate-600">{rows.length} تذكرة</p>
            {rows.length === 0 && <p className="rounded-xl border border-dashed bg-white p-8 text-center text-slate-700">{tickets.length === 0 ? 'لا توجد بلاغات مسجلة.' : 'لا توجد تذاكر تطابق التصفية.'}</p>}
            <ul className="grid gap-3 lg:grid-cols-2">
                {rows.slice(0,limit).map(ticket => {
                    const urgency = priorities[ticket.priority] ?? priorities.medium;
                    return <li key={ticket.id} className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2"><span dir="ltr" className="break-all font-mono text-sm font-bold text-jilco-900">{ticket.number}</span><div className="flex flex-wrap gap-2"><span className={`rounded px-2 py-1 text-xs font-bold ${urgency.style}`}>{urgency.label}</span><span className="rounded bg-slate-100 px-2 py-1 text-xs font-bold text-slate-800">{ticketStatusLabels[ticket.status] || ticket.status}</span></div></div>
                        <div><h3 className="break-words font-bold text-slate-900">{customer(ticket.customerId)}</h3><p className="break-words text-sm text-slate-600">{ticket.elevatorLocation}</p></div>
                        <p className="line-clamp-3 break-words text-sm text-slate-700">{ticket.description}</p>
                        <dl className="grid grid-cols-2 gap-2 text-sm"><div><dt className="text-xs text-slate-600">الفني</dt><dd className="break-words font-bold">{technician(ticket.technicianId)}</dd></div><div><dt className="text-xs text-slate-600">موعد الحل</dt><dd className={overdue(ticket) ? 'font-bold text-red-800' : 'font-bold'}>{dueDate(ticket) || 'غير محدد'}{overdue(ticket) && ' · متجاوز'}</dd></div></dl>
                        {responseOverdue(ticket) && <p className="rounded-md bg-red-50 px-3 py-2 text-sm font-bold text-red-800">تجاوزت التذكرة موعد الاستجابة ولم يُسجل رد عليها</p>}
                        <div className="mt-auto flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                            <button type="button" onClick={() => onEdit ? onEdit(ticket) : setViewing(ticket)} className={actionClass}>{onEdit ? 'فتح التذكرة' : 'عرض التفاصيل'}</button>
                            {onDispatch && isActiveTicket(ticket) && canDispatch(ticket) && <button type="button" onClick={() => onDispatch(ticket)} className={actionClass}><CalendarPlus size={16} /> جدولة زيارة</button>}
                            <button type="button" onClick={() => onPrint(ticket)} className={actionClass} aria-label="طباعة التذكرة"><Printer size={16} /></button>
                            <button type="button" onClick={() => onShare(ticket)} className={actionClass} aria-label="مشاركة التذكرة"><Share2 size={16} /></button>
                            <button type="button" onClick={() => onSharePdf(ticket)} className={actionClass}>مشاركة PDF عبر واتساب</button>
                            {onDelete && <button type="button" disabled={!!deleting} onClick={() => void remove(ticket)} className={`${actionClass} text-red-800`}>{deleting === ticket.id ? 'جارٍ الحذف…' : 'حذف'}</button>}
                        </div>
                    </li>;
                })}
            </ul>
            {rows.length > limit && <button type="button" className={actionClass} onClick={() => setLimit(n => n+40)}>عرض المزيد من التذاكر</button>}
            {viewing && <div role="presentation" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3" onMouseDown={event => { if (event.target === event.currentTarget) setViewing(undefined); }}>
                <section role="dialog" aria-modal="true" aria-labelledby="ticket-readonly-title" dir="rtl" className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl">
                    <header className="mb-4 flex items-center justify-between gap-3"><h2 id="ticket-readonly-title" className="text-lg font-black">تفاصيل التذكرة {viewing.number}</h2><button type="button" className={actionClass} onClick={() => setViewing(undefined)}>إغلاق</button></header>
                    <dl className="grid gap-3 sm:grid-cols-2">
                        <div><dt className="text-xs text-slate-500">العميل</dt><dd className="font-bold">{customer(viewing.customerId)}</dd></div>
                        <div><dt className="text-xs text-slate-500">الموقع / الأصل</dt><dd className="font-bold">{viewing.elevatorLocation}{viewing.elevatorNumber ? ` · ${viewing.elevatorNumber}` : ''}</dd></div>
                        <div><dt className="text-xs text-slate-500">الحالة والأولوية</dt><dd className="font-bold">{ticketStatusLabels[viewing.status] || viewing.status} · {priorities[viewing.priority]?.label || 'غير محددة'}</dd></div>
                        <div><dt className="text-xs text-slate-500">الفني المسؤول</dt><dd className="font-bold">{technician(viewing.technicianId)}</dd></div>
                        <div><dt className="text-xs text-slate-500">موعد الحل</dt><dd className="font-bold">{dueDate(viewing) || 'غير محدد'}</dd></div>
                        <div><dt className="text-xs text-slate-500">تاريخ البلاغ</dt><dd className="font-bold">{viewing.reportedDate}</dd></div>
                        <div className="sm:col-span-2"><dt className="text-xs text-slate-500">وصف البلاغ</dt><dd className="whitespace-pre-wrap font-bold">{viewing.description}</dd></div>
                        {viewing.resolution && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">الحل المنفذ</dt><dd className="whitespace-pre-wrap font-bold">{viewing.resolution}</dd></div>}
                    </dl>
                </section>
            </div>}
        </section>
    );
}
