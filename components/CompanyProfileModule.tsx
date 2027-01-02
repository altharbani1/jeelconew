
import React, { useState, useEffect, useRef } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { Building, Trash2, Save, FileSignature, CheckCircle2, Printer, Eye, EyeOff, Plus } from 'lucide-react';
import { CompanyConfig, BankAccount } from '../types';
import { cloudService } from '../services/cloudService.ts';
import { useData } from '../contexts/DataContext.tsx';
import { ShareButton } from './ShareButton';
import { isDisplayableAssetUrl } from '../lib/companyAssets.mjs';
import { useConfirm } from './AppFeedback.tsx';
import {
    voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass,
    voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass,
    voucherIconBtnClass, VoucherStats, VoucherBadge,
} from './VoucherPrint.tsx';

const INITIAL_CONFIG: CompanyConfig = {
    logo: null,
    stamp: null,
    headerTitle: 'جيلكو للمصاعد',
    headerSubtitle: 'Jilco Elevators Co.',
    taxNumber: '311834758800003',
    commercialRegistration: '',
    website: '',
    footerText: '',
    contactPhone: '',
    contactEmail: '',
    bankAccounts: []
};

const maskTail = (value?: string) => {
    const clean = (value || '').replace(/\s/g, '');
    return clean ? `••••${clean.slice(-4)}` : '—';
};

