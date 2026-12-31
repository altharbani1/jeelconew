
import React, { useState, useEffect, useMemo } from 'react';
import { FileText, Upload, Trash2, Download, Eye, Search, Plus, FileCheck, CheckCircle2, XCircle, Printer, X } from 'lucide-react';
import { CompanyDocument, DocumentCategory, CompanyConfig } from '../types';
import { useData } from '../contexts/DataContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { VoucherStats, VoucherBadge, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

const CATEGORIES: { id: DocumentCategory; label: string; color: string }[] = [
    { id: 'gov', label: 'حكومية وتراخيص', color: 'bg-[#e0f2f1] text-[#065f5b]' },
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
    const { config: globalConfig } = useData();
    const { documents, saveProjectRecord, deleteProjectRecord } = useProject();

    const [viewMode, setViewMode] = useState<'list' | 'upload' | 'report'>('list');
    const [filterCategory, setFilterCategory] = useState<DocumentCategory | 'all'>('all');
    const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'expiring' | 'expired' | 'permanent'>('all');
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);

    // Form State
    const [newDoc, setNewDoc] = useState<Partial<CompanyDocument>>({ category: 'gov' });

    // Preview State
    const [previewDoc, setPreviewDoc] = useState<CompanyDocument | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);

    // Load Config
    useEffect(() => {
        if (globalConfig) {
            setConfig(globalConfig);
        } else {
            const savedConfig = localStorage.getItem('jilco_quote_data');
            if (savedConfig) {
                try {
                    const parsed = JSON.parse(savedConfig);
                    if (parsed.config) setConfig(parsed.config);
                } catch (e) { }
            }
        }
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
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];

            // Size Check (Limit to 2MB for localStorage safety to prevent crash)
            if (file.size > 2 * 1024 * 1024) {
                alert("حجم الملف كبير جداً. يرجى اختيار ملف أصغر من 2 ميجابايت لتجنب امتلاء الذاكرة.");
                return;
            }

            const reader = new FileReader();
            reader.onload = (ev) => {
                if (ev.target?.result) {
                    setNewDoc({
                        ...newDoc,
                        fileName: file.name,
                        fileType: file.type.includes('image') ? 'image' : 'pdf',
                        fileUrl: ev.target.result as string
                    });
                }
            };
            reader.readAsDataURL(file);
        }
    };

    const saveDocument = async () => {
        if (saving) return;
        if (!newDoc.title?.trim() || !newDoc.fileUrl) { setSaveError('الرجاء إدخال عنوان الوثيقة ورفع الملف.'); return; }
        if (newDoc.issueDate && newDoc.expiryDate && newDoc.expiryDate < newDoc.issueDate) { setSaveError('تاريخ الانتهاء يجب أن يكون بعد تاريخ الإصدار.'); return; }
        const doc: CompanyDocument = {
            id: `DOC-${Date.now()}`, title: newDoc.title.trim(), category: newDoc.category as DocumentCategory,
            issueDate: newDoc.issueDate, expiryDate: newDoc.expiryDate, referenceNumber: newDoc.referenceNumber?.trim(),
            fileUrl: newDoc.fileUrl, fileName: newDoc.fileName || 'file', fileType: newDoc.fileType || 'pdf',
            notes: newDoc.notes, createdAt: new Date().toISOString()
        };
        setSaving(true); setSaveError('');
        try {
            await saveProjectRecord('jilco_documents', doc.id, doc);
            setNewDoc({ category: 'gov' }); setViewMode('list');
        } catch { setSaveError('تعذر حفظ الوثيقة. بقيت البيانات والملف كما هما؛ أعد المحاولة.'); }
        finally { setSaving(false); }
    };

    const deleteDocument = async (id: string) => {
        if (window.confirm('هل أنت متأكد من حذف هذه الوثيقة؟')) {
            await deleteProjectRecord('jilco_documents', id);
        }
    };

    const handleDownload = (doc: CompanyDocument) => {
        const link = document.createElement('a');
        link.href = doc.fileUrl;
        link.download = doc.fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };


    const filteredDocuments = useMemo(() => {
        return documents.filter(d => {
            const matchesSearch = d.title.toLowerCase().includes(searchTerm.toLowerCase()) || d.referenceNumber?.includes(searchTerm);
            const matchesCat = filterCategory === 'all' || d.category === filterCategory;
            const days = getDaysRemaining(d.expiryDate);
            const matchesStatus = statusFilter === 'all'
                || (statusFilter === 'permanent' && !d.expiryDate)
                || (statusFilter === 'expired' && days !== null && days < 0)
                || (statusFilter === 'expiring' && days !== null && days >= 0 && days <= 30)
                || (statusFilter === 'valid' && days !== null && days > 30);
            return matchesSearch && matchesCat && matchesStatus;
        });
    }, [documents, searchTerm, filterCategory, statusFilter]);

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
            <button type="button" title="حذف الوثيقة" aria-label={`حذف ${doc.title}`} onClick={() => deleteDocument(doc.id)} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 sm:min-h-8"><Trash2 size={15} /> حذف</button>
        </div>
    );

    const renderPreviewModal = () => {
        if (!previewDoc || !previewUrl) return null;
        return (
            <div role="dialog" aria-modal="true" aria-label={previewDoc.title} className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-2 sm:p-4 print:hidden">
                <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-4xl flex-col rounded-md border border-slate-300 bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-3 py-2">
                        <h3 className="flex min-w-0 items-center gap-2 text-[15px] font-black text-[#1b2b5b]"><FileText size={17} className="shrink-0 text-[#087474]" /><span className="break-words">{previewDoc.title}</span></h3>
                        <div className="flex gap-1.5">
                            <a href={previewDoc.fileUrl} download={previewDoc.fileName} className={voucherBtnPrimaryClass}><Download size={15} /> تحميل الملف</a>
                            <button type="button" title="إغلاق" aria-label="إغلاق المعاينة" onClick={() => setPreviewDoc(null)} className={voucherBtnClass}><X size={16} /></button>
                        </div>
                    </div>
                    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[#eef1f3] p-3">
                        {previewDoc.fileType === 'image'
                            ? <img src={previewUrl} alt={previewDoc.title} className="max-h-full max-w-full rounded border border-slate-300 object-contain" />
                            : <iframe src={previewUrl} className="h-[70dvh] w-full rounded border border-slate-300 bg-white" title={previewDoc.title} />}
                    </div>
                </div>
            </div>
        );
    };

    const renderUploadForm = () => (
        <div role="dialog" aria-modal="true" aria-label="إضافة وثيقة جديدة" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 print:hidden">
            <div className="flex max-h-[calc(100dvh-1rem)] w-full max-w-2xl flex-col rounded-md border border-slate-300 bg-white">
                <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 className="flex items-center gap-2 text-[15px] font-black text-[#1b2b5b]"><Upload size={17} className="text-[#087474]" /> إضافة وثيقة جديدة</h3>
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
                                <button type="button" onClick={() => setNewDoc({ ...newDoc, fileUrl: '', fileName: '' })} className="text-xs font-extrabold text-red-700 underline">إزالة</button>
                            </div>
                        ) : (
                            <label className="block cursor-pointer">
                                <Upload size={26} className="mx-auto mb-1 text-slate-400" />
                                <span className="font-black text-slate-700">اضغط لرفع الملف (PDF أو صورة) <span className="text-red-600">*</span></span>
                                <p className="mt-0.5 text-[11px] font-bold text-slate-500">الحد الأقصى 2 ميجابايت</p>
                                <input type="file" className="hidden" accept="image/*,.pdf" onChange={handleFileUpload} />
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
        <div className="fixed inset-0 z-[150] overflow-y-auto bg-[#eef1f3] p-3 print:static print:overflow-visible print:bg-white print:p-0">
            <div className="no-print mx-auto mb-3 flex max-w-[860px] flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-black text-[#1b2b5b]">سجل الوثائق — {filteredDocuments.length} وثيقة حسب التصفية الحالية</h2>
                <div className="flex gap-1.5">
                    <button type="button" onClick={() => window.print()} className={voucherBtnNavyClass}><Printer size={15} /> طباعة السجل</button>
                    <button type="button" onClick={() => setViewMode('list')} className={voucherBtnClass}><XCircle size={15} /> إغلاق</button>
                </div>
            </div>
            <div id="printable-area" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-documents-register relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-[#14202e] print:max-w-none print:border-0 print:p-0">
                <header className="flex flex-wrap items-center justify-between gap-3 rounded border-b-[3px] border-[#087474] bg-[#1b2b5b] px-3.5 py-2.5 text-white">
                    <div className="flex items-center gap-3">
                        {config.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1" />}
                        <div>
                            <b className="text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
                            <div className="text-[11px] font-bold text-[#b9c6e4]">JEELCO Elevators — سجل الوثائق والمستندات</div>
                        </div>
                    </div>
                    <div className="text-left text-[11px] font-bold text-[#b9c6e4]">تاريخ الطباعة<br /><b className="text-[13px] text-white">{new Date().toLocaleDateString('ar-SA')}</b></div>
                </header>
                <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-[#1b2b5b]">سجل الوثائق</h2></div>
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
        <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-[#eef1f3] text-[13px] text-[#14202e] print:overflow-visible print:bg-white">
            {/* Print anchor: the register overlay sits above the list; without
                this the list's hidden flow emits a blank first page. */}
            <style>{`@media print{body:has(.jf-documents-register) #root *:not(:has(.jf-documents-register)):not(.jf-documents-register):not(.jf-documents-register *){display:none!important}}`}</style>
            <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-[#1b2b5b]"><FileText size={17} className="text-[#087474]" /> الوثائق والمستندات</h1>
                <div className="relative order-first w-full sm:order-none sm:max-w-[420px] sm:flex-1">
                    <Search size={15} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input type="search" aria-label="بحث باسم الوثيقة أو المرجع" placeholder="بحث باسم الوثيقة أو رقم المرجع…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={`${voucherInputClass} pe-8`} />
                </div>
                <div className="ms-auto flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => setViewMode('report')} className={voucherBtnClass}><Printer size={15} /> طباعة سجل</button>
                    <button type="button" onClick={() => { setNewDoc({ category: 'gov' }); setSaveError(''); setViewMode('upload'); }} className={voucherBtnPrimaryClass}><Plus size={15} /> إضافة وثيقة</button>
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
                        <div><label className={voucherLabelClass}>التصنيف</label>
                            <select title="تصفية بالتصنيف" value={filterCategory} onChange={e => setFilterCategory(e.target.value as any)} className={voucherInputClass}>
                                <option value="all">جميع التصنيفات</option>
                                {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                            </select></div>
                        <div><label className={voucherLabelClass}>حالة الصلاحية</label>
                            <select title="تصفية بحالة الصلاحية" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)} className={voucherInputClass}>
                                <option value="all">كل الحالات</option><option value="valid">سارية</option><option value="expiring">تنتهي قريبًا</option>
                                <option value="expired">منتهية</option><option value="permanent">دائمة</option>
                            </select></div>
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
                                {filteredDocuments.map(doc => (
                                    <tr key={doc.id} className="hover:bg-slate-50">
                                        <td className={`${voucherTdClass} whitespace-normal`}><b className="break-words text-[#1b2b5b]">{doc.title}</b>{doc.notes && <span className="block text-xs font-bold text-slate-500">{doc.notes}</span>}</td>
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
                        {filteredDocuments.map(doc => (
                            <article key={doc.id} className="space-y-2 p-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <b className="min-w-0 break-words text-[#1b2b5b]">{doc.title}</b>{statusBadge(doc)}
                                </div>
                                <p className="text-xs font-bold text-slate-500">{CATEGORIES.find(c => c.id === doc.category)?.label || '—'}{doc.referenceNumber ? ` · مرجع ${doc.referenceNumber}` : ''}{doc.expiryDate ? ` · ينتهي ${doc.expiryDate}` : ' · دائم'}</p>
                                {docActions(doc)}
                            </article>
                        ))}
                    </div>
                    {filteredDocuments.length === 0 && (
                        <div className="px-3 py-10 text-center">
                            <FileText size={30} className="mx-auto mb-2 text-slate-300" />
                            <p className="font-black text-slate-600">{documents.length ? 'لا توجد وثائق مطابقة للبحث أو التصفية.' : 'لا توجد وثائق مضافة بعد.'}</p>
                            <p className="mt-1 text-xs font-bold text-slate-500">{documents.length ? 'غيّر البحث أو أعد ضبط التصفية.' : 'ابدأ بإضافة وثائق الشركة من زر «إضافة وثيقة».'}</p>
                        </div>
                    )}
                </section>
            </div>
            <nav aria-label="تنقل الوثائق" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-[#1b2b5b] sm:hidden">
                <button type="button" onClick={() => setViewMode('list')} className="flex-1 bg-[#087474]/40 px-1 py-3 text-xs font-extrabold text-white">الوثائق</button>
                <button type="button" onClick={() => { setNewDoc({ category: 'gov' }); setSaveError(''); setViewMode('upload'); }} className="flex-1 px-1 py-3 text-xs font-extrabold text-[#d7e0f2]">إضافة وثيقة</button>
                <button type="button" onClick={() => setViewMode('report')} className="flex-1 px-1 py-3 text-xs font-extrabold text-[#d7e0f2]">طباعة سجل</button>
            </nav>
            {viewMode === 'upload' && renderUploadForm()}
            {viewMode === 'report' && renderReportView()}
            {renderPreviewModal()}
        </div>
    );
};
