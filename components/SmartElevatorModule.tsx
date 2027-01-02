import React, { useMemo, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { QrCode, Plus, Search, Trash2, Printer, Smartphone, Calendar, AlertTriangle, CheckCircle2, X, ArrowLeft } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { SmartElevator } from '../types';
import { useElevator } from '../contexts/ElevatorContext.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useConfirm } from './AppFeedback.tsx';
import { VoucherStats, VoucherBadge, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

const STATUS_LABELS: Record<SmartElevator['status'], string> = {
    active: 'نشط', under_maintenance: 'تحت الصيانة', stopped: 'متوقف', out_of_service: 'خارج الخدمة',
};

/** QR is generated locally; the encoded value is the saved elevator id only.
    No external QR service and no invented tracking URL. */
const qrDataUrl = (value: string) => {
    try {
        const code = qrcode(0, 'M');
        code.addData(value);
        code.make();
        return code.createDataURL(8, 32);
    } catch { return ''; }
};

export const SmartElevatorModule: React.FC = () => {
    const confirmAction = useConfirm();
    const { elevators, saveElevatorRecord, deleteElevatorRecord } = useElevator();
    const { currentUser } = useAuth();
    // Server write policy: admin/manager/sales. Others read-only here.
    const canWriteElevators = ['admin', 'manager', 'sales'].includes(currentUser?.role || '');
    const [viewMode, setViewMode] = useState<'list' | 'qr_view' | 'simulation'>('list');
    const [currentElevator, setCurrentElevator] = useState<SmartElevator | null>(null);
    const [showAddModal, setShowAddModal] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState<'all' | SmartElevator['status']>('all');
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState('');
    const blank = (): Partial<SmartElevator> => ({ status: 'active', installationDate: new Date().toISOString().split('T')[0] });
    const [newElevator, setNewElevator] = useState<Partial<SmartElevator>>(blank);

    const filtered = useMemo(() => elevators.filter(elev =>
        (statusFilter === 'all' || elev.status === statusFilter) &&
        [elev.id, elev.projectName, elev.location, elev.type, elev.machineNumber]
            .some(v => (v || '').toLocaleLowerCase().includes(searchTerm.trim().toLocaleLowerCase()))
    ), [elevators, searchTerm, statusFilter]);

    const stats = useMemo(() => ({
        total: elevators.length,
        active: elevators.filter(e => e.status === 'active').length,
        maintenance: elevators.filter(e => e.status === 'under_maintenance').length,
        stopped: elevators.filter(e => e.status === 'stopped' || e.status === 'out_of_service').length,
    }), [elevators]);

    const handleAddElevator = async () => {
        if (saving) return;
        if (!newElevator.projectName?.trim()) { setFormError('اسم المشروع / العميل مطلوب.'); return; }
        const id = `EV-${Date.now()}`;
        const elevatorData: SmartElevator = {
            ...newElevator as SmartElevator,
            id,
            projectName: newElevator.projectName.trim(),
            location: newElevator.location?.trim() || '',
            type: newElevator.type?.trim() || '',
            machineNumber: newElevator.machineNumber?.trim() || '',
            warrantyEndDate: newElevator.warrantyEndDate || '',
            lastMaintenance: '',
            // Encoded QR value is the elevator id itself until a real
            // tracking link is configured; nothing is invented here.
            qrCodeId: id,
            nextMaintenance: '',
        };
        setSaving(true); setFormError('');
        try {
            const saved = await saveElevatorRecord('jilco_smart_elevators', elevatorData.id, elevatorData);
            if (!saved) { setFormError('تعذر حفظ المصعد في السحابة. بقيت البيانات كما هي؛ تحقق من الاتصال والصلاحية ثم أعد المحاولة.'); return; }
            setShowAddModal(false);
            setNewElevator(blank());
        } catch { setFormError('تعذر حفظ المصعد. بقيت البيانات كما هي؛ أعد المحاولة.'); }
        finally { setSaving(false); }
    };

    const handleDelete = async (id: string) => {
        if (!canWriteElevators) return;
        if (await confirmAction({ title: 'حذف المصعد', message: 'سيُحذف هذا المصعد نهائيًا.', confirmLabel: 'حذف المصعد', danger: true })) {
            const deleted = await deleteElevatorRecord('jilco_smart_elevators', id);
            if (!deleted) alert('تعذر حذف المصعد في السحابة؛ لم يُحذف. تحقق من الاتصال والصلاحية ثم أعد المحاولة.');
        }
    };

    const statusBadge = (elev: SmartElevator) => (
        <VoucherBadge tone={elev.status === 'active' ? 'ok' : elev.status === 'under_maintenance' ? 'draft' : 'out'}>
            {STATUS_LABELS[elev.status] || elev.status}
        </VoucherBadge>
    );
    const rowActions = (elev: SmartElevator) => (
        <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => { setCurrentElevator(elev); setViewMode('qr_view'); }} className={voucherBtnNavyClass}><QrCode size={15} /> عرض QR</button>
            <button type="button" onClick={() => { setCurrentElevator(elev); setViewMode('simulation'); }} className={voucherBtnClass}><Smartphone size={15} /> محاكاة</button>
            {canWriteElevators && <button type="button" title="حذف المصعد" aria-label={`حذف ${elev.projectName}`} onClick={() => handleDelete(elev.id)} className="inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-2.5 py-1.5 text-red-700 transition hover:bg-red-50 sm:min-h-8"><Trash2 size={15} /></button>}
        </div>
    );

    if (viewMode === 'simulation' && currentElevator) {
        return (
            <div dir="rtl" style={voucherFontStyle} className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-brand-surface p-3 text-[13px] text-brand-ink sm:items-center">
                <div className="w-full max-w-sm">
                    <button type="button" onClick={() => setViewMode('list')} className={`${voucherBtnClass} mb-3`}><ArrowLeft size={15} /> رجوع للمصاعد</button>
                    <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                        <div className="border-b-[3px] border-brand-teal bg-brand-navy px-4 py-3 text-center text-white">
                            <h3 className="text-[15px] font-black">جيلكو للمصاعد</h3>
                            <p className="text-[11px] font-bold text-brand-navy-soft">المصعد الذكي — محاكاة عرض العميل</p>
                        </div>
                        <div className="space-y-3 p-3">
                            <div className="rounded-md border border-slate-300 p-3 text-center">
                                <div className={`mb-2 inline-block rounded-full p-2 ${currentElevator.status === 'active' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                                    {currentElevator.status === 'active' ? <CheckCircle2 size={26} /> : <AlertTriangle size={26} />}
                                </div>
                                <h2 className="break-words text-base font-black text-brand-navy">{currentElevator.projectName}</h2>
                                <p className="text-xs font-bold text-slate-500">{currentElevator.location || '—'}</p>
                                <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                                    <span dir="ltr" className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-black text-slate-700">{currentElevator.id}</span>
                                    {statusBadge(currentElevator)}
                                </div>
                            </div>
                            <dl className="overflow-hidden rounded-md border border-slate-300">
                                {[['آخر صيانة', currentElevator.lastMaintenance || 'غير مسجل'],
                                  ['الصيانة القادمة', currentElevator.nextMaintenance || 'غير مجدولة'],
                                  ['الضمان ينتهي', currentElevator.warrantyEndDate || '—'],
                                  ['نوع المصعد', currentElevator.type || '—']].map(([label, value]) => (
                                    <div key={label} className="grid grid-cols-[110px_1fr] border-b border-slate-200 last:border-b-0">
                                        <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                                        <dd className="m-0 break-words px-3 py-2 font-bold">{value}</dd>
                                    </div>
                                ))}
                            </dl>
                            <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
                                هذه محاكاة للعرض فقط؛ طلب الصيانة الفعلي يتم من نظام الصيانة، ولا يُرسل أي طلب من هذه الشاشة.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    if (viewMode === 'qr_view' && currentElevator) {
        const encoded = currentElevator.qrCodeId || currentElevator.id;
        const image = qrDataUrl(encoded);
        return (
            <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface p-3 text-[13px] text-brand-ink print:overflow-visible print:bg-white print:p-0">
                <div className="no-print mx-auto mb-3 flex max-w-[520px] flex-wrap items-center justify-between gap-2">
                    <button type="button" onClick={() => setViewMode('list')} className={voucherBtnClass}><ArrowLeft size={15} /> رجوع للمصاعد</button>
                    <button type="button" disabled={!image} onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة الملصق</button>
                </div>
                <div id="printable-area" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-preview-natural relative mx-auto w-full max-w-[520px] rounded-md border border-slate-400 bg-white p-4 text-center text-brand-ink print:max-w-none print:border-0 print:p-0">
                  <div className="jf-keep mx-auto w-full max-w-[150mm]">
                    <header className="rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
                        <b className="text-[17px] font-black">جيلكو للمصاعد</b>
                        <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — ملصق المصعد الذكي</div>
                    </header>
                    <p className="mt-4 font-extrabold text-slate-600">امسح الرمز لقراءة معرّف المصعد</p>
                    {image
                        ? <img src={image} alt={`رمز QR للمصعد ${currentElevator.id}`} className="mx-auto my-4 h-56 w-56 max-w-full object-contain" />
                        : <p role="alert" className="my-4 rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">تعذر توليد رمز QR لهذا المعرّف.</p>}
                    <dl className="overflow-hidden rounded border border-slate-300 text-start">
                        {[['المشروع / العميل', currentElevator.projectName], ['الموقع', currentElevator.location || '—'],
                          ['معرّف المصعد', currentElevator.id], ['القيمة المرمّزة', encoded]].map(([label, value]) => (
                            <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[150px_1fr]">
                                <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                                <dd dir="auto" className="m-0 break-all px-3 py-2 font-bold">{value}</dd>
                            </div>
                        ))}
                    </dl>
                    <div className="mt-4">{statusBadge(currentElevator)}</div>
                  </div>
                </div>
            </div>
        );
    }

    return (
        <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink">
            <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><QrCode size={17} className="text-brand-teal" /> المصعد الذكي (QR)</h1>
                <div className="relative order-first w-full sm:order-none sm:max-w-[420px] sm:flex-1">
                    <Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input type="search" aria-label="بحث في المصاعد الذكية" placeholder="بحث بالمشروع أو الموقع أو المعرّف…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={`${voucherInputClass} pe-8`} />
                </div>
                {canWriteElevators && <button type="button" onClick={() => { setNewElevator(blank()); setFormError(''); setShowAddModal(true); }} className={`${voucherBtnPrimaryClass} ms-auto`}><Plus size={15} /> إضافة مصعد</button>}
            </header>
            <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
                <VoucherStats items={[
                    { label: 'إجمالي المصاعد الذكية', value: String(stats.total), tone: 'navy' },
                    { label: 'نشطة', value: String(stats.active), tone: 'teal' },
                    { label: 'تحت الصيانة', value: String(stats.maintenance) },
                    { label: 'متوقفة / خارج الخدمة', value: String(stats.stopped), tone: 'red' },
                ]} />
                <section className="rounded-md border border-slate-300 bg-white p-3">
                    <div className="grid gap-2 sm:grid-cols-3">
                        <div><label className={voucherLabelClass}>الحالة</label>
                            <select title="تصفية بالحالة" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)} className={voucherInputClass}>
                                <option value="all">كل الحالات</option>
                                {(Object.keys(STATUS_LABELS) as SmartElevator['status'][]).map(k => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
                            </select></div>
                        <div className="flex items-end"><button type="button" onClick={() => { setSearchTerm(''); setStatusFilter('all'); }} className={voucherBtnClass}>إعادة ضبط التصفية</button></div>
                        <p aria-live="polite" className="flex items-end pb-1 text-xs font-extrabold text-slate-500">{filtered.length} من {elevators.length} مصعد</p>
                    </div>
                </section>
                <section className="overflow-hidden rounded-md border border-slate-300 bg-white">
                    <div className="hidden overflow-x-auto md:block">
                        <table className="w-full min-w-[860px] border-collapse">
                            <thead><tr>
                                <th className={voucherThClass}>المعرّف</th><th className={voucherThClass}>المشروع / العميل</th><th className={voucherThClass}>الموقع</th>
                                <th className={voucherThClass}>النوع</th><th className={voucherThClass}>آخر صيانة</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراء</th>
                            </tr></thead>
                            <tbody>
                                {filtered.map(elev => (
                                    <tr key={elev.id} className="hover:bg-slate-50">
                                        <td dir="ltr" className={`${voucherTdClass} text-right font-black text-brand-navy`}>{elev.id}</td>
                                        <td className={`${voucherTdClass} whitespace-normal font-bold`}>{elev.projectName}</td>
                                        <td className={`${voucherTdClass} whitespace-normal`}>{elev.location || '—'}</td>
                                        <td className={`${voucherTdClass} whitespace-normal`}>{elev.type || '—'}</td>
                                        <td className={`${voucherTdClass} tabular-nums`}>{elev.lastMaintenance || 'غير مسجل'}</td>
                                        <td className={voucherTdClass}>{statusBadge(elev)}</td>
                                        <td className={`${voucherTdClass} whitespace-normal`}>{rowActions(elev)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <div className="divide-y divide-slate-200 md:hidden">
                        {filtered.map(elev => (
                            <article key={elev.id} className="space-y-2 p-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <b className="min-w-0 break-words text-brand-navy">{elev.projectName}</b>{statusBadge(elev)}
                                </div>
                                <p className="text-xs font-bold text-slate-500"><span dir="ltr">{elev.id}</span>{elev.location ? ` · ${elev.location}` : ''} · آخر صيانة: {elev.lastMaintenance || 'غير مسجل'}</p>
                                {rowActions(elev)}
                            </article>
                        ))}
                    </div>
                    {filtered.length === 0 && (
                        <div className="px-3 py-10 text-center">
                            <QrCode size={30} className="mx-auto mb-2 text-slate-300" />
                            <p className="font-black text-slate-600">{elevators.length ? 'لا توجد مصاعد مطابقة للبحث أو التصفية.' : 'لا توجد مصاعد ذكية مسجلة بعد.'}</p>
                        </div>
                    )}
                </section>
            </div>
            <nav aria-label="تنقل المصعد الذكي" className="fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                <span aria-current="page" className="flex-1 bg-brand-teal/40 px-1 py-3 text-center text-xs font-extrabold text-white">المصاعد</span>
                {canWriteElevators && <button type="button" onClick={() => { setNewElevator(blank()); setFormError(''); setShowAddModal(true); }} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale">إضافة مصعد</button>}
            </nav>
            {showAddModal && (
                <div role="dialog" aria-modal="true" aria-label="إضافة مصعد ذكي جديد" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4">
                    <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-lg flex-col rounded-md border border-slate-300 bg-white">
                        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2">
                            <h3 className="text-[15px] font-black text-brand-navy">إضافة مصعد ذكي جديد</h3>
                            <div className="flex gap-1.5">
                                <button type="button" disabled={saving} onClick={handleAddElevator} className={voucherBtnPrimaryClass}>{saving ? 'جارٍ الحفظ…' : 'حفظ المصعد'}</button>
                                <button type="button" title="إغلاق" aria-label="إغلاق" disabled={saving} onClick={() => setShowAddModal(false)} className={voucherBtnClass}><X size={16} /></button>
                            </div>
                        </div>
                        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                            {formError && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">{formError}</p>}
                            <div><label className={voucherLabelClass}>اسم المشروع / العميل <span className="text-red-600">*</span></label>
                                <input type="text" className={voucherInputClass} value={newElevator.projectName || ''} onChange={e => setNewElevator({ ...newElevator, projectName: e.target.value })} placeholder="اسم المشروع — المصعد أ" /></div>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div><label className={voucherLabelClass}>الموقع</label>
                                    <input type="text" className={voucherInputClass} value={newElevator.location || ''} onChange={e => setNewElevator({ ...newElevator, location: e.target.value })} /></div>
                                <div><label className={voucherLabelClass}>نوع المصعد</label>
                                    <input type="text" className={voucherInputClass} value={newElevator.type || ''} onChange={e => setNewElevator({ ...newElevator, type: e.target.value })} placeholder="ركاب - 630 كجم" /></div>
                                <div><label className={voucherLabelClass}>رقم الماكينة</label>
                                    <input type="text" className={voucherInputClass} value={newElevator.machineNumber || ''} onChange={e => setNewElevator({ ...newElevator, machineNumber: e.target.value })} /></div>
                                <div><label className={voucherLabelClass}>الحالة</label>
                                    <select title="حالة المصعد" className={voucherInputClass} value={newElevator.status || 'active'} onChange={e => setNewElevator({ ...newElevator, status: e.target.value as SmartElevator['status'] })}>
                                        {(Object.keys(STATUS_LABELS) as SmartElevator['status'][]).map(k => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
                                    </select></div>
                                <div><label className={voucherLabelClass}>تاريخ التركيب</label>
                                    <input type="date" className={voucherInputClass} value={newElevator.installationDate || ''} onChange={e => setNewElevator({ ...newElevator, installationDate: e.target.value })} /></div>
                                <div><label className={voucherLabelClass}>انتهاء الضمان</label>
                                    <input type="date" className={voucherInputClass} value={newElevator.warrantyEndDate || ''} onChange={e => setNewElevator({ ...newElevator, warrantyEndDate: e.target.value })} /></div>
                            </div>
                            <p className="flex items-start gap-1.5 text-xs font-bold text-slate-500"><Calendar size={14} className="mt-0.5 shrink-0" /> يُولّد رمز QR محليًا من معرّف المصعد بعد الحفظ، دون أي رابط خارجي.</p>
                        </div>
                        <div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-300 bg-slate-50 px-3 py-2">
                            <button type="button" disabled={saving} onClick={() => setShowAddModal(false)} className={voucherBtnClass}>إلغاء</button>
                            <button type="button" disabled={saving} onClick={handleAddElevator} className={voucherBtnPrimaryClass}>{saving ? 'جارٍ الحفظ…' : 'حفظ المصعد'}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