export const CompanyProfileModule: React.FC = () => {
    const confirmAction = useConfirm();
    const { config: globalConfig, saveConfig, reloadConfig } = useData();

    const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
    const latestConfig = useRef(config);
    latestConfig.current = config;
    const [showSaved, setShowSaved] = useState(false);
    const [saveError, setSaveError] = useState(false);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [uploadingImage, setUploadingImage] = useState(false);
    const [visibleBankFields, setVisibleBankFields] = useState<Set<string>>(new Set());
    const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set());
    const pendingBankConfig = useRef<CompanyConfig | null>(null);
    const bankSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const saveConfigRef = useRef(saveConfig);
    saveConfigRef.current = saveConfig;

    useEffect(() => () => {
        if (bankSaveTimer.current) clearTimeout(bankSaveTimer.current);
        // The provider remains mounted when navigating to another module.
        if (pendingBankConfig.current) void saveConfigRef.current(pendingBankConfig.current);
    }, []);

    const updateBankConfig = (next: CompanyConfig) => {
        setConfig(next);
        pendingBankConfig.current = next;
        setShowSaved(false);
        setDirty(true);
        if (bankSaveTimer.current) clearTimeout(bankSaveTimer.current);
        bankSaveTimer.current = setTimeout(async () => {
            const draft = pendingBankConfig.current;
            pendingBankConfig.current = null;
            if (!draft) return;
            setSaving(true);
            const success = await saveConfigRef.current(draft);
            setSaving(false);
            setSaveError(!success);
            setShowSaved(success);
            if (success) setDirty(false);
        }, 600);
    };

    // Load Data
    useEffect(() => {
        if (!globalConfig) return;
        if (!pendingBankConfig.current) {
            setConfig({ ...INITIAL_CONFIG, ...globalConfig, bankAccounts: globalConfig.bankAccounts || [] });
            setDirty(false);
            return;
        }
        // A draft is pending (debounced bank/profile save): do not
        // overwrite the user's edits, but fill in logo/stamp (and
        // their durable refs) the draft does not have yet — otherwise
        // the pending save would persist a null logo/stamp over the
        // uploaded assets just because the cloud config arrived late.
        const fillAssets = (draft: CompanyConfig): CompanyConfig => {
            const merged = { ...draft };
            for (const field of ['logo', 'stamp'] as const) {
                // A stale local value (expired signed URL / storage ref)
                // is truthy but unloadable: the resolved global asset
                // wins, or the stamp preview box stays empty while the
                // same stamp renders in documents.
                if (!isDisplayableAssetUrl(merged[field]) && isDisplayableAssetUrl(globalConfig[field])) {
                    merged[field] = globalConfig[field];
                }
                const refKey = `${field}Ref` as const;
                if (!merged[refKey] && globalConfig[refKey]) merged[refKey] = globalConfig[refKey];
            }
            return merged;
        };
        pendingBankConfig.current = fillAssets(pendingBankConfig.current);
        setConfig(prev => fillAssets(prev));
    }, [globalConfig]);

    // Broken-preview flags are keyed by src (below), so a fresh signed
    // URL retries automatically and a stale broken URL stays hidden;
    // no blanket reset on logo/stamp change.

    // Opening the profile re-reads the cloud config (fresh signed URLs)
    // instead of trusting whatever the session started with.
    useEffect(() => { void reloadConfig(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // Save Data
    const handleSave = async () => {
        if (bankSaveTimer.current) clearTimeout(bankSaveTimer.current);
        pendingBankConfig.current = null;
        setSaving(true);
        setSaveError(false);
        try {
            // DataContext saves a tenant-scoped record and updates the local cache.
            const success = await saveConfig(config);
            setShowSaved(success);
            setSaveError(!success);
            if (success) {
                setDirty(false);
                setTimeout(() => setShowSaved(false), 3000);
            }
        } finally {
            setSaving(false);
        }
    };

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: 'logo' | 'stamp') => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            // عرض الصورة فوراً من Base64 كمعاينة
            const reader = new FileReader();
            reader.onload = async (ev) => {
                if (ev.target?.result) {
                    const base64 = ev.target.result as string;
                    const previewConfig = { ...latestConfig.current, [type]: base64 };
                    updateBankConfig(previewConfig);
                    // رفع لـ Supabase Storage في الخلفية
                    setUploadingImage(true);
                    const url = await cloudService.uploadImage(base64, `jilco_${type}_${Date.now()}`);
                    if (url) {
                        const uploadedConfig = { ...latestConfig.current, [type]: url };
                        updateBankConfig(uploadedConfig);
                    }
                    setUploadingImage(false);
                }
            };
            reader.readAsDataURL(file);
        }
    };

    const handleBankChange = (index: number, field: keyof BankAccount, value: string) => {
        const newBanks = [...config.bankAccounts];
        newBanks[index] = { ...newBanks[index], [field]: value };
        updateBankConfig({ ...config, bankAccounts: newBanks });
    };

    const addBankAccount = () => {
        updateBankConfig({
            ...config,
            bankAccounts: [...config.bankAccounts, { id: crypto.randomUUID(), bankName: 'بنك جديد', accountNumber: '', iban: 'SA' }]
        });
    };

    const removeBankAccount = async (index: number) => {
        if (!(await confirmAction({ title: 'حذف الحساب البنكي', message: 'سيُحذف هذا الحساب البنكي من ملف الشركة.', confirmLabel: 'حذف الحساب', danger: true }))) return;
        updateBankConfig({ ...config, bankAccounts: config.bankAccounts.filter((_, i) => i !== index) });
    };

    const toggleBankField = (key: string) => setVisibleBankFields(prev => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });

    const printBlocked = dirty || saving || uploadingImage;
    // Preview falls back to the resolved global asset when the local
    // copy is missing, non-displayable or failed to load.
    const previewSrc = (type: 'logo' | 'stamp'): string | null => {
        const local = config[type];
        if (isDisplayableAssetUrl(local) && !brokenImages.has(local as string)) return local as string;
        const global = globalConfig?.[type];
        if (isDisplayableAssetUrl(global) && !brokenImages.has(global as string)) return global as string;
        return null;
    };
    const assetState = (type: 'logo' | 'stamp') =>
        !globalConfig ? 'جارٍ التحميل من السحابة…'
            : previewSrc(type) ? 'مرفوع'
            : (config[type] || config[`${type}Ref`]) ? 'مرفوع — تعذر تحميل المعاينة، أعد الرفع إن استمر'
            : 'غير مرفوع';
    const completeness: Array<{ label: string; done: boolean }> = [
        { label: 'اسم الشركة', done: Boolean(config.headerTitle?.trim()) },
        { label: 'الرقم الضريبي', done: Boolean(config.taxNumber?.trim()) },
        { label: 'السجل التجاري', done: Boolean(config.commercialRegistration?.trim()) },
        { label: 'رقم الهاتف', done: Boolean(config.contactPhone?.trim()) },
        { label: 'البريد الإلكتروني', done: Boolean(config.contactEmail?.trim()) },
        { label: 'الشعار', done: Boolean(config.logo || config.logoRef) },
        { label: 'الختم', done: Boolean(config.stamp || config.stampRef) },
        { label: 'حساب بنكي بآيبان', done: config.bankAccounts.some(b => (b.iban || '').replace(/\s/g, '').length > 4) },
    ];
    const doneCount = completeness.filter(item => item.done).length;
    const missing = completeness.filter(item => !item.done).map(item => item.label);

    const imageCard = (type: 'logo' | 'stamp', title: string, emptyLabel: string) => (
        <section className={voucherSectionClass}>
            <h2 className={voucherSectionTitleClass}>{title}</h2>
            <div className={`flex w-full items-center justify-center overflow-hidden rounded border border-dashed border-slate-300 bg-slate-50 ${type === 'logo' ? 'aspect-video' : 'aspect-square max-h-[240px]'}`}>
                {previewSrc(type) ? (
                    <img key={previewSrc(type) as string} src={previewSrc(type) as string} alt={title} className="h-full w-full object-contain p-3"
                        onError={() => setBrokenImages(prev => new Set(prev).add(previewSrc(type) as string))} />
                ) : (
                    <div className="text-center font-bold text-slate-400">
                        {type === 'logo' ? <Building size={40} className="mx-auto mb-1 opacity-50" /> : <FileSignature size={40} className="mx-auto mb-1 opacity-50" />}
                        {(config[type] || config[`${type}Ref`]) ? 'الصورة مرفوعة لكن تعذر تحميلها — حدّث الصفحة أو أعد الرفع' : emptyLabel}
                    </div>
                )}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
                <label className={`${voucherBtnPrimaryClass} flex-1 cursor-pointer`}>
                    {(config[type] || config[`${type}Ref`]) ? 'استبدال الملف' : 'اختر الملف'}
                    <input title={title} type="file" className="hidden" accept="image/*" onChange={e => handleImageUpload(e, type)} />
                </label>
                {(config[type] || config[`${type}Ref`]) && (
                    <button title={`حذف ${title}`} onClick={async () => { if (await confirmAction({ title: `حذف ${title}`, message: `سيُحذف ${title} من ملف الشركة.`, confirmLabel: `حذف ${title}`, danger: true })) updateBankConfig({ ...config, [type]: null, [`${type}Ref`]: null }); }}
                        className={`${voucherBtnClass} border-red-300 text-red-700 hover:bg-red-50`}>
                        <Trash2 size={15} /> حذف
                    </button>
                )}
            </div>
            {uploadingImage && <p role="status" className="mb-0 mt-2 font-bold text-slate-500">جارٍ رفع الصورة…</p>}
        </section>
    );

    const textField = (label: string, value: string, onChange: (v: string) => void, opts: { dir?: 'ltr'; type?: string; placeholder?: string } = {}) => (
        <div>
            <label className={voucherLabelClass}>{label}</label>
            <input title={label} placeholder={opts.placeholder || label} type={opts.type || 'text'} value={value}
                onChange={e => onChange(e.target.value)} className={voucherInputClass} dir={opts.dir} />
        </div>
    );

    const bankSecretField = (bank: BankAccount, idx: number, field: 'accountNumber' | 'iban', label: string) => {
        const key = `${bank.id || idx}-${field}`;
        const visible = visibleBankFields.has(key);
        return (
            <div>
                <label className={voucherLabelClass}>{label}</label>
                <div className="flex gap-1">
                    <input title={label} placeholder={label} type={visible ? 'text' : 'password'} autoComplete="off"
                        value={bank[field]} onChange={e => handleBankChange(idx, field, e.target.value)}
                        className={`${voucherInputClass} tabular-nums`} dir="ltr" />
                    <button type="button" title={visible ? `إخفاء ${label}` : `إظهار ${label}`} aria-pressed={visible}
                        onClick={() => toggleBankField(key)} className={voucherIconBtnClass}>
                        {visible ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                </div>
            </div>
        );
    };

    return (
        <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
            {/* Print anchor: the profile sheet sits below the editor; without
                this the editor's hidden flow emits blank pages before it. */}
            <style>{`@media print{body:has(.jf-company-profile) #root *:not(:has(.jf-company-profile)):not(.jf-company-profile):not(.jf-company-profile *){display:none!important}}`}</style>
            <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><Building size={17} className="text-brand-teal" /> الملف التعريفي للشركة</h1>
                <VoucherBadge tone={saveError ? 'out' : saving || uploadingImage ? 'draft' : dirty ? 'draft' : 'ok'}>
                    {saveError ? 'تعذر الحفظ' : saving ? 'جارٍ الحفظ…' : uploadingImage ? 'جارٍ رفع صورة…' : dirty ? 'تعديلات غير محفوظة بعد' : 'محفوظ'}
                </VoucherBadge>
                <span className="flex-1" />
                <button title={printBlocked ? 'احفظ ملف الشركة أولًا' : 'طباعة ملف الشركة'} onClick={() => { void printDocument(); }} disabled={printBlocked} className={voucherBtnClass}>
                    <Printer size={15} /> طباعة
                </button>
                <ShareButton disabled={printBlocked} disabledTitle="احفظ ملف الشركة أولًا" elementId="printable-area" fileName="ملف_الشركة" documentTitle="الملف التعريفي للشركة" className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
                <button title="حفظ ملف الشركة" onClick={handleSave} disabled={saving} className={voucherBtnPrimaryClass}>
                    {showSaved ? <CheckCircle2 size={15} /> : <Save size={15} />}
                    {saving ? 'جارٍ الحفظ…' : showSaved ? 'تم الحفظ بنجاح' : 'حفظ التغييرات'}
                </button>
            </header>

            <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3 print:block print:max-w-none print:p-0">
                <p className="m-0 font-bold text-slate-600">
                    إدارة الهوية البصرية ومعلومات التواصل والحسابات البنكية. يُحفظ تلقائيًا بعد التعديل، والحفظ اليدوي متاح من الزر العلوي.
                    أرقام الحسابات والآيبان مخفية افتراضيًا ولا تظهر كاملة في الطباعة.
                </p>
                {saveError && <p role="alert" className="m-0 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 font-bold text-red-800">تعذر حفظ التغييرات. بقيت بياناتك في هذه الصفحة؛ تحقق من الاتصال ثم أعد المحاولة.</p>}
                {printBlocked && !saveError && <p role="status" className="m-0 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 font-bold text-amber-900">احفظ ملف الشركة أولًا لتفعيل الطباعة والمشاركة.</p>}

                <VoucherStats items={[
                    { label: 'اكتمال الملف', value: `${doneCount} / ${completeness.length}`, tone: doneCount === completeness.length ? 'teal' : 'red' },
                    { label: 'الحسابات البنكية', value: String(config.bankAccounts.length) },
                    { label: 'الشعار', value: assetState('logo') },
                    { label: 'الختم', value: assetState('stamp') },
                ]} />
                {missing.length > 0 && (
                    <p role="status" className="m-0 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 font-bold text-amber-900">
                        ناقص في الملف: {missing.join('، ')}.
                    </p>
                )}

                <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-3">
                    <div className="grid gap-3">
                        {imageCard('logo', 'شعار الشركة (Logo)', 'لا يوجد شعار')}
                        {imageCard('stamp', 'الختم الرسمي (Stamp)', 'لا يوجد ختم')}
                    </div>

                    <div className="grid gap-3 lg:col-span-2">
                        <section className={voucherSectionClass}>
                            <h2 className={voucherSectionTitleClass}>معلومات الشركة الأساسية</h2>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                {textField('اسم الشركة (العنوان الرئيسي)', config.headerTitle, v => updateBankConfig({ ...config, headerTitle: v }))}
                                {textField('العنوان الفرعي (Subtitle)', config.headerSubtitle, v => updateBankConfig({ ...config, headerSubtitle: v }))}
                                {textField('الرقم الضريبي (VAT Number)', config.taxNumber, v => updateBankConfig({ ...config, taxNumber: v }), { dir: 'ltr' })}
                                {textField('رقم السجل التجاري', config.commercialRegistration || '', v => updateBankConfig({ ...config, commercialRegistration: v }), { dir: 'ltr', placeholder: 'أدخل رقم السجل المعتمد' })}
                                {textField('الموقع الإلكتروني', config.website || '', v => updateBankConfig({ ...config, website: v }), { dir: 'ltr', placeholder: 'example.com' })}
                                {textField('نص التذييل (Footer Text)', config.footerText, v => updateBankConfig({ ...config, footerText: v }))}
                            </div>
                        </section>

                        <section className={voucherSectionClass}>
                            <h2 className={voucherSectionTitleClass}>معلومات التواصل</h2>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                {textField('رقم الهاتف الرسمي', config.contactPhone, v => updateBankConfig({ ...config, contactPhone: v }), { dir: 'ltr', type: 'tel' })}
                                {textField('البريد الإلكتروني', config.contactEmail, v => updateBankConfig({ ...config, contactEmail: v }), { dir: 'ltr', type: 'email' })}
                            </div>
                        </section>

                        <section className={voucherSectionClass}>
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className={voucherSectionTitleClass}>الحسابات البنكية</h2>
                                <span className="flex-1" />
                                <button title="إضافة حساب بنكي" onClick={addBankAccount} className={voucherBtnNavyClass}><Plus size={15} /> إضافة بنك</button>
                            </div>
                            <div className="grid gap-3">
                                {config.bankAccounts.map((bank, idx) => (
                                    <div key={bank.id || idx} className="rounded border border-slate-300 bg-slate-50 p-3">
                                        <div className="mb-2 flex items-center gap-2">
                                            <b className="text-brand-navy">{bank.bankName || 'حساب بنكي'}</b>
                                            <VoucherBadge tone="neutral">آيبان {maskTail(bank.iban)}</VoucherBadge>
                                            <span className="flex-1" />
                                            <button title="حذف الحساب البنكي" onClick={() => void removeBankAccount(idx)} className={`${voucherIconBtnClass} text-red-700`}><Trash2 size={15} /></button>
                                        </div>
                                        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                                            {textField('اسم البنك', bank.bankName, v => handleBankChange(idx, 'bankName', v))}
                                            {bankSecretField(bank, idx, 'accountNumber', 'رقم الحساب')}
                                            {bankSecretField(bank, idx, 'iban', 'IBAN')}
                                        </div>
                                    </div>
                                ))}
                                {config.bankAccounts.length === 0 && <p className="m-0 p-4 text-center font-bold text-slate-400">لا توجد حسابات بنكية مضافة.</p>}
                            </div>
                        </section>
                    </div>
                </div>

                <section className="grid gap-2">
                    <h2 className="m-0 text-sm font-black text-brand-navy">معاينة الطباعة (بدون أرقام بنكية كاملة)</h2>
                    <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-company-profile relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
                        {printBlocked && <div className="jf-draft-banner mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">مسودة غير محفوظة — احفظ ملف الشركة أولًا</div>}
                        <header className="flex items-center justify-between gap-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
                            <div className="flex items-center gap-3">
                                {isDisplayableAssetUrl(config.logo) && !brokenImages.has(config.logo as string) && <img key={config.logo as string} src={config.logo as string} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1" onError={() => setBrokenImages(prev => new Set(prev).add(config.logo as string))} />}
                                <div>
                                    <b className="text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
                                    <div className="text-[11px] font-bold text-brand-navy-soft">{config.headerSubtitle || 'JEELCO Elevators'} — جيلكو المالية | JEELCO Finance</div>
                                </div>
                            </div>
                            {(config.commercialRegistration || config.taxNumber) && (
                                <div className="text-left text-[11px] font-bold text-brand-navy-soft">
                                    {config.commercialRegistration && <div>سجل تجاري<br /><b dir="ltr" className="text-[13px] text-white">{config.commercialRegistration}</b></div>}
                                    {config.taxNumber && <div>الرقم الضريبي<br /><b dir="ltr" className="text-[13px] text-white">{config.taxNumber}</b></div>}
                                </div>
                            )}
                        </header>
                        <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">الملف التعريفي للشركة</h2></div>
                        <dl className="m-0 mt-3 overflow-hidden rounded border border-slate-300">
                            {[
                                ['اسم الشركة', config.headerTitle],
                                ['العنوان الفرعي', config.headerSubtitle],
                                ['الرقم الضريبي', config.taxNumber],
                                ['السجل التجاري', config.commercialRegistration || ''],
                                ['الهاتف', config.contactPhone],
                                ['البريد الإلكتروني', config.contactEmail],
                                ['الموقع الإلكتروني', config.website || ''],
                            ].filter(([, v]) => v?.trim()).map(([label, value]) => (
                                <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr]">
                                    <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                                    <dd className="m-0 break-all px-3 py-2 font-bold">{value}</dd>
                                </div>
                            ))}
                        </dl>
                        {config.bankAccounts.length > 0 && (
                            <div className="mt-3 overflow-x-auto">
                                <table className="w-full border-collapse text-right print:table-fixed">
                                    <colgroup><col className="w-[44%]" /><col className="w-[24%]" /><col className="w-[32%]" /></colgroup>
                                    <thead><tr>
                                        <th className="whitespace-nowrap border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-xs font-black text-slate-600">البنك</th>
                                        <th className="whitespace-nowrap border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-xs font-black text-slate-600">رقم الحساب</th>
                                        <th className="whitespace-nowrap border-b border-slate-300 bg-slate-100 px-2 py-1.5 text-xs font-black text-slate-600">IBAN</th>
                                    </tr></thead>
                                    <tbody>
                                        {config.bankAccounts.map((bank, idx) => (
                                            <tr key={bank.id || idx}>
                                                <td className="whitespace-normal break-words border-b border-slate-200 px-2 py-[7px] font-bold">{bank.bankName || '—'}</td>
                                                <td className="whitespace-nowrap border-b border-slate-200 px-2 py-[7px] tabular-nums" dir="ltr">{maskTail(bank.accountNumber)}</td>
                                                <td className="whitespace-nowrap border-b border-slate-200 px-2 py-[7px] tabular-nums" dir="ltr">{maskTail(bank.iban)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                        <div className="jf-keep">
                            {previewSrc('stamp') && <img key={previewSrc('stamp') as string} src={previewSrc('stamp') as string} alt="ختم الشركة" className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply" onError={() => setBrokenImages(prev => new Set(prev).add(previewSrc('stamp') as string))} />}
                            {(config.contactPhone || config.contactEmail || config.website || config.footerText) && (
                                <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500">
                                    <span>{config.footerText}</span>
                                    <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
                                </footer>
                            )}
                        </div>
                    </div>
                </section>
            </div>
        </div>
    );
};
