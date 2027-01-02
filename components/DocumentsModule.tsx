
import React, { useState, useEffect, useMemo } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { FileText, Upload, Trash2, Download, Eye, Search, Plus, FileCheck, CheckCircle2, XCircle, Printer, X } from 'lucide-react';
import { CompanyDocument, DocumentCategory, CompanyConfig } from '../types';
import { useData } from '../contexts/DataContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { Modal, Field } from './ui.tsx';
import { useConfirm } from './AppFeedback.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { isDisplayableAssetUrl } from '../lib/companyAssets.mjs';
import { supabase } from '../services/supabaseClient.ts';
import { cloudService } from '../services/cloudService.ts';
import { VoucherStats, VoucherBadge, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

const CATEGORIES: { id: DocumentCategory; label: string; color: string }[] = [
    { id: 'gov', label: 'حكومية وتراخيص', color: 'bg-[#e0f2f1] text-brand-teal-dark' },
    { id: 'contract', label: 'عقود واتفاقيات', color: 'bg-slate-100 text-slate-700' },
    { id: 'employee', label: 'وثائق موظفين', color: 'bg-green-100 text-green-800' },
    { id: 'project', label: 'مستندات مشاريع', color: 'bg-amber-100 text-amber-800' },
    { id: 'other', label: 'أخرى', color: 'bg-slate-100 text-slate-700' },
];

const INITIAL_CONFIG: CompanyConfig = {
  taxNumber: '',
    logo: null, stamp: null, headerTitle: 'جيلكو للمصاعد', headerSubtitle: '', footerText: '', contactPhone: '', contactEmail: '', bankAccounts: []
};

export const DocumentsModule: React.FC = () => {
    const confirmAction = useConfirm();
    const { config: globalConfig } = useData();
    const { documents, saveProjectRecord, deleteProjectRecord } = useProject();
    const { currentUser } = useAuth();
    // Server write policy: admin/manager/accountant. Others are read-only
    // here even when they may view documents.
    const canWriteDocuments = ['admin', 'manager', 'accountant'].includes(currentUser?.role || '');

    const [viewMode, setViewMode] = useState<'list' | 'upload' | 'report'>('list');
    const [filterCategory, setFilterCategory] = useState<DocumentCategory | 'all'>('all');
    const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'expiring' | 'expired' | 'permanent'>('all');
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const debouncedSearch = useDebouncedValue(searchTerm);
    const { page: listPage, setPage: setListPage } = useListPage([debouncedSearch]);
    const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);

    // Form State
    const [newDoc, setNewDoc] = useState<Partial<CompanyDocument>>({ category: 'gov' });
    // The picked file itself; it uploads to the private app-files
    // bucket on save (company folder, signed URLs for preview).
    // Base64-in-record capped documents at 2MB and bloated sync.
    const [pendingFile, setPendingFile] = useState<File | null>(null);

    // Preview State
    const [previewDoc, setPreviewDoc] = useState<CompanyDocument | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);

    // Load Config: only the resolved global config. The raw
    // localStorage cache may hold a `storage:` ref or an expired
    // signed URL, neither of which an <img> can load; DataContext
    // resolves/sanitizes the config before sharing it.
    useEffect(() => {
        if (globalConfig) setConfig(globalConfig);
    }, [globalConfig]);

    // Handle Blob URL generation for preview to fix "Not Showing" issues with Data URIs
    useEffect(() => {
        if (previewDoc && previewDoc.fileUrl) {
            try {
                // If it's a data URL, convert to Blob for better iframe compatibility
                if (previewDoc.fileUrl.startsWith('data:')) {
                    const byteString = atob(previewDoc.fileUrl.split(',')[1]);
                    const mimeString = previewDoc.fileUrl.split(',')[0].split(':')[1].split(';')[0];
                    const ab = new ArrayBuffer(byteString.length);
                    const ia = new Uint8Array(ab);
                    for (let i = 0; i < byteString.length; i++) {
                        ia[i] = byteString.charCodeAt(i);
                    }
                    const blob = new Blob([ab], { type: mimeString });
                    const url = URL.createObjectURL(blob);
                    setPreviewUrl(url);
                    return () => URL.revokeObjectURL(url);
                } else if (previewDoc.fileUrl.startsWith('storage:app-files/')) {
                    const path = previewDoc.fileUrl.slice('storage:app-files/'.length);
                    let alive = true;
                    supabase.storage.from('app-files').createSignedUrl(path, 3600)
                        .then(({ data, error }) => { if (alive) setPreviewUrl(error ? null : data?.signedUrl || null); });
                    return () => { alive = false; };
                } else {
                    setPreviewUrl(previewDoc.fileUrl);
                }
            } catch (e) {
                console.error("Preview generation error:", e);
                setPreviewUrl(previewDoc.fileUrl);
            }
        } else {
            setPreviewUrl(null);
        }
    }, [previewDoc]);

    // Helpers
    const getDaysRemaining = (expiryDate?: string) => {
        if (!expiryDate) return null;
        const today = new Date();
        const expiry = new Date(expiryDate);
        if (!Number.isFinite(expiry.getTime())) return null;
        const diffTime = expiry.getTime() - today.getTime();
        return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    };


    const getStatusLabel = (expiryDate?: string) => {
        if (!expiryDate) return 'دائم';
        if (getDaysRemaining(expiryDate) === null) return 'تاريخ غير صالح';
        const days = getDaysRemaining(expiryDate);
        if (days === null) return '-';
        if (days < 0) return 'منتهي الصلاحية';
        if (days < 30) return `ينتهي خلال ${days} يوم`;
        return `ساري (${days} يوم)`;
    };

    // Actions
    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        // app-files bucket: 10MB, pdf/png/jpeg/webp only.
        if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
            setSaveError('نوع الملف غير مدعوم؛ اختر PDF أو صورة PNG/JPG/WebP.');
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            setSaveError('حجم الملف كبير جداً؛ الحد الأقصى 10 ميجابايت.');
            return;
        }
        setSaveError('');
        setPendingFile(file);
        setNewDoc(prev => ({
            ...prev,
            fileName: file.name,
            fileType: file.type.includes('image') ? 'image' : 'pdf',
            fileUrl: '',
        }));
    };

    const saveDocument = async () => {
        if (saving) return;
        if (!newDoc.title?.trim() || (!pendingFile && !newDoc.fileUrl)) { setSaveError('الرجاء إدخال عنوان الوثيقة واختيار ملف أولاً.'); return; }
        if (newDoc.issueDate && newDoc.expiryDate && newDoc.expiryDate < newDoc.issueDate) { setSaveError('تاريخ الانتهاء يجب أن يكون بعد تاريخ الإصدار.'); return; }
        setSaving(true); setSaveError('');
        try {
            let fileUrl = newDoc.fileUrl || '';
            if (pendingFile) {
                const companyId = await cloudService.getCurrentCompanyId();
                const ext = pendingFile.name.split('.').pop()?.toLowerCase() || 'pdf';
                const path = `${companyId}/documents/${crypto.randomUUID()}.${ext}`;
                const { error: uploadError } = await supabase.storage
                    .from('app-files')
                    .upload(path, pendingFile, { upsert: false, contentType: pendingFile.type });
                if (uploadError) { setSaveError(`تعذر رفع الملف إلى التخزين: ${uploadError.message}`); return; }
                fileUrl = `storage:app-files/${path}`;
            }
            const doc: CompanyDocument = {
                id: `DOC-${Date.now()}`, title: newDoc.title.trim(), category: newDoc.category as DocumentCategory,
                issueDate: newDoc.issueDate, expiryDate: newDoc.expiryDate, referenceNumber: newDoc.referenceNumber?.trim(),
                fileUrl, fileName: newDoc.fileName || 'file', fileType: newDoc.fileType || 'pdf',
                notes: newDoc.notes, createdAt: new Date().toISOString()
            };
            const saved = await saveProjectRecord('jilco_documents', doc.id, doc);
            if (!saved) { setSaveError('رُفع الملف لكن تعذر حفظ سجل الوثيقة في السحابة. بقيت البيانات كما هي؛ أعد المحاولة.'); return; }
            setPendingFile(null);
            setNewDoc({ category: 'gov' }); setViewMode('list');
        } catch { setSaveError('تعذر حفظ الوثيقة. بقيت البيانات والملف كما هما؛ أعد المحاولة.'); }
        finally { setSaving(false); }
    };

    const deleteDocument = async (id: string) => {
        if (!canWriteDocuments) return;
        if (await confirmAction({ title: 'حذف الوثيقة', message: 'ستُحذف هذه الوثيقة من مستندات الشركة.', confirmLabel: 'حذف الوثيقة', danger: true })) {
            const deleted = await deleteProjectRecord('jilco_documents', id);
            if (!deleted) alert('تعذر حذف الوثيقة في السحابة؛ لم تُحذف. تحقق من الاتصال والصلاحية ثم أعد المحاولة.');
        }
    };

    const handleDownload = async (doc: CompanyDocument) => {
        let href = doc.fileUrl;
        if (href.startsWith('storage:app-files/')) {
            const { data, error } = await supabase.storage.from('app-files')
                .createSignedUrl(href.slice('storage:app-files/'.length), 3600);
            if (error || !data?.signedUrl) { alert('تعذر تجهيز رابط تحميل الملف؛ تحقق من الصلاحية ثم أعد المحاولة.'); return; }
            href = data.signedUrl;
        }
        const link = document.createElement('a');
        link.href = href;
        link.download = doc.fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };


    const filteredDocuments = useMemo(() => {
        return documents.filter(d => {
            const matchesSearch = d.title.toLowerCase().includes(debouncedSearch.toLowerCase()) || d.referenceNumber?.includes(debouncedSearch);
            const matchesCat = filterCategory === 'all' || d.category === filterCategory;
            const days = getDaysRemaining(d.expiryDate);
            const matchesStatus = statusFilter === 'all'
                || (statusFilter === 'permanent' && !d.expiryDate)
                || (statusFilter === 'expired' && days !== null && days < 0)
                || (statusFilter === 'expiring' && days !== null && days >= 0 && days <= 30)
                || (statusFilter === 'valid' && days !== null && days > 30);
            return matchesSearch && matchesCat && matchesStatus;
        });
    }, [documents, debouncedSearch, filterCategory, statusFilter]);

    const stats = useMemo(() => {
        const total = documents.length;
        const expired = documents.filter(d => d.expiryDate && getDaysRemaining(d.expiryDate)! < 0).length;
        const expiringSoon = documents.filter(d => {
            const days = getDaysRemaining(d.expiryDate);
            return days !== null && days >= 0 && days <= 30;
        }).length;
        const valid = documents.filter(d => { const days = getDaysRemaining(d.expiryDate); return days !== null && days > 30; }).length;
        return { total, expired, expiringSoon, valid };
    }, [documents]);

    // --- Renderers ---
    const statusBadge = (doc: CompanyDocument) => {
        const days = getDaysRemaining(doc.expiryDate);
        const tone = !doc.expiryDate ? 'neutral' : days === null ? 'draft' : days < 0 ? 'out' : days <= 30 ? 'draft' : 'ok';
        return <VoucherBadge tone={tone as any}>{getStatusLabel(doc.expiryDate)}</VoucherBadge>;
    };
    const docActions = (doc: CompanyDocument) => (
        <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setPreviewDoc(doc)} className={voucherBtnClass}><Eye size={15} /> معاينة</button>
            <button type="button" onClick={() => handleDownload(doc)} className={voucherBtnClass}><Download size={15} /> تحميل</button>
            {canWriteDocuments && <button type="button" title="حذف الوثيقة" aria-label={`حذف ${doc.title}`} onClick={() => deleteDocument(doc.id)} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 sm:min-h-8"><Trash2 size={15} /> حذف</button>}
        </div>
    );

    const renderPreviewModal = () => {
        if (!previewDoc || !previewUrl) return null;
        return (
            <Modal title={previewDoc.title} onClose={() => setPreviewDoc(null)} wide>
                <div className="mb-3 flex justify-end">
                    <a href={previewUrl || undefined} download={previewDoc.fileName} className={voucherBtnPrimaryClass}><Download size={15} /> تحميل الملف</a>
                </div>
                <div className="flex items-center justify-center overflow-auto bg-brand-surface p-3">
                    {previewDoc.fileType === 'image'
                        ? <img src={previewUrl} alt={previewDoc.title} className="max-h-[70dvh] max-w-full rounded border border-slate-300 object-contain" />
                        : <iframe src={previewUrl} className="h-[70dvh] w-full rounded border border-slate-300 bg-white" title={previewDoc.title} />}
                </div>
            </Modal>
        );
    };

    const renderUploadForm = () => (
        <div role="dialog" aria-modal="true" aria-label="إضافة وثيقة جديدة" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 print:hidden">
            <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-2xl flex-col rounded-md border border-slate-300 bg-white">
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 className="flex items-center gap-2 text-[15px] font-black text-brand-navy"><Upload size={17} className="text-brand-teal" /> إضافة وثيقة جديدة</h3>
                    <div className="flex gap-1.5">
                        <button type="button" disabled={saving} onClick={saveDocument} className={voucherBtnPrimaryClass}><CheckCircle2 size={15} /> {saving ? 'جارٍ الحفظ…' : 'حفظ الوثيقة'}</button>
                        <button type="button" title="إغلاق" aria-label="إغلاق" disabled={saving} onClick={() => setViewMode('list')} className={voucherBtnClass}><X size={16} /></button>
                    </div>
                </div>
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                    {saveError && <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">{saveError}</p>}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                            <label className={voucherLabelClass}>عنوان الوثيقة <span className="text-red-600">*</span></label>
                            <input type="text" value={newDoc.title || ''} onChange={e => setNewDoc({ ...newDoc, title: e.target.value })} className={voucherInputClass} placeholder="مثال: السجل التجاري" />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>التصنيف</label>
                            <select title="التصنيف" value={newDoc.category} onChange={e => setNewDoc({ ...newDoc, category: e.target.value as DocumentCategory })} className={voucherInputClass}>
                                {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className={voucherLabelClass}>رقم المرجع (اختياري)</label>
                            <input type="text" value={newDoc.referenceNumber || ''} onChange={e => setNewDoc({ ...newDoc, referenceNumber: e.target.value })} className={voucherInputClass} placeholder="رقم الرخصة / العقد" />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>تاريخ الإصدار</label>
                            <input title="تاريخ الإصدار" type="date" value={newDoc.issueDate || ''} onChange={e => setNewDoc({ ...newDoc, issueDate: e.target.value })} className={voucherInputClass} />
                        </div>
                        <div>
                            <label className={voucherLabelClass}>تاريخ الانتهاء (للتنبيهات)</label>
                            <input title="تاريخ الانتهاء" type="date" value={newDoc.expiryDate || ''} onChange={e => setNewDoc({ ...newDoc, expiryDate: e.target.value })} className={voucherInputClass} />
                        </div>
                    </div>
                    <div className="rounded-md border border-dashed border-slate-400 p-4 text-center">
                        {newDoc.fileName ? (
                            <div className="flex flex-wrap items-center justify-center gap-2 font-black text-emerald-800">
                                <FileCheck size={20} /><span className="break-all">{newDoc.fileName}</span>
                                <button type="button" onClick={() => { setPendingFile(null); setNewDoc({ ...newDoc, fileUrl: '', fileName: '' }); }} className="text-xs font-extrabold text-red-700 underline">إزالة</button>
                            </div>
                        ) : (
                            <label className="block cursor-pointer">
                                <Upload size={26} className="mx-auto mb-1 text-slate-400" />
                                <span className="font-black text-slate-700">اضغط لرفع الملف (PDF أو صورة) <span className="text-red-600">*</span></span>
                                <p className="mt-0.5 text-[11px] font-bold text-slate-500">الحد الأقصى 2 ميجابايت</p>
                                <input type="file" className="hidden" accept=".pdf,image/png,image/jpeg,image/webp" onChange={handleFileUpload} />
                            </label>
                        )}
                    </div>
                    <div>
                        <label className={voucherLabelClass}>ملاحظات</label>
                        <textarea value={newDoc.notes || ''} onChange={e => setNewDoc({ ...newDoc, notes: e.target.value })} className={`${voucherInputClass} h-20 resize-none`} placeholder="أي تفاصيل إضافية..." />
                    </div>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-300 bg-slate-50 px-3 py-2">
                    <button type="button" disabled={saving} onClick={() => setViewMode('list')} className={voucherBtnClass}>إلغاء</button>
                    <button type="button" disabled={saving} onClick={saveDocument} className={voucherBtnPrimaryClass}><CheckCircle2 size={15} /> {saving ? 'جارٍ الحفظ…' : 'حفظ الوثيقة'}</button>
                </div>
            </div>
        </div>
    );

    const renderReportView = () => (
        <div className="fixed inset-0 z-[150] overflow-y-auto bg-brand-surface p-3 print:static print:overflow-visible print:bg-white print:p-0">
            <div className="no-print mx-auto mb-3 flex max-w-[860px] flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-black text-brand-navy">سجل الوثائق — {filteredDocuments.length} وثيقة حسب التصفية الحالية</h2>
                <div className="flex gap-1.5">
                    <button type="button" onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}><Printer size={15} /> طباعة السجل</button>
                    <button type="button" onClick={() => setViewMode('list')} className={voucherBtnClass}><XCircle size={15} /> إغلاق</button>
                </div>
            </div>
            <div id="printable-area" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-documents-register relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
                <header className="flex flex-wrap items-center justify-between gap-3 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
                    <div className="flex items-center gap-3">
                        {isDisplayableAssetUrl(config.logo) && <img key={config.logo as string} src={config.logo as string} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1" onError={e => { e.currentTarget.style.display = 'none'; }} />}
                        <div>
                            <b className="text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
                            <div className="text-[11px] font-bold text-brand-navy-soft">JEELCO Elevators — سجل الوثائق والمستندات</div>
                        </div>
                    </div>
                    <div className="text-left text-[11px] font-bold text-brand-navy-soft">تاريخ الطباعة<br /><b className="text-[13px] text-white">{new Date().toLocaleDateString('ar-SA')}</b></div>
                </header>
                <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">سجل الوثائق</h2></div>
                <p className="mb-3 text-center font-extrabold text-slate-600">{filteredDocuments.length} وثيقة{filterCategory !== 'all' ? ` — ${CATEGORIES.find(c => c.id === filterCategory)?.label}` : ''}</p>
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] border-collapse print:min-w-0 print:table-fixed">
                        <colgroup><col className="w-[6%]" /><col className="w-[38%]" /><col className="w-[16%]" /><col className="w-[16%]" /><col className="w-[12%]" /><col className="w-[12%]" /></colgroup>
                        <thead><tr>
                            <th className={voucherThClass}>#</th><th className={voucherThClass}>عنوان الوثيقة</th><th className={voucherThClass}>التصنيف</th>
                            <th className={voucherThClass}>رقم المرجع</th><th className={voucherThClass}>الانتهاء</th><th className={voucherThClass}>الحالة</th>
                        </tr></thead>
                        <tbody>
                            {filteredDocuments.map((doc, idx) => (
                                <tr key={doc.id}>
                                    <td className={voucherTdClass}>{idx + 1}</td>
                                    <td className={`${voucherTdClass} whitespace-normal break-words font-bold`}>{doc.title}</td>
                                    <td className={`${voucherTdClass} print:whitespace-normal`}>{CATEGORIES.find(c => c.id === doc.category)?.label || '—'}</td>
                                    <td className={`${voucherTdClass} tabular-nums print:whitespace-normal print:break-all`}>{doc.referenceNumber || '—'}</td>
                                    <td className={`${voucherTdClass} tabular-nums print:whitespace-normal`}>{doc.expiryDate || 'دائم'}</td>
                                    <td className={`${voucherTdClass} print:whitespace-normal`}>{statusBadge(doc)}</td>
                                </tr>
                            ))}
                            {filteredDocuments.length === 0 && <tr><td colSpan={6} className="border-b border-slate-200 px-2 py-6 text-center font-bold text-slate-500">لا توجد وثائق مطابقة للتصفية.</td></tr>}
                        </tbody>
                    </table>
                </div>
                <div className="jf-keep mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500">
                    <span>{config.footerText}</span>
                    <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
                </div>
            </div>
        </div>
    );

    return (
        <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
            {/* Print anchor: the register overlay sits above the list; without
                this the list's hidden flow emits a blank first page. */}
            <style>{`@media print{body:has(.jf-documents-register) #root *:not(:has(.jf-documents-register)):not(.jf-documents-register):not(.jf-documents-register *){display:none!important}}`}</style>
            <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><FileText size={17} className="text-brand-teal" /> الوثائق والمستندات</h1>
                <div className="relative order-first w-full sm:order-none sm:max-w-[420px] sm:flex-1">
                    <Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input type="search" aria-label="بحث باسم الوثيقة أو المرجع" placeholder="بحث باسم الوثيقة أو رقم المرجع…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={`${voucherInputClass} pe-8`} />
                </div>
                <div className="ms-auto flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => setViewMode('report')} className={voucherBtnClass}><Printer size={15} /> طباعة سجل</button>
                    {canWriteDocuments && <button type="button" onClick={() => { setPendingFile(null); setNewDoc({ category: 'gov' }); setSaveError(''); setViewMode('upload'); }} className={voucherBtnPrimaryClass}><Plus size={15} /> إضافة وثيقة</button>}
                </div>
            </header>
            <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
                <VoucherStats items={[
                    { label: 'إجمالي الوثائق', value: String(stats.total), tone: 'navy' },
                    { label: 'سارية (أكثر من 30 يومًا)', value: String(stats.valid), tone: 'teal' },
                    { label: 'تنتهي خلال 30 يومًا', value: String(stats.expiringSoon) },
                    { label: 'منتهية الصلاحية', value: String(stats.expired), tone: 'red' },
                ]} />
                <section className="rounded-md border border-slate-300 bg-white p-3">
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        <Field label="التصنيف">{id => (
                            <select id={id} title="تصفية بالتصنيف" value={filterCategory} onChange={e => setFilterCategory(e.target.value as any)} className={voucherInputClass}>
                                <option value="all">جميع التصنيفات</option>
                                {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                            </select>)}</Field>
                        <Field label="حالة الصلاحية">{id => (
                            <select id={id} title="تصفية بحالة الصلاحية" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)} className={voucherInputClass}>
                                <option value="all">كل الحالات</option><option value="valid">سارية</option><option value="expiring">تنتهي قريبًا</option>
                                <option value="expired">منتهية</option><option value="permanent">دائمة</option>
                            </select>)}</Field>
                        <div className="flex items-end"><button type="button" onClick={() => { setSearchTerm(''); setFilterCategory('all'); setStatusFilter('all'); }} className={voucherBtnClass}>إعادة ضبط التصفية</button></div>
                        <p aria-live="polite" className="flex items-end pb-1 text-xs font-extrabold text-slate-500">{filteredDocuments.length} من {documents.length} وثيقة</p>
                    </div>
                </section>
                <section className="overflow-hidden rounded-md border border-slate-300 bg-white">
                    <div className="hidden overflow-x-auto md:block">
                        <table className="w-full min-w-[820px] border-collapse">
                            <thead><tr>
                                <th className={voucherThClass}>الوثيقة</th><th className={voucherThClass}>التصنيف</th><th className={voucherThClass}>رقم المرجع</th>
                                <th className={voucherThClass}>الإصدار</th><th className={voucherThClass}>الانتهاء</th><th className={voucherThClass}>الحالة</th><th className={voucherThClass}>إجراء</th>
                            </tr></thead>
                            <tbody>
                                {pageSlice(filteredDocuments, listPage).map(doc => (
                                    <tr key={doc.id} className="hover:bg-slate-50">
                                        <td className={`${voucherTdClass} whitespace-normal`}><b className="break-words text-brand-navy">{doc.title}</b>{doc.notes && <span className="block text-xs font-bold text-slate-500">{doc.notes}</span>}</td>
                                        <td className={voucherTdClass}>{CATEGORIES.find(c => c.id === doc.category)?.label || '—'}</td>
                                        <td className={`${voucherTdClass} tabular-nums`}>{doc.referenceNumber || '—'}</td>
                                        <td className={`${voucherTdClass} tabular-nums`}>{doc.issueDate || '—'}</td>
                                        <td className={`${voucherTdClass} tabular-nums`}>{doc.expiryDate || 'دائم'}</td>
                                        <td className={voucherTdClass}>{statusBadge(doc)}</td>
                                        <td className={`${voucherTdClass} whitespace-normal`}>{docActions(doc)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <div className="divide-y divide-slate-200 md:hidden">
                        {pageSlice(filteredDocuments, listPage).map(doc => (
                            <article key={doc.id} className="space-y-2 p-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <b className="min-w-0 break-words text-brand-navy">{doc.title}</b>{statusBadge(doc)}
                                </div>
                                <p className="text-xs font-bold text-slate-500">{CATEGORIES.find(c => c.id === doc.category)?.label || '—'}{doc.referenceNumber ? ` · مرجع ${doc.referenceNumber}` : ''}{doc.expiryDate ? ` · ينتهي ${doc.expiryDate}` : ' · دائم'}</p>
                                {docActions(doc)}
                            </article>
                        ))}
                    </div>
                    <ListPager total={filteredDocuments.length} page={listPage} onPage={setListPage} />
                    {filteredDocuments.length === 0 && (
                        <div className="px-3 py-10 text-center">
                            <FileText size={30} className="mx-auto mb-2 text-slate-300" />
                            <p className="font-black text-slate-600">{documents.length ? 'لا توجد وثائق مطابقة للبحث أو التصفية.' : 'لا توجد وثائق مضافة بعد.'}</p>
                            <p className="mt-1 text-xs font-bold text-slate-500">{documents.length ? 'غيّر البحث أو أعد ضبط التصفية.' : 'ابدأ بإضافة وثائق الشركة من زر «إضافة وثيقة».'}</p>
                        </div>
                    )}
                </section>
            </div>
            <nav aria-label="تنقل الوثائق" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                <span aria-current="page" className="flex-1 bg-brand-teal/40 px-1 py-3 text-center text-xs font-extrabold text-white">الوثائق</span>
                {canWriteDocuments && <button type="button" onClick={() => { setNewDoc({ category: 'gov' }); setSaveError(''); setViewMode('upload'); }} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale">إضافة وثيقة</button>}
                <button type="button" onClick={() => setViewMode('report')} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale">طباعة سجل</button>
            </nav>
            {viewMode === 'upload' && renderUploadForm()}
            {viewMode === 'report' && renderReportView()}
            {renderPreviewModal()}
        </div>
    );
};
