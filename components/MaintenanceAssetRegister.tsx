import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Building2, ClipboardList, Download, Link2, Plus, QrCode, Search } from 'lucide-react';
import qrcode from 'qrcode-generator';
import type { MaintenanceAsset, MaintenanceContract, MaintenanceTicket, MaintenanceVisit } from '../types';
import { ticketStatusLabels } from './MaintenanceTicketQueue';

interface Props {
    assets: MaintenanceAsset[];
    customers: { id: string; fullName: string }[];
    contracts: MaintenanceContract[];
    tickets: MaintenanceTicket[];
    visits: MaintenanceVisit[];
    canManage: boolean;
    onSave: (asset: MaintenanceAsset) => Promise<void>;
    onOpenTicket?: (ticket: MaintenanceTicket) => void;
    onOpenVisit?: (visit: MaintenanceVisit) => void;
    selectedAssetId?: string;
}

const blankDraft = { name: '', location: '', serialNumber: '', customerId: '', contractId: '', status: 'active' as MaintenanceAsset['status'] };
const fieldClass = 'mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2.5 text-sm text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-jilco-700';
const secondary = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-jilco-900 px-4 py-2 text-sm font-bold text-white hover:bg-jilco-800 disabled:opacity-50';
const visitStatus: Record<MaintenanceVisit['status'], string> = { pending: 'مجدولة', completed: 'مكتملة', missed: 'لم تُنفذ', rescheduled: 'معاد جدولتها', cancelled: 'ملغاة' };

