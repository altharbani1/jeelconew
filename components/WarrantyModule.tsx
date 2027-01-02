
import React, { useState, useEffect, useRef } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { ShieldCheck, Plus, Search, Edit, Trash2, Printer, ArrowLeft, Save, User, Calendar, Award } from 'lucide-react';
import { WarrantyData, CompanyConfig } from '../types';
import { useData } from '../contexts/DataContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { useLanguage } from '../contexts/LanguageContext';
import { cloudService } from '../services/cloudService';
import { useProject } from '../contexts/ProjectContext.tsx';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { findWarrantyContractConflict, warrantyDuplicateGroups } from '../lib/consistency.mjs';
import { useConfirm } from './AppFeedback.tsx';
import { VoucherStats, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

const INITIAL_CONFIG: CompanyConfig = {
  taxNumber: '',
    logo: null,
    stamp: null,
    headerTitle: 'جيلكو للمصاعد',
    headerSubtitle: 'JEELCO Elevators',
    footerText: '',
    contactPhone: '',
    contactEmail: '',
    bankAccounts: []
};

const warrantyEnd = (start: string, years: number) => {
    const date = new Date(start + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime())) return '';
    date.setUTCFullYear(date.getUTCFullYear() + years);
    return date.toISOString().slice(0, 10);
};
const localDay = () => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const WarrantyModule: React.FC = () => {
    const confirmAction = useConfirm();
    const { language } = useLanguage();
    const ui = (ar: string, en: string) => language === 'en' ? en : ar;
    const { customers } = useSales();
    const { warranties, contracts, saveProjectRecord, deleteProjectRecord } = useProject();

    const [viewMode, setViewMode] = useState<'list' | 'editor'>('list');
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const debouncedSearch = useDebouncedValue(searchTerm);
    const { page: listPage, setPage: setListPage } = useListPage([debouncedSearch, statusFilter]);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [readOnly, setReadOnly] = useState(false);
    const [mobilePanel, setMobilePanel] = useState<'edit' | 'preview'>('edit');
    const [previewScale, setPreviewScale] = useState(1);
    const [actualSize, setActualSize] = useState(false);
    const previewRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const element = previewRef.current;
        if (!element || viewMode !== 'editor') return;
        const observer = new ResizeObserver(([entry]) => {
            if (entry.contentRect.width > 0) setPreviewScale(Math.min(1, entry.contentRect.width / 718));
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [viewMode, mobilePanel]);
    const [snapshot, setSnapshot] = useState('');
    const leaveEditor = async () => {
        if (saving) return;
        if (!readOnly && snapshot && snapshot !== JSON.stringify(currentWarranty) && !(await confirmAction({
            title: ui('الخروج دون حفظ', 'Leave without saving'),
            message: ui('توجد تعديلات غير محفوظة ستفقدها عند الخروج.', 'Unsaved changes will be discarded when you leave.'),
            confirmLabel: ui('فقد التعديلات والخروج', 'Discard changes and leave'),
            cancelLabel: ui('إلغاء', 'Cancel'),
            danger: true,
        }))) return;
        setViewMode('list');
    };
    const { config } = useData();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const [currentWarranty, setCurrentWarranty] = useState<WarrantyData>({
        id: '',
        certificateNumber: `WR-${new Date().getFullYear()}-001`,
        date: new Date().toISOString().split('T')[0],
        customerName: '',
        projectName: '',
        location: '', // Use location field internally for filtering/display
        elevatorType: 'مصعد ركاب (Passenger)',
        elevatorCount: 1,
        machineNumber: '',
        capacity: '630 كجم - 8 أشخاص',
        stops: '4 وقفات',
        warrantyStartDate: new Date().toISOString().split('T')[0],
        warrantyEndDate: new Date(new Date().setFullYear(new Date().getFullYear() + 2)).toISOString().split('T')[0],
        periodYears: 2,
        notes: 'يشمل هذا الضمان إصلاح أو استبدال القطع المعيبة نتيجة سوء التصنيع أو التركيب، ولا يشمل الأعطال الناتجة عن سوء الاستخدام أو تذبذب التيار الكهربائي.',
        status: 'active'
    });

    // Actions
    const handleCreateNew = async () => {
        if (creating) return;
        setCreating(true);
        setError('');
        try {
            const certificateNumber = await cloudService.reserveWarrantyNumber(new Date().getFullYear());
            const today = new Date().toISOString().split('T')[0];
            const nextYear = new Date(new Date().setFullYear(new Date().getFullYear() + 2)).toISOString().split('T')[0];

            setCurrentWarranty({
                id: crypto.getRandomValues(new Uint32Array(4)).join('-'),
                certificateNumber,
                date: today,
                customerName: '',
                projectName: '',
                location: '',
                elevatorType: 'مصعد ركاب (Passenger)',
                elevatorCount: 1,
                machineNumber: '',
                capacity: '630 كجم',
                stops: '4 وقفات',
                warrantyStartDate: today,
                warrantyEndDate: nextYear,
                periodYears: 2,
                notes: 'يشمل هذا الضمان إصلاح أو استبدال القطع المعيبة نتيجة سوء التصنيع أو التركيب، ولا يشمل الأعطال الناتجة عن سوء الاستخدام أو تذبذب التيار الكهربائي.',
                status: 'active'
            });
            setReadOnly(false);
            setMobilePanel('edit');
            setActualSize(false);
            setSnapshot('new');
            setViewMode('editor');
        } catch (error) {
            const code = (error as { code?: string })?.code;
            setError(code === 'PGRST202' || code === '42883'
                ? ui('يلزم تطبيق تحديث ترقيم الضمانات على قاعدة البيانات.', 'The warranty numbering database update is required.')
                : ui('تعذر تجهيز رقم الشهادة. تحقق من الاتصال وأعد المحاولة.', 'Could not reserve a certificate number. Check your connection and retry.'));
        } finally {
            setCreating(false);
        }
    };

    const handleEdit = (warranty: WarrantyData) => {
        setReadOnly(false);
        setMobilePanel('edit');
        setActualSize(false);
        setSnapshot(JSON.stringify({ ...warranty, location: warranty.location || '' }));
        // Ensure location exists for backward compatibility with old data
        setCurrentWarranty({
            ...warranty,
            location: warranty.location || ''
        });
        setViewMode('editor');
    };

    const handleDelete = async (id: string) => {
        if (deletingId || !(await confirmAction({
            title: ui('حذف الشهادة', 'Delete certificate'),
            message: ui('ستُحذف هذه الشهادة نهائيًا.', 'This certificate will be permanently deleted.'),
            confirmLabel: ui('حذف الشهادة', 'Delete certificate'),
            cancelLabel: ui('إلغاء', 'Cancel'),
            danger: true,
        }))) return;
        setDeletingId(id);
        setError('');
        try {
            if (!await deleteProjectRecord('jilco_warranties_archive', id)) setError(ui('تعذر حذف الشهادة. أعد المحاولة.', 'Could not delete the certificate. Please retry.'));
        } catch {
            setError(ui('تعذر حذف الشهادة. أعد المحاولة.', 'Could not delete the certificate. Please retry.'));
        } finally {
            setDeletingId(null);
        }
    };

    const handleSave = async () => {
        if (saving || readOnly) return;
        if (!Number.isInteger(currentWarranty.elevatorCount ?? 1) || (currentWarranty.elevatorCount ?? 1) < 1) {
            return setError(ui('أدخل عدد مصاعد صحيحًا أكبر من صفر', 'Enter a positive whole number of elevators'));
        }
        if (!currentWarranty.customerName.trim()) return setError(ui('اسم العميل مطلوب', 'Customer name is required'));
        if (!warrantyEnd(currentWarranty.warrantyStartDate, currentWarranty.periodYears) ||
            !currentWarranty.warrantyEndDate || currentWarranty.warrantyEndDate < currentWarranty.warrantyStartDate) {
            return setError(ui('تحقق من تواريخ الضمان', 'Check the warranty dates'));
        }
        if ([currentWarranty.maintenanceYears, currentWarranty.machineYears, currentWarranty.installationYears]
            .some(years => years != null && (!Number.isInteger(years) || years < 1 || years > 30))) {
            return setError(ui('مدة التغطية من ١ إلى ٣٠ سنة', 'Coverage must be between 1 and 30 whole years'));
        }
        // One certificate per contract (package C): block creating, or
        // moving onto, a contract that already has a certificate.
        // Editing an existing duplicate without changing its contract
        // stays allowed; nothing is auto-deleted.
        const stored = warranties.find((w: WarrantyData) => w.id === currentWarranty.id);
        const contractChanged = !stored
            || (stored.contractId || '') !== (currentWarranty.contractId || '')
            || (stored.contractNumber || '') !== (currentWarranty.contractNumber || '');
        if (contractChanged) {
            const conflict = findWarrantyContractConflict(currentWarranty, warranties);
            if (conflict) return setError(ui(
                `يوجد شهادة ضمان مسجلة لهذا العقد مسبقًا (${conflict.certificateNumber})؛ لا تُنشأ شهادة ثانية للعقد نفسه. عدّل الشهادة الموجودة أو اختر عقدًا آخر.`,
                `A warranty certificate already exists for this contract (${conflict.certificateNumber}); a second one cannot be created.`));
        }
        setSaving(true);
        setError('');
        try {
            const saved = await saveProjectRecord('jilco_warranties_archive', currentWarranty.id, currentWarranty);
            if (!saved) return setError(ui('تعذر حفظ الشهادة. أعد المحاولة.', 'Could not save the certificate. Please retry.'));
            setSnapshot(JSON.stringify(currentWarranty));
            setMobilePanel('preview');
        } catch {
            setError(ui('تعذر حفظ الشهادة. أعد المحاولة.', 'Could not save the certificate. Please retry.'));
        } finally {
            setSaving(false);
        }
    };

    const handleCustomerSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const customer = customers.find(c => c.id === e.target.value);
        if (customer) {
            setCurrentWarranty(prev => ({
                ...prev,
                customerName: customer.fullName,
                location: customer.address || '',
                projectName: customer.companyName || ''
            }));
        }
    };

    const handlePeriodChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const years = parseInt(e.target.value);
        setCurrentWarranty(prev => ({ ...prev, periodYears: years, warrantyEndDate: warrantyEnd(prev.warrantyStartDate, years) }));
    };

    const isDirty = snapshot === 'new' || (snapshot !== '' && snapshot !== JSON.stringify(currentWarranty));

    // --- Views ---

    if (viewMode === 'list') {
        const today = localDay();
        const statusOf = (warranty: WarrantyData) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(warranty.warrantyStartDate || '') ||
                !/^\d{4}-\d{2}-\d{2}$/.test(warranty.warrantyEndDate || '') ||
                warranty.warrantyEndDate < warranty.warrantyStartDate) return 'unknown';
            if (warranty.warrantyEndDate < today) return 'expired';
            return warranty.warrantyStartDate > today ? 'upcoming' : 'active';
        };
        const statuses = [
            { value: 'all', label: ui('الكل', 'All'), style: 'bg-slate-100 text-slate-700' },
            { value: 'active', label: ui('ساري', 'Active'), style: 'bg-green-100 text-green-800' },
            { value: 'upcoming', label: ui('لم يبدأ', 'Upcoming'), style: 'bg-[#e0f2f1] text-brand-teal-dark' },
            { value: 'expired', label: ui('منتهي', 'Expired'), style: 'bg-red-100 text-red-800' },
            { value: 'unknown', label: ui('تواريخ غير مكتملة', 'Incomplete dates'), style: 'bg-amber-100 text-amber-800' }
        ];
        const normalize = (value: string) => value.toLocaleLowerCase().trim().replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
        const query = normalize(debouncedSearch);
        const filteredWarranties = warranties.filter((warranty: WarrantyData) =>
            (statusFilter === 'all' || statusOf(warranty) === statusFilter) &&
            [warranty.certificateNumber, warranty.customerName, warranty.projectName, warranty.location, warranty.machineNumber]
                .some(value => normalize(value || '').includes(query))
        ).sort((left: WarrantyData, right: WarrantyData) =>
            (right.date || '').localeCompare(left.date || '') || (right.certificateNumber || '').localeCompare(left.certificateNumber || '')
        );
        const duplicateGroups = warrantyDuplicateGroups(warranties);
        const duplicateIds = new Set(duplicateGroups.flatMap(group => group.certificates.map((w: any) => w.id)));
        const badge = (warranty: WarrantyData) => {
            const status = statuses.find(item => item.value === statusOf(warranty))!;
            return <span className="inline-flex flex-wrap gap-1">
                <span className={'inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ' + status.style}>{status.label}</span>
                {duplicateIds.has(warranty.id) && <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-black text-amber-900">⚠ {ui('مكررة محتملة', 'Possible duplicate')}</span>}
            </span>;
        };
        const actions = (warranty: WarrantyData) => (
            <div className="flex flex-wrap items-center gap-1.5">
                <button onClick={() => { handleEdit(warranty); setReadOnly(true); setMobilePanel('preview'); }} className={voucherBtnNavyClass}>
                    <Printer size={15} /> {ui('معاينة وطباعة', 'Preview & print')}
                </button>
                <button onClick={() => handleEdit(warranty)} title={ui('تعديل الشهادة', 'Edit certificate')} aria-label={ui('تعديل شهادة ', 'Edit certificate ') + warranty.certificateNumber} className={voucherBtnClass}><Edit size={15} /></button>
                <button disabled={Boolean(deletingId)} onClick={() => handleDelete(warranty.id)} title={ui('حذف الشهادة', 'Delete certificate')} aria-label={ui('حذف شهادة ', 'Delete certificate ') + warranty.certificateNumber} className="inline-flex min-h-10 items-center justify-center rounded border border-red-200 bg-white px-2.5 py-1.5 text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8"><Trash2 size={15} /></button>
            </div>
        );

        return (
            <div dir={language === 'en' ? 'ltr' : 'rtl'} style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink">
                    <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                        <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><ShieldCheck size={17} className="text-brand-teal" /> {ui('أرشيف الضمانات', 'Warranty archive')}</h1>
                        <div className="relative order-first w-full sm:order-none sm:max-w-[420px] sm:flex-1">
                            <Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input type="search" aria-label={ui('البحث في الضمانات', 'Search warranties')} value={searchTerm} onChange={event => setSearchTerm(event.target.value)}
                                placeholder={ui('رقم الشهادة، العميل، المشروع أو الماكينة…', 'Certificate, customer, project or machine…')} className={`${voucherInputClass} pe-8`} />
                        </div>
                        <button disabled={creating} onClick={handleCreateNew} className={`${voucherBtnPrimaryClass} ms-auto`}>
                            <Plus size={15} /> {creating ? ui('جارٍ تجهيز الشهادة…', 'Preparing certificate…') : ui('شهادة جديدة', 'New certificate')}
                        </button>
                    </header>
                    <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
                    <VoucherStats items={[
                        { label: ui('إجمالي الشهادات', 'Total certificates'), value: String(warranties.length), tone: 'navy' },
                        { label: ui('سارية', 'Active'), value: String(warranties.filter(w => statusOf(w) === 'active').length), tone: 'teal' },
                        { label: ui('لم تبدأ', 'Upcoming'), value: String(warranties.filter(w => statusOf(w) === 'upcoming').length) },
                        { label: ui('منتهية', 'Expired'), value: String(warranties.filter(w => statusOf(w) === 'expired').length), tone: 'red' },
                    ]} />
                    {error && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">{error}</p>}
                    {duplicateGroups.length > 0 && <p role="alert" className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-black text-amber-900">
                        ⚠ {ui(`يوجد ${duplicateGroups.length} مجموعة شهادات مكررة محتملة لنفس العقد/المصعد (${duplicateGroups.map(g => g.certificateNumbers.join(' + ')).join('؛ ')}). لم تُحذف أي شهادة؛ راجعها وعدّل أو احذف يدويًا ما ثبت تكراره، واربط كل شهادة بعقدها لمنع التكرار مستقبلًا.`,
                        `${duplicateGroups.length} possible duplicate certificate group(s) for the same contract/elevator. Nothing was deleted; review manually.`)}
                    </p>}
                    <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                        <div className="space-y-2 border-b border-slate-300 p-3">
                            <p aria-live="polite" className="text-xs font-extrabold text-slate-500">{filteredWarranties.length} {ui('من', 'of')} {warranties.length} {ui('شهادة', 'certificates')}</p>
                            <div role="group" aria-label={ui('تصفية حسب الحالة', 'Filter by status')} className="flex flex-wrap gap-2">
                                {statuses.filter(status => status.value !== 'unknown' || warranties.some(warranty => statusOf(warranty) === 'unknown')).map(status => (
                                    <button key={status.value} aria-pressed={statusFilter === status.value} onClick={() => setStatusFilter(status.value)} className={'min-h-10 rounded border px-3 py-1.5 text-[13px] font-extrabold transition sm:min-h-8 ' + (statusFilter === status.value ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50')}>
                                        {status.label} <span className="ms-1 opacity-70">{status.value === 'all' ? warranties.length : warranties.filter(warranty => statusOf(warranty) === status.value).length}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                        {filteredWarranties.length === 0 ? (
                            <div className="px-3 py-10 text-center">
                                <ShieldCheck size={32} className="mx-auto mb-3 text-gray-300" />
                                <p className="font-bold text-gray-700">{warranties.length === 0 ? ui('أصدر أول شهادة ضمان', 'Issue your first warranty certificate') : ui('لا توجد نتائج مطابقة', 'No matching certificates')}</p>
                                <p className="mt-1 text-sm text-slate-500">{warranties.length === 0 ? ui('ستجد هنا شهادات العملاء بعد حفظها.', 'Saved customer certificates will appear here.') : ui('غيّر كلمات البحث أو تصفية الحالة.', 'Try another search or status filter.')}</p>
                                {warranties.length > 0 && <button onClick={() => { setSearchTerm(''); setStatusFilter('all'); }} className="mt-3 font-extrabold text-brand-teal underline">{ui('مسح التصفية', 'Clear filters')}</button>}
                            </div>
                        ) : <>
                            <div className="hidden overflow-x-auto md:block">
                                <table className="w-full min-w-[820px] border-collapse">
                                    <thead>
                                        <tr>
                                            <th scope="col" className={voucherThClass}>{ui('الشهادة', 'Certificate')}</th>
                                            <th scope="col" className={voucherThClass}>{ui('العميل والمشروع', 'Customer & project')}</th>
                                            <th scope="col" className={voucherThClass}>{ui('فترة المتابعة', 'Tracking period')}</th>
                                            <th scope="col" className={voucherThClass}>{ui('الحالة', 'Status')}</th>
                                            <th scope="col" className={voucherThClass}>{ui('الإجراءات', 'Actions')}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {pageSlice(filteredWarranties, listPage).map((warranty: WarrantyData) => (
                                            <tr key={warranty.id} className="hover:bg-slate-50">
                                                <td className={voucherTdClass + ' whitespace-normal'}><p dir="ltr" className="inline-block break-all text-xs font-black text-brand-navy">{warranty.certificateNumber}</p><p className="mt-1 text-xs text-slate-400">{warranty.date || '—'}</p></td>
                                                <td className={voucherTdClass + ' whitespace-normal'}><p className="font-bold text-slate-800">{warranty.customerName || '—'}</p><p className="mt-1 text-xs text-slate-500">{[warranty.projectName, warranty.location].filter(Boolean).join(' · ') || '—'}</p></td>
                                                <td className={voucherTdClass + ' whitespace-normal'}><span dir="ltr" className="whitespace-nowrap text-xs font-bold text-slate-600">{warranty.warrantyStartDate || '—'} → {warranty.warrantyEndDate || '—'}</span></td>
                                                <td className={voucherTdClass + ' whitespace-normal'}>{badge(warranty)}</td>
                                                <td className={voucherTdClass + ' whitespace-normal'}>{actions(warranty)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <div className="divide-y divide-slate-200 md:hidden">
                                {pageSlice(filteredWarranties, listPage).map((warranty: WarrantyData) => (
                                    <article key={warranty.id} className="space-y-2 p-3">
                                        <div className="flex items-start justify-between gap-3"><p dir="ltr" className="break-all text-xs font-black text-brand-navy">{warranty.certificateNumber}</p>{badge(warranty)}</div>
                                        <div><h2 className="font-bold text-slate-800">{warranty.customerName || '—'}</h2><p className="mt-1 text-xs text-slate-500">{[warranty.projectName, warranty.location].filter(Boolean).join(' · ') || '—'}</p></div>
                                        <dl className="flex flex-wrap justify-between gap-2 text-xs"><dt className="text-slate-500">{ui('فترة المتابعة', 'Tracking period')}</dt><dd dir="ltr" className="tabular-nums text-gray-700">{warranty.warrantyStartDate || '—'} → {warranty.warrantyEndDate || '—'}</dd></dl>
                                        {actions(warranty)}
                                    </article>
                                ))}
                            </div>
                            <ListPager total={filteredWarranties.length} page={listPage} onPage={setListPage} />
                        </>}
                    </div>
                    </div>
                    <nav aria-label={ui('تنقل الضمانات', 'Warranty navigation')} className="fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                        <span className="flex-1 bg-brand-teal/40 px-1 py-3 text-center text-xs font-extrabold text-white">{ui('الضمانات', 'Warranties')}</span>
                        <button type="button" disabled={creating} onClick={handleCreateNew} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale disabled:opacity-50">{ui('شهادة جديدة', 'New certificate')}</button>
                    </nav>
            </div>
        );
    }

    // --- EDITOR VIEW (Form & Preview) ---
    return (
        <div dir={language === 'en' ? 'ltr' : 'rtl'} style={voucherFontStyle} className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-brand-surface text-[13px] text-brand-ink print:h-auto print:overflow-visible print:bg-white print:block">
            {/* Page Border comes from the central @page jf-finance in index.html;
                the certificate only opts into it via .jf-print-doc. */}
            <style>{`@media print {
              body:has(.warranty-certificate-page) #root *:not(:has(.warranty-certificate-page)):not(.warranty-certificate-page):not(.warranty-certificate-page *) { display: none !important; }
              body #root .warranty-certificate-page { width: auto !important; min-height: 244mm !important; display: flex !important; flex-direction: column !important; }
              body #root .warranty-certificate-page .warranty-signatures { break-inside: avoid !important; }
              body #root .warranty-certificate-page .warranty-certificate-content { display: flex !important; flex-direction: column !important; flex: 1 !important; }
            }`}</style>

            <div className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                <button disabled={saving} onClick={() => void leaveEditor()} className={voucherBtnClass}>
                    <ArrowLeft size={16} /> {ui('رجوع', 'Back')}
                </button>
                <div className="flex gap-1.5 lg:hidden">
                    <button onClick={() => setMobilePanel('edit')} aria-pressed={mobilePanel === 'edit'} className={`min-h-10 rounded border px-3 py-1.5 text-[13px] font-extrabold ${mobilePanel === 'edit' ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600'}`}>{ui('تحرير', 'Edit')}</button>
                    <button onClick={() => setMobilePanel('preview')} aria-pressed={mobilePanel === 'preview'} className={`min-h-10 rounded border px-3 py-1.5 text-[13px] font-extrabold ${mobilePanel === 'preview' ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600'}`}>{ui('معاينة', 'Preview')}</button>
                </div>
                <button disabled={readOnly || saving} onClick={handleSave} className={`${voucherBtnPrimaryClass} ms-auto`}>
                    <Save size={15} /> {saving ? ui('جارٍ الحفظ…', 'Saving…') : ui('حفظ', 'Save')}
                </button>
                <button title={isDirty ? ui('احفظ الشهادة أولًا لتفعيل الطباعة', 'Save the certificate first to print') : ui('طباعة الشهادة', 'Print certificate')} disabled={isDirty || saving} onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}>
                    <Printer size={15} /> {ui('طباعة', 'Print')}
                </button>
                <button onClick={() => setActualSize(value => !value)} aria-pressed={actualSize} className={voucherBtnClass}>
                    {actualSize ? ui('ملاءمة العرض', 'Fit width') : ui('الحجم الفعلي', 'Actual size')}
                </button>
            </div>
            {error && <p role="alert" className="no-print border-b border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">{error}</p>}
            {!readOnly && <p role="status" className={`no-print border-b px-3 py-1.5 text-xs font-bold ${isDirty ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{saving ? ui('جارٍ حفظ الشهادة…', 'Saving certificate…') : isDirty ? ui('احفظ الشهادة أولًا لتفعيل الطباعة.', 'Save the certificate first to enable printing.') : ui('الشهادة محفوظة. الطباعة متاحة.', 'Certificate saved. Printing is available.')}</p>}
            <div className="flex min-h-0 flex-1 flex-col lg:flex-row print:block">
            {/* Editor Sidebar */}
            <div className={`${mobilePanel === 'edit' ? 'block' : 'hidden'} no-print z-10 min-h-0 w-full flex-1 shrink-0 overflow-y-auto border-l border-slate-300 bg-white p-3 pb-20 sm:pb-3 lg:block lg:h-full lg:w-80 lg:flex-none`}>
                <div className="mb-3 flex items-center justify-between border-b border-slate-300 pb-2">
                    <h2 className="flex items-center gap-2 border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">
                        <ShieldCheck size={16} className="text-brand-teal" /> {ui('محرر الشهادة', 'Certificate editor')}
                    </h2>
                </div>

                <fieldset disabled={saving} className="space-y-4">

                    <div className="space-y-2">
                        <h3 className="flex items-center gap-1.5 text-xs font-black text-brand-navy"><User size={12} /> {ui('بيانات العميل', 'Customer details')}</h3>
                        <select disabled={readOnly} title="Select Customer" onChange={handleCustomerSelect} className={voucherInputClass} defaultValue="">
                            <option value="" disabled>{ui('-- اختر عميل مسجل --', 'Select a customer')}</option>
                            {customers.map(c => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                        </select>
                        <label htmlFor="warranty-input-1" className={voucherLabelClass}>{ui('اسم العميل', 'Customer name')}<input id="warranty-input-1" readOnly={readOnly} title="Customer Name" type="text" placeholder={ui('اسم العميل', 'Customer name')} value={currentWarranty.customerName} onChange={e => setCurrentWarranty({ ...currentWarranty, customerName: e.target.value })} className={voucherInputClass} /></label>
                        <label htmlFor="warranty-input-2" className={voucherLabelClass}>{ui('اسم المشروع / المبنى', 'Project / building')}<input id="warranty-input-2" readOnly={readOnly} title="Project Name" type="text" placeholder={ui('اسم المشروع / المبنى', 'Project / building')} value={currentWarranty.projectName} onChange={e => setCurrentWarranty({ ...currentWarranty, projectName: e.target.value })} className={voucherInputClass} /></label>
                        <label htmlFor="warranty-input-3" className={voucherLabelClass}>{ui('الموقع', 'Location')}<input id="warranty-input-3" readOnly={readOnly} title="Location" type="text" placeholder={ui('الموقع', 'Location')} value={currentWarranty.location} onChange={e => setCurrentWarranty({ ...currentWarranty, location: e.target.value })} className={voucherInputClass} /></label>
                        <label className={voucherLabelClass}>{ui('العقد المرتبط (شهادة واحدة لكل عقد)', 'Linked contract (one certificate per contract)')}
                            <select disabled={readOnly} title={ui('اختر العقد المرتبط بالشهادة', 'Select linked contract')} className={voucherInputClass}
                                value={currentWarranty.contractId || ''}
                                onChange={e => { const row: any = (contracts || []).find((c: any) => (c.data?.id || c.id) === e.target.value);
                                    const data = row?.data || row;
                                    setCurrentWarranty({ ...currentWarranty, contractId: e.target.value || undefined, contractNumber: data?.number || undefined }); }}>
                                <option value="">{ui('-- دون ربط بعقد --', '-- No contract link --')}</option>
                                {(contracts || []).map((c: any) => { const data = c.data || c; return data?.id ? <option key={data.id} value={data.id}>{data.number || data.id}{data.secondPartyName ? ` — ${data.secondPartyName}` : ''}</option> : null; })}
                            </select>
                        </label>
                        {currentWarranty.contractNumber && <p className="text-[11px] font-bold text-slate-500">{ui('مرتبطة بالعقد', 'Linked to contract')} <span dir="ltr">{currentWarranty.contractNumber}</span></p>}
                    </div>

                    <div className="space-y-2">
                        <h3 className="flex items-center gap-1.5 text-xs font-black text-brand-navy"><Award size={12} /> {ui('تفاصيل المصعد', 'Elevator details')}</h3>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                            <label htmlFor="warranty-select-elevatorType" className={voucherLabelClass}>{ui('نوع المصعد', 'Elevator type')}
                                <select id="warranty-select-elevatorType" disabled={readOnly} value={currentWarranty.elevatorType}
                                    onChange={event => setCurrentWarranty({ ...currentWarranty, elevatorType: event.target.value })}
                                    className={voucherInputClass}>
                                    {Array.from(new Set(["مصعد ركاب (Passenger)","مصعد بضائع (Goods)","مصعد مستشفى (Hospital)","مصعد بانورامي (Panoramic)","مصعد منزلي (Home)","مصعد طعام (Dumbwaiter)", currentWarranty.elevatorType])).filter(Boolean).map(option => (
                                        <option key={option} value={option}>{language === 'en'
                                            ? option.replace(/مصعد .+?\(([^)]+)\)/, '$1').replace('كجم', 'kg').replace('وقفات', 'stops')
                                            : option}</option>
                                    ))}
                                </select>
                            </label>
                            <label htmlFor="warranty-input-5" className={voucherLabelClass}>{ui('رقم الماكينة', 'Machine number')}<input id="warranty-input-5" readOnly={readOnly} title="Machine Number" type="text" placeholder={ui('رقم الماكينة', 'Machine number')} value={currentWarranty.machineNumber} onChange={e => setCurrentWarranty({ ...currentWarranty, machineNumber: e.target.value })} className={voucherInputClass} /></label>
                            <label htmlFor="warranty-select-capacity" className={voucherLabelClass}>{ui('الحمولة', 'Capacity')}
                                <select id="warranty-select-capacity" disabled={readOnly} value={currentWarranty.capacity}
                                    onChange={event => setCurrentWarranty({ ...currentWarranty, capacity: event.target.value })}
                                    className={voucherInputClass}>
                                    {Array.from(new Set(["100 كجم","250 كجم","320 كجم","450 كجم","630 كجم","800 كجم","1000 كجم","1275 كجم","1600 كجم","2000 كجم","2500 كجم","3000 كجم", currentWarranty.capacity])).filter(Boolean).map(option => (
                                        <option key={option} value={option}>{language === 'en'
                                            ? option.replace(/مصعد .+?\(([^)]+)\)/, '$1').replace('كجم', 'kg').replace('وقفات', 'stops')
                                            : option}</option>
                                    ))}
                                </select>
                            </label>
                            <label htmlFor="warranty-elevator-count" className={voucherLabelClass}>{ui('عدد المصاعد', 'Number of elevators')}
                                <input id="warranty-elevator-count" readOnly={readOnly} type="number" min={1} step={1}
                                    value={currentWarranty.elevatorCount ?? 1}
                                    onChange={event => setCurrentWarranty({ ...currentWarranty, elevatorCount: Number(event.target.value) })}
                                    className={voucherInputClass} />
                            </label>
                            <label htmlFor="warranty-select-stops" className={voucherLabelClass}>{ui('عدد الوقفات', 'Stops')}
                                <select id="warranty-select-stops" disabled={readOnly} value={currentWarranty.stops}
                                    onChange={event => setCurrentWarranty({ ...currentWarranty, stops: event.target.value })}
                                    className={voucherInputClass}>
                                    {Array.from(new Set(["2 وقفات","3 وقفات","4 وقفات","5 وقفات","6 وقفات","7 وقفات","8 وقفات","9 وقفات","10 وقفات","11 وقفات","12 وقفات","13 وقفات","14 وقفات","15 وقفات","16 وقفات","17 وقفات","18 وقفات","19 وقفات","20 وقفات","21 وقفات","22 وقفات","23 وقفات","24 وقفات","25 وقفات","26 وقفات","27 وقفات","28 وقفات","29 وقفات","30 وقفات","31 وقفات","32 وقفات","33 وقفات","34 وقفات","35 وقفات","36 وقفات","37 وقفات","38 وقفات","39 وقفات","40 وقفات","41 وقفات","42 وقفات","43 وقفات","44 وقفات","45 وقفات","46 وقفات","47 وقفات","48 وقفات","49 وقفات","50 وقفات","51 وقفات", currentWarranty.stops])).filter(Boolean).map(option => (
                                        <option key={option} value={option}>{language === 'en'
                                            ? option.replace(/مصعد .+?\(([^)]+)\)/, '$1').replace('كجم', 'kg').replace('وقفات', 'stops')
                                            : option}</option>
                                    ))}
                                </select>
                            </label>
                        </div>
                    </div>

                    <div className="space-y-2">
                        <h3 className="flex items-center gap-1.5 text-xs font-black text-brand-navy"><Calendar size={12} /> {ui('فترة متابعة الشهادة', 'Certificate tracking period')}</h3>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                            <div>
                                <label className="text-[10px] text-slate-500 block mb-0.5">{ui('المدة (سنوات)', 'Duration (years)')}</label>
                                <select disabled={readOnly} title="Warranty Period" value={currentWarranty.periodYears} onChange={handlePeriodChange} className={voucherInputClass}>
                                    {Array.from({ length: 10 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} سنة</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="text-[10px] text-slate-500 block mb-0.5">{ui('بداية الضمان', 'Start date')}</label>
                                <input readOnly={readOnly} title="Start Date" type="date" value={currentWarranty.warrantyStartDate} onChange={e => setCurrentWarranty({ ...currentWarranty, warrantyStartDate: e.target.value, warrantyEndDate: warrantyEnd(e.target.value, currentWarranty.periodYears) })} className={voucherInputClass} />
                            </div>
                            <div className="col-span-2">
                                <label className="text-[10px] text-slate-500 block mb-0.5">{ui('نهاية متابعة الشهادة', 'Certificate tracking end')}</label>
                                <input readOnly={readOnly} title="End Date" type="date" value={currentWarranty.warrantyEndDate} onChange={e => setCurrentWarranty({ ...currentWarranty, warrantyEndDate: e.target.value })} className={voucherInputClass} />
                            </div>
                        </div>
                    </div>

                    <p className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-bold text-slate-600">{ui('تاريخ نهاية المتابعة يحدد حالة الشهادة والتنبيهات. مدد التغطية أدناه مستقلة.', 'The tracking end date controls archive status and reminders. Coverage durations below are independent.')}</p>
                    <fieldset disabled={readOnly}>
                        {([
                            ['maintenanceYears', 'الصيانة', 'Maintenance'],
                            ['machineYears', 'الماكينة', 'Machine'],
                            ['installationYears', 'التركيبات', 'Installation']
                        ] as const).map(([key, ar, en]) => (
                            <label key={key} className={`${voucherLabelClass} mb-2`}>
                                {ui(ar, en)} — {ui('سنوات التغطية', 'coverage years')}
                                <input type="number" min={1} max={30} step={1} className={voucherInputClass}
                                    value={currentWarranty[key] ?? currentWarranty.periodYears}
                                    onChange={event => setCurrentWarranty({ ...currentWarranty, [key]: Number(event.target.value) })} />
                                <span className="block text-slate-500">{currentWarranty.warrantyStartDate} — {warrantyEnd(currentWarranty.warrantyStartDate, currentWarranty[key] ?? currentWarranty.periodYears)}</span>
                            </label>
                        ))}
                    </fieldset>
                    <div>
                        <label className={voucherLabelClass}>{ui('الشروط والأحكام', 'Terms and conditions')}</label>
                        <textarea readOnly={readOnly} title="Terms" value={currentWarranty.notes} onChange={e => setCurrentWarranty({ ...currentWarranty, notes: e.target.value })} className={`${voucherInputClass} h-24 resize-none leading-relaxed`} />
                    </div>
                </fieldset>
            </div>

            {/* Certificate Preview - screen wrapper (hidden during print) */}
            <div ref={previewRef} className={`${mobilePanel === 'preview' ? 'block' : 'hidden'} no-print min-h-0 min-w-0 flex-1 overflow-auto bg-brand-surface p-2 pb-20 sm:pb-2 lg:block lg:p-4`}>
                {/* On-screen preview: scaled-down A4 visual */}
                <div style={{ zoom: actualSize ? 1 : previewScale, width: '718px', margin: '0 auto' }}>
                <CertificateContent
                    currentWarranty={currentWarranty}
                    config={config || INITIAL_CONFIG}
                    isPreview={true}
                />
                </div>
            </div>
            </div>

            <nav aria-label={ui('تنقل محرر الشهادة', 'Certificate editor navigation')} className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                <button type="button" onClick={() => setMobilePanel('edit')} className={`flex-1 px-1 py-3 text-xs font-extrabold ${mobilePanel === 'edit' ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>{ui('تحرير', 'Edit')}</button>
                <button type="button" onClick={() => setMobilePanel('preview')} className={`flex-1 px-1 py-3 text-xs font-extrabold ${mobilePanel === 'preview' ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>{ui('معاينة', 'Preview')}</button>
                {!readOnly && <button type="button" disabled={saving} onClick={handleSave} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale disabled:opacity-50">{saving ? ui('جارٍ الحفظ…', 'Saving…') : ui('حفظ', 'Save')}</button>}
                <button type="button" disabled={isDirty || saving} onClick={() => { void printDocument(); }} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale disabled:opacity-40">{ui('طباعة', 'Print')}</button>
            </nav>
            {/* Hidden actual print target - shown ONLY during print via CSS */}
            <CertificateContent
                currentWarranty={currentWarranty}
                config={config || INITIAL_CONFIG}
                isPreview={false}
            />
        </div>
    );
};

/* ─── Certificate content rendered both on-screen preview and for print ─── */
const CertificateContent: React.FC<{
    currentWarranty: any;
    config: any;
    isPreview: boolean;
}> = ({ currentWarranty, config, isPreview }) => {
    const wrapperClass = isPreview
        ? 'warranty-certificate-preview bg-white relative flex'
        : 'warranty-certificate-page jf-print-doc bg-white relative hidden print:flex print:shadow-none';

    const wrapperStyle: React.CSSProperties = {
        width: isPreview ? '718px' : 'auto',
        minHeight: isPreview ? '1009px' : '244mm',
        overflow: 'visible',
        boxShadow: isPreview ? '0 4px 32px rgba(0,0,0,0.18), inset 0 0 0 1px #087474, inset 0 0 0 5px #fff, inset 0 0 0 6px #1b2b5b' : 'none',
        flexDirection: 'column',
        boxSizing: 'border-box',
        position: 'relative',
        flexShrink: 0,
        margin: '0 auto',
        pageBreakInside: 'auto',
        backgroundColor: 'white',
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact'
    };

    return (
        <div dir="rtl" className={wrapperClass} style={{ ...wrapperStyle, fontFamily: "'Cairo Variable','Noto Kufi Arabic',system-ui,sans-serif" }}>
            {/* ═══ MAIN CONTENT — padding inside the border ═══ */}
            <div className="warranty-certificate-content" style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                padding: isPreview ? '13px 13px 3mm 13px' : '4mm 4mm 3mm 4mm',
                overflow: 'visible',
                gap: '3mm',
            }}>

                {/* ── HEADER ── */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3mm', justifyContent: 'space-between', alignItems: 'center', borderBottom: '2px solid #1b2b5b', paddingBottom: '3mm' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '3mm' }}>
                        {config.logo
                            ? <img src={config.logo} alt="Logo" style={{ width: '34mm', height: '13mm', maxWidth: '100%', objectFit: 'contain', flex: 'none' }} />
                            : <div style={{ width: '13mm', height: '13mm', background: '#1b2b5b', borderRadius: '3px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 900, fontSize: '6mm', fontStyle: 'italic' }}>J</div>
                        }
                        <div>
                            <p style={{ fontWeight: 900, color: '#1b2b5b', fontSize: '4.5mm', lineHeight: 1.2 }}>{config.headerTitle}</p>
                            <p style={{ color: '#6b7280', fontSize: '2.8mm' }}>{config.headerSubtitle || 'JEELCO Elevators'}</p>
                            {config.contactPhone && <p style={{ color: '#9ca3af', fontSize: '2.5mm' }} dir="ltr">{config.contactPhone}</p>}
                            {(config.commercialRegistration || config.taxNumber) && <p style={{ color: '#9ca3af', fontSize: '2.3mm', margin: 0 }}>{[config.commercialRegistration ? `سجل تجاري: ${config.commercialRegistration}` : '', config.taxNumber ? `الرقم الضريبي: ${config.taxNumber}` : ''].filter(Boolean).join(' · ')}</p>}
                        </div>
                    </div>
                    <div style={{ textAlign: 'center' }}>
                        <h1 style={{ fontWeight: 900, color: '#1b2b5b', fontSize: '8mm', letterSpacing: '1px', margin: 0 }}>شهادة ضمان</h1>
                        <p style={{ color: '#087474', fontSize: '2.5mm', fontWeight: 700,
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact', letterSpacing: '2px', textTransform: 'uppercase', margin: '1mm 0 0' }}>Warranty Certificate</p>
                        <p style={{ color: '#9ca3af', fontSize: '2.5mm', fontFamily: 'monospace', margin: '1mm 0 0' }}>رقم: {currentWarranty.certificateNumber}</p>
                        <p style={{ color: '#9ca3af', fontSize: '2.5mm', fontFamily: 'monospace', margin: '0.5mm 0 0' }}>{currentWarranty.date}</p>
                    </div>
                </div>

                {/* ── INTRO BOX ── */}
                <div style={{ background: '#eef6f6', border: '1px solid #bcdcdc', borderRadius: '3px', padding: '4mm 6mm', textAlign: 'center' }}>
                    <p style={{ color: '#374151', fontSize: '3.5mm', margin: 0 }}>
                        تشهد شركة <strong style={{ color: '#1b2b5b' }}>{config.headerTitle}</strong> بأن العميل الكريم:
                    </p>
                    <p style={{ fontWeight: 900, color: '#1b2b5b', fontSize: '6mm', borderBottom: '1px dotted #9ca3af', display: 'inline-block', padding: '0 8mm', margin: '2mm 0 1mm', overflowWrap: 'anywhere', maxWidth: '100%', boxSizing: 'border-box' }}>
                        {currentWarranty.customerName || '..........................................'}
                    </p>
                    <p style={{ color: '#4b5563', fontSize: '3mm', margin: 0 }}>
                        يتمتع بضمان شامل للمصعد المُركَّب في:&nbsp;
                        <strong style={{ color: '#065f5b' }}>{currentWarranty.projectName}{currentWarranty.location ? ` - ${currentWarranty.location}` : ''}</strong>
                    </p>
                </div>

                {/* ── TECHNICAL DETAILS ── */}
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '2mm', marginBottom: '2mm' }}>
                        <div style={{ flex: 1, height: '0.5px', background: '#087474' }} />
                        <span style={{ fontSize: '2.3mm', fontWeight: 900, color: '#087474', letterSpacing: '1.5px', textTransform: 'uppercase' }}>بيانات المصعد الفنية</span>
                        <div style={{ flex: 1, height: '0.5px', background: '#087474' }} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,minmax(0,1fr))', gap: '2mm' }}>
                        {[
                            { label: 'نوع المصعد', value: currentWarranty.elevatorType },
                            { label: 'عدد المصاعد', value: currentWarranty.elevatorCount ?? 1 },
                            { label: 'رقم الماكينة', value: currentWarranty.machineNumber || '—' },
                            { label: 'الحمولة', value: currentWarranty.capacity },
                            { label: 'عدد الوقفات', value: currentWarranty.stops },
                        ].map(({ label, value }) => (
                            <div key={label} style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '2px', padding: '2mm', textAlign: 'center' }}>
                                <p style={{ fontSize: '2.2mm', color: '#6b7280', margin: '0 0 1mm' }}>{label}</p>
                                <p style={{ fontWeight: 900, color: '#1b2b5b', fontSize: '3mm', margin: 0, overflowWrap: 'anywhere' }}>{value}</p>
                            </div>
                        ))}
                    </div>
                </div>

                {/* ── WARRANTY PERIODS & COVERAGE ── */}
                <div style={{ background: '#eef6f6', border: '1px solid #bcdcdc', borderRadius: '3px', padding: '3mm 6mm' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '2mm', marginBottom: '2mm' }}>
                        <div style={{ flex: 1, height: '0.5px', background: '#087474' }} />
                        <span style={{ fontSize: '2.3mm', fontWeight: 900, color: '#065f5b', letterSpacing: '1.5px', textTransform: 'uppercase' }}>تفاصيل وفترات الضمان</span>
                        <div style={{ flex: 1, height: '0.5px', background: '#087474' }} />
                    </div>
                    
                    <div style={{ display: 'flex', justifySelf: 'center', alignSelf: 'center', gap: '4mm', marginBottom: '2mm', margin: '0 auto', width: 'max-content' }}>
                        <div style={{ background: 'white', padding: '1mm 3mm', border: '1px solid #bcdcdc', borderRadius: '3px', fontSize: '2.5mm' }}>
                            <span style={{ color: '#6b7280' }}>تاريخ بداية الضمان: </span>
                            <span style={{ fontWeight: 900, color: '#1b2b5b', fontFamily: 'monospace' }}>{currentWarranty.warrantyStartDate}</span>
                        </div>
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', backgroundColor: 'white', fontSize: '2.5mm' }}>
                        <thead>
                            <tr style={{ backgroundColor: '#eef6f6', color: '#065f5b', fontWeight: 'bold' }}>
                                <th style={{ border: '1px solid #bcdcdc', padding: '1.5mm' }}>نوع التغطية والضمان</th>
                                <th style={{ border: '1px solid #bcdcdc', padding: '1.5mm' }}>مدة الضمان</th>
                            </tr>
                        </thead>
                        <tbody style={{ color: '#374151', fontWeight: 700 }}>
                            <tr>
                                <td style={{ border: '1px solid #bcdcdc', padding: '1.5mm' }}>صيانة دورية</td>
                                <td style={{ border: '1px solid #bcdcdc', padding: '1.5mm', color: '#1b2b5b' }}>{currentWarranty.maintenanceYears ?? currentWarranty.periodYears} سنة — {currentWarranty.warrantyStartDate} إلى {warrantyEnd(currentWarranty.warrantyStartDate, currentWarranty.maintenanceYears ?? currentWarranty.periodYears)}</td>
                            </tr>
                            <tr>
                                <td style={{ border: '1px solid #bcdcdc', padding: '1.5mm' }}>ضمان الماكينة</td>
                                <td style={{ border: '1px solid #bcdcdc', padding: '1.5mm', color: '#1b2b5b' }}>{currentWarranty.machineYears ?? currentWarranty.periodYears} سنة — {currentWarranty.warrantyStartDate} إلى {warrantyEnd(currentWarranty.warrantyStartDate, currentWarranty.machineYears ?? currentWarranty.periodYears)}</td>
                            </tr>
                            <tr>
                                <td style={{ border: '1px solid #bcdcdc', padding: '1.5mm' }}>ضمان التركيبات</td>
                                <td style={{ border: '1px solid #bcdcdc', padding: '1.5mm', color: '#1b2b5b' }}>{currentWarranty.installationYears ?? currentWarranty.periodYears} سنة — {currentWarranty.warrantyStartDate} إلى {warrantyEnd(currentWarranty.warrantyStartDate, currentWarranty.installationYears ?? currentWarranty.periodYears)}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                {/* <div style={{ background: '#eef6f6', border: '1px solid #bcdcdc', borderRadius: '3px', padding: '3mm 6mm' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '2mm', marginBottom: '2mm' }}>
                        <div style={{ flex: 1, height: '0.5px', background: '#087474' }} />
                        <span style={{ fontSize: '2.3mm', fontWeight: 900, color: '#065f5b', letterSpacing: '1.5px', textTransform: 'uppercase' }}>فترة الضمان</span>
                        <div style={{ flex: 1, height: '0.5px', background: '#087474' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '8mm' }}>
                        <div style={{ textAlign: 'center' }}>
                            <p style={{ fontSize: '2.5mm', color: '#6b7280', margin: '0 0 1mm' }}>من تاريخ</p>
                            <p style={{ fontWeight: 900, color: '#1b2b5b', fontSize: '4mm', fontFamily: 'monospace', margin: 0 }}>{currentWarranty.warrantyStartDate}</p>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1mm' }}>
                            <div style={{ width: '15mm', height: '0.5px', background: '#087474' }} />
                            <span style={{ fontSize: '2.8mm', fontWeight: 900, color: '#065f5b', background: 'white', padding: '0.5mm 2mm', border: '1px solid #bcdcdc', borderRadius: '99px' }}>{currentWarranty.periodYears} سنة</span>
                            <div style={{ width: '15mm', height: '0.5px', background: '#087474' }} />
                        </div>
                        <div style={{ textAlign: 'center' }}>
                            <p style={{ fontSize: '2.5mm', color: '#6b7280', margin: '0 0 1mm' }}>إلى تاريخ</p>
                            <p style={{ fontWeight: 900, color: '#1b2b5b', fontSize: '4mm', fontFamily: 'monospace', margin: 0 }}>{currentWarranty.warrantyEndDate}</p>
                        </div>
                    </div>
                </div> */}

                {/* ── TERMS ── */}
                <div className="warranty-terms" style={{ flex: 1, minHeight: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '2mm', marginBottom: '2mm' }}>
                        <div style={{ flex: 1, height: '0.5px', background: '#d1d5db' }} />
                        <span style={{ fontSize: '2.3mm', fontWeight: 900, color: '#6b7280', letterSpacing: '1.5px', textTransform: 'uppercase' }}>الشروط والأحكام</span>
                        <div style={{ flex: 1, height: '0.5px', background: '#d1d5db' }} />
                    </div>
                    <p style={{ fontSize: '2.8mm', color: '#4b5563', lineHeight: 1.7, textAlign: 'justify', margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', orphans: 3, widows: 3 }}>{currentWarranty.notes}</p>
                </div>

                {/* ── SIGNATURES ── */}
                <div className="warranty-signatures" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '4mm', borderTop: '1px solid #e5e7eb', paddingTop: '3mm' }}>
                    <div style={{ textAlign: 'center' }}>
                        <div style={{ height: '12mm' }} />
                        <div style={{ borderBottom: '2px solid #374151', width: '32mm', margin: '0 auto' }} />
                        <p style={{ fontSize: '2.5mm', color: '#4b5563', fontWeight: 700,
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact', margin: '1.5mm 0 0' }}>إدارة الصيانة والضمان</p>
                    </div>
                    <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                        {config.stamp
                            ? <img src={config.stamp} alt="Stamp" style={{ height: '28mm', maxWidth: '100%', objectFit: 'contain', opacity: 0.9, transform: 'rotate(-5deg)', mixBlendMode: 'multiply' }} />
                            : null
                        }
                    </div>
                    <div style={{ textAlign: 'center' }}>
                        <div style={{ height: '12mm' }} />
                        <div style={{ borderBottom: '2px solid #374151', width: '32mm', margin: '0 auto' }} />
                        <p style={{ fontSize: '2.5mm', color: '#4b5563', fontWeight: 700,
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact', margin: '1.5mm 0 0' }}>المدير العام</p>
                    </div>
                </div>
            </div>

            {/* ── FOOTER BAR ── */}
            <div style={{
                background: '#eef6f6',
                borderTop: '2px solid #087474',
                color: '#1b2b5b',
                fontWeight: 700,
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact',
                display: 'flex',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '1mm 4mm',
                padding: '2mm 4mm',
                fontSize: '2.5mm',
                flexShrink: 0,
                marginTop: '3mm',
            }}>
                <span dir="ltr" style={{ overflowWrap: 'anywhere', textAlign: 'center', width: '100%' }}>{[config.website, config.contactPhone, config.contactEmail].filter(Boolean).join(' | ')}</span>
            </div>
        </div>
    );
};