export function MaintenanceAssetRegister({ assets, customers, contracts, tickets, visits, canManage, onSave, onOpenTicket, onOpenVisit, selectedAssetId }: Props) {
    const [selectedId, setSelectedId] = useState(selectedAssetId || '');
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<'all' | MaintenanceAsset['status']>('all');
    const [editor, setEditor] = useState<{ id: string; createdAt: string; _revision?: string } | null>(null);
    const [draft, setDraft] = useState(blankDraft);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [showLink, setShowLink] = useState(false);
    const [showQr, setShowQr] = useState(false);
    const saveLock = useRef(false);

    useEffect(() => { if (selectedAssetId) setSelectedId(selectedAssetId); }, [selectedAssetId]);

    const customerNames = useMemo(() => new Map(customers.map(customer => [customer.id, customer.fullName])), [customers]);
    const contractById = useMemo(() => new Map(contracts.map(contract => [contract.id, contract])), [contracts]);
    const needle = query.trim().toLocaleLowerCase('ar');
    const visibleAssets = assets.filter(asset => (filter === 'all' || asset.status === filter)
        && (!needle || [asset.name, asset.location, asset.serialNumber, customerNames.get(asset.customerId), asset.id]
            .some(value => value?.toLocaleLowerCase('ar').includes(needle))));
    const selected = assets.find(asset => asset.id === selectedId);
    const selectedContract = selected?.contractId ? contractById.get(selected.contractId) : undefined;
    const assetTickets = selected ? tickets.filter(ticket => ticket.assetId === selected.id || (!ticket.assetId && ticket.elevatorId === selected.id)) : [];
    const assetTicketIds = new Set(assetTickets.map(ticket => ticket.id));
    const assetVisits = selected ? visits.filter(visit => visit.assetId === selected.id
        || (!visit.assetId && visit.ticketId && assetTicketIds.has(visit.ticketId))) : [];
    const history = [
        ...assetTickets.map(ticket => ({
            id: 'ticket-' + ticket.id, date: ticket.reportedDate || '', title: ticket.number, summary: ticket.description,
            status: ticketStatusLabels[ticket.status] || ticket.status,
            open: onOpenTicket ? () => onOpenTicket(ticket) : undefined,
        })),
        ...assetVisits.map(visit => ({
            id: 'visit-' + visit.id, date: visit.scheduledDate || '', title: 'زيارة ميدانية', summary: visit.location || visit.notes || '',
            status: visitStatus[visit.status] || visit.status,
            open: onOpenVisit ? () => onOpenVisit(visit) : undefined,
        })),
    ].sort((a, b) => b.date.localeCompare(a.date));
    const link = selected ? new URL(window.location.pathname + '?maintenanceAsset=' + encodeURIComponent(selected.id), window.location.origin).href : '';
    const qrImage = useMemo(() => {
        if (!showQr || !link) return '';
        const code = qrcode(0, 'M');
        code.addData(link);
        code.make();
        return code.createDataURL(6, 24);
    }, [link, showQr]);
    const availableContracts = contracts.filter(contract => contract.customerId === draft.customerId
        && (contract.status === 'active' || contract.id === draft.contractId));

    function beginEdit(asset?: MaintenanceAsset) {
        setEditor(asset || { id: 'ELV-' + crypto.randomUUID(), createdAt: new Date().toISOString() });
        setDraft(asset ? {
            name: asset.name, location: asset.location, serialNumber: asset.serialNumber || '',
            customerId: asset.customerId, contractId: asset.contractId || '', status: asset.status,
        } : blankDraft);
        setError('');
        setNotice('');
    }

    async function save(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!canManage || !editor || saveLock.current) return;
        const { name, location, serialNumber, customerId, contractId, status } = draft;
        if (!name.trim() || !location.trim() || !customerId) {
            setError('أدخل اسم المصعد والعميل والموقع.');
            return;
        }
        if (contractId && contractById.get(contractId)?.customerId !== customerId) {
            setError('اختر عقدًا تابعًا للعميل أو اترك المصعد بدون عقد.');
            return;
        }
        saveLock.current = true;
        setSaving(true);
        setError('');
        try {
            await onSave({
                id: editor.id, _revision: editor._revision, createdAt: editor.createdAt, updatedAt: new Date().toISOString(),
                name: name.trim(), location: location.trim(), serialNumber: serialNumber.trim() || undefined,
                customerId, contractId: contractId || undefined, status,
            });
            setSelectedId(editor.id);
            setEditor(null);
            setNotice('تم حفظ سجل المصعد.');
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'تعذر حفظ سجل المصعد.');
        } finally {
            saveLock.current = false;
            setSaving(false);
        }
    }

    async function copyLink() {
        try {
            await navigator.clipboard.writeText(link);
            setNotice('نُسخ رابط المصعد.');
        } catch {
            setShowLink(true);
        }
    }

    return (
        <section className="space-y-4" aria-labelledby="maintenance-assets-title">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 id="maintenance-assets-title" className="text-xl font-black text-jilco-900">سجل المصاعد</h2>
                    <p className="mt-1 text-sm text-slate-600">بيانات المصعد وعقد الصيانة وسجل البلاغات والزيارات المرتبطة.</p>
                </div>
                {canManage && !editor && <button type="button" className={primary} onClick={() => beginEdit()}><Plus size={17} /> إضافة مصعد</button>}
            </div>
            {notice && <p role="status" className="text-sm font-bold text-emerald-800">{notice}</p>}
            {editor && canManage ? (
                <form onSubmit={save} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
                    <h3 className="mb-4 text-base font-black text-jilco-900">{assets.some(asset => asset.id === editor.id) ? 'تعديل المصعد' : 'مصعد جديد'}</h3>
                    <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-2">
                        <label className="text-sm font-bold">اسم المصعد<input required maxLength={120} className={fieldClass} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
                        <label className="text-sm font-bold">الموقع<input required maxLength={180} className={fieldClass} value={draft.location} onChange={event => setDraft({ ...draft, location: event.target.value })} /></label>
                        <label className="text-sm font-bold">العميل<select required className={fieldClass} value={draft.customerId} onChange={event => setDraft({ ...draft, customerId: event.target.value, contractId: '' })}>
                            <option value="">اختر العميل</option>
                            {draft.customerId && !customerNames.has(draft.customerId) && <option value={draft.customerId}>العميل المحفوظ</option>}
                            {customers.map(customer => <option key={customer.id} value={customer.id}>{customer.fullName}</option>)}
                        </select></label>
                        <label className="text-sm font-bold">عقد الصيانة<select className={fieldClass} value={draft.contractId} onChange={event => setDraft({ ...draft, contractId: event.target.value })}>
                            <option value="">بدون عقد</option>
                            {draft.contractId && !availableContracts.some(contract => contract.id === draft.contractId) && <option value={draft.contractId}>العقد المحفوظ غير متاح</option>}
                            {availableContracts.map(contract => <option key={contract.id} value={contract.id}>{contract.number}</option>)}
                        </select></label>
                        <label className="text-sm font-bold">الرقم التسلسلي<input maxLength={90} className={fieldClass} value={draft.serialNumber} onChange={event => setDraft({ ...draft, serialNumber: event.target.value })} /></label>
                        <label className="text-sm font-bold">الحالة<select className={fieldClass} value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value === 'inactive' ? 'inactive' : 'active' })}>
                            <option value="active">نشط</option><option value="inactive">غير نشط</option>
                        </select></label>
                    </fieldset>
                    {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p>}
                    <div className="mt-4 flex flex-wrap gap-2">
                        <button className={primary} disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'حفظ المصعد'}</button>
                        <button className={secondary} type="button" disabled={saving} onClick={() => setEditor(null)}>إلغاء</button>
                    </div>
                </form>
            ) : selected ? (
                <article className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
                    <div className="flex flex-wrap justify-between gap-2">
                        <button type="button" className={secondary} onClick={() => { setSelectedId(''); setShowLink(false); setShowQr(false); setNotice(''); }}>
                            <ArrowRight size={15} className="inline" /> رجوع للسجل
                        </button>
                        <div className="flex flex-wrap gap-2">
                            {canManage && <button type="button" className={secondary} onClick={() => beginEdit(selected)}>تعديل المصعد</button>}
                            <button type="button" className={secondary} onClick={() => void copyLink()}><Link2 size={15} className="inline" /> نسخ الرابط</button>
                            <button type="button" className={secondary} aria-expanded={showQr} onClick={() => setShowQr(!showQr)}><QrCode size={15} className="inline" /> رمز QR</button>
                        </div>
                    </div>
                    {showLink && <label className="block text-sm font-bold">رابط المصعد<input readOnly dir="ltr" value={link} className={fieldClass} onFocus={event => event.target.select()} /></label>}
                    {qrImage && <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 p-4">
                        <img src={qrImage} alt="رمز QR لرابط سجل المصعد" className="h-36 w-36" />
                        <div>
                            <p className="mb-2 text-sm text-slate-700">يفتح الرمز سجل المصعد بعد تسجيل الدخول بحساب يملك صلاحية العرض.</p>
                            <a href={qrImage} download={selected.id + '-qr.gif'} className={secondary}><Download size={15} className="inline" /> تنزيل الرمز</a>
                        </div>
                    </div>}
                    <div>
                        <h3 className="break-words text-xl font-black text-jilco-900">{selected.name}</h3>
                        <p className="mt-1 break-words text-sm text-slate-700">{selected.location}</p>
                    </div>
                    <dl className="grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div><dt className="text-xs text-slate-600">العميل</dt><dd className="break-words font-bold">{customerNames.get(selected.customerId) || 'غير ظاهر'}</dd></div>
                        <div><dt className="text-xs text-slate-600">عقد الصيانة</dt><dd className="break-words font-bold">{selectedContract?.number || 'غير مرتبط'}</dd></div>
                        <div><dt className="text-xs text-slate-600">الرقم التسلسلي</dt><dd className="break-all font-bold">{selected.serialNumber || 'غير مسجل'}</dd></div>
                        <div><dt className="text-xs text-slate-600">الحالة</dt><dd className="font-bold">{selected.status === 'active' ? 'نشط' : 'غير نشط'}</dd></div>
                        <div className="sm:col-span-2"><dt className="text-xs text-slate-600">معرف المصعد</dt><dd className="break-all font-mono text-xs" dir="ltr">{selected.id}</dd></div>
                        {selectedContract && <div className="sm:col-span-2"><dt className="text-xs text-slate-600">مدة العقد</dt><dd className="font-bold">{selectedContract.startDate} إلى {selectedContract.endDate}</dd></div>}
                    </dl>
                    <div>
                        <h4 className="flex items-center gap-2 font-black text-jilco-900"><ClipboardList size={18} /> سجل البلاغات والزيارات</h4>
                        {history.length ? <ul className="mt-2 divide-y divide-slate-100">
                            {history.map(item => <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                                <div className="min-w-0 flex-1">
                                    <p className="break-words text-sm font-bold">{item.title} · {item.status}</p>
                                    {item.summary && <p className="mt-1 break-words text-sm text-slate-600">{item.summary}</p>}
                                    {item.date && <time dateTime={item.date} className="text-xs text-slate-500">{item.date}</time>}
                                </div>
                                {item.open && <button type="button" className={secondary} onClick={item.open}>فتح السجل</button>}
                            </li>)}
                        </ul> : <p className="mt-2 text-sm text-slate-600">لا توجد بلاغات أو زيارات مرتبطة بهذا المصعد.</p>}
                    </div>
                </article>
            ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                    {selectedId && <p role="status" className="mb-3 text-sm text-slate-700">المصعد المطلوب غير ظاهر في سجل المصاعد الحالي.</p>}
                    <div className="mb-4 flex flex-wrap items-end gap-2">
                        <label className="min-w-40 flex-1 text-sm font-bold"><Search size={15} className="inline" /> بحث في المصاعد<input type="search" className={fieldClass} placeholder="اسم المصعد أو العميل أو الرقم التسلسلي" value={query} onChange={event => setQuery(event.target.value)} /></label>
                        <label className="text-sm font-bold">الحالة<select className={fieldClass} value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
                            <option value="all">جميع المصاعد</option><option value="active">نشط</option><option value="inactive">غير نشط</option>
                        </select></label>
                    </div>
                    {visibleAssets.length ? <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {visibleAssets.map(asset => <li key={asset.id}>
                            <button type="button" onClick={() => { setSelectedId(asset.id); setNotice(''); }} className="flex h-full w-full min-w-0 items-start gap-3 rounded-xl border border-slate-200 p-4 text-start hover:border-jilco-600 hover:bg-slate-50">
                                <Building2 size={20} className="shrink-0 text-jilco-800" />
                                <span className="min-w-0 flex-1">
                                    <span className="block break-words font-bold text-jilco-900">{asset.name}</span>
                                    <span className="mt-1 block break-words text-sm text-slate-600">{customerNames.get(asset.customerId) || 'عميل غير ظاهر'} · {asset.location}</span>
                                    <span className="mt-1 block text-xs font-bold text-slate-600">{asset.status === 'active' ? 'نشط' : 'غير نشط'}</span>
                                </span>
                            </button>
                        </li>)}
                    </ul> : <p className="py-8 text-center text-sm text-slate-600">{assets.length ? 'لا توجد نتائج مطابقة.' : 'لم يُضف أي مصعد إلى السجل بعد.'}</p>}
                </div>
            )}
        </section>
    );
}
