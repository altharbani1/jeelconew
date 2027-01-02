import React, { useState, useEffect, useCallback, useRef } from 'react';
import { FileText, Printer, ArrowLeft, CheckSquare, AlertTriangle, CheckCircle2, Truck, Mail, Save, Trash2 } from 'lucide-react';
import { CompanyConfig } from '../types';
import { ElevatorSurveyForm } from './ElevatorSurveyForm';
import { useSales } from '../contexts/SalesContext';
import { FormRecord, listFormRecords, saveFormRecord, deleteFormRecord } from '../services/formRecords';
import { shareFormDocument, generatePdfBlob, printDocument } from '../lib/pdfShareService';
import { normalizeWhatsAppPhone } from '../lib/whatsappShare';
import { useData } from '../contexts/DataContext.tsx';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { isDisplayableAssetUrl } from '../lib/companyAssets.mjs';
import { useConfirm } from './AppFeedback.tsx';
import { VoucherStats, VoucherBadge, voucherFontStyle, voucherInputClass, voucherLabelClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass, voucherThClass, voucherTdClass } from './VoucherPrint.tsx';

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

export const FormsModule: React.FC = () => {
  const confirmAction = useConfirm();
  const [selectedForm, setSelectedForm] = useState<string | null>(null);
  const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
  const { customers } = useSales();
  const { config: globalConfig } = useData();
  const [records, setRecords] = useState<FormRecord[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [currentRecord, setCurrentRecord] = useState<FormRecord | null>(null);
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shareMessage, setShareMessage] = useState('');
  const [shareUrl, setShareUrl] = useState('');
  const [preparedFile, setPreparedFile] = useState<File | null>(null);
  const [shareRecipient, setShareRecipient] = useState('');
  const [sharing, setSharing] = useState(false);
  const [archiveLoading, setArchiveLoading] = useState(true);
  const [archiveSearch, setArchiveSearch] = useState('');
  const debouncedArchiveSearch = useDebouncedValue(archiveSearch);
  const { page: listPage, setPage: setListPage } = useListPage([debouncedArchiveSearch]);
  const [archiveType, setArchiveType] = useState('all');
  const [archiveStatus, setArchiveStatus] = useState('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(true);

  const [archiveSlow, setArchiveSlow] = useState(false);
  const archiveAttempt = useRef(0);
  const loadArchive = useCallback(() => {
    const attempt = ++archiveAttempt.current;
    setArchiveLoading(true); setArchiveSlow(false); setError('');
    const slowTimer = setTimeout(() => { if (archiveAttempt.current === attempt) setArchiveSlow(true); }, 3000);
    // A hung request must not leave «جارٍ تحميل الأرشيف…» forever or be
    // read as an empty archive: time out with a retry instead.
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('archive-timeout')), 10000));
    void Promise.race([listFormRecords(), timeout])
      .then(rows => { if (archiveAttempt.current === attempt) setRecords(rows); })
      .catch(() => {
        if (archiveAttempt.current === attempt) {
          setError('تعذر تحميل أرشيف النماذج أو تأخر الاتصال. الأرشيف ليس فارغًا بالضرورة؛ أعد المحاولة.');
        }
      })
      .finally(() => {
        clearTimeout(slowTimer);
        if (archiveAttempt.current === attempt) { setArchiveLoading(false); setArchiveSlow(false); }
      });
  }, []);
  useEffect(() => { loadArchive(); }, [loadArchive]);

  useEffect(() => {
    // Only the resolved global config: the raw localStorage cache may
    // hold a `storage:` ref or an expired signed URL, neither of which
    // an <img> can load. DataContext resolves/sanitizes before sharing.
    if (globalConfig) setConfig(globalConfig);
  }, [globalConfig]);

  const prepareShare = async () => {
    if (sharing) return;
    setSharing(true);
    setPreparedFile(null);
    try {
      const blob = await generatePdfBlob('printable-area', 'Jilco-Form');
      setPreparedFile(new File([blob], 'Jilco-Form.pdf', { type: 'application/pdf' }));
      setShareMessage('ملف PDF جاهز. اضغط مشاركة الملف واختر واتساب أو تطبيق البريد.');
    } catch {
      setShareMessage('تعذر تجهيز الملف. حاول مجدداً.');
    } finally { setSharing(false); }
  };

  const sharePrepared = async () => {
    if (!preparedFile) return;
    try {
      await navigator.share({ files: [preparedFile], title: currentRecord?.title || 'نموذج جيلكو' });
      setShareMessage('تم تسليم الملف لتطبيق المشاركة.');
    } catch (cause) {
      setShareMessage(cause instanceof DOMException && cause.name === 'AbortError'
        ? 'أُلغيت المشاركة. يمكنك المحاولة مجدداً.'
        : 'تعذرت مشاركة الملف على هذا الجهاز. استخدم واتساب أو البريد لتنزيل الملف وإرفاقه.');
    }
  };

  const handlePrint = () => void printDocument();

  const handleShare = async (channel: 'whatsapp' | 'email') => {
    if (!selectedForm || sharing) return;
    const recipient = shareRecipient.trim();
    if (recipient && (channel === 'email' ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) : !normalizeWhatsAppPhone(recipient))) {
      setShareMessage(channel === 'email' ? 'أدخل بريداً إلكترونياً صحيحاً.' : 'أدخل رقم واتساب مثل 05xxxxxxxx أو 9665xxxxxxxx.');
      return;
    }
    const title = currentRecord?.title || forms.find(form => form.id === selectedForm)?.title || 'نموذج';
    setSharing(true);
    setShareMessage('');
    setShareUrl('');
    try {
      const result = await shareFormDocument({
        elementId: 'printable-area',
        fileName: `Jilco-Form-${currentRecord?.id || selectedForm}`,
        title,
        channel,
        recipientPhone: channel === 'whatsapp' ? recipient : undefined,
        recipientEmail: channel === 'email' ? recipient : undefined,
      });
      setShareMessage(result.opened
        ? 'تم تنزيل ملف PDF وفتح تطبيق المشاركة. أرفق الملف الذي تم تنزيله قبل إرسال الرسالة.'
        : 'تم تنزيل ملف PDF. افتح الرابط أدناه ثم أرفق الملف قبل إرسال الرسالة.');
      if (!result.opened) setShareUrl(result.url);
    } catch {
      setShareMessage('تعذر تجهيز ملف PDF. تحقق من الصور والاتصال ثم أعد المحاولة.');
    } finally {
      setSharing(false);
    }
  };

  const openNew = (formType: string) => {
    setDirty(true);
    setPreparedFile(null);
    setCurrentId(null);
    setCurrentRecord(null);
    setFormData({});
    setError('');
    setSelectedForm(formType);
  };

  const openRecord = (record: FormRecord) => {
    setDirty(false);
    setPreparedFile(null);
    setCurrentId(record.id);
    setCurrentRecord(record);
    setFormData(record.data);
    setError('');
    setSelectedForm(record.formType);
  };

  const captureLegacyFields = () => {
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('#printable-area input, #printable-area textarea, #printable-area select');
    return Array.from(fields, field => field instanceof HTMLInputElement && field.type === 'checkbox' ? field.checked : field.value);
  };

  const saveCurrent = async (requestedStatus?: 'draft' | 'approved') => {
    if (!selectedForm || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = selectedForm === 'elevator-survey' ? formData : { fields: captureLegacyFields() };
      const title = String(data.project || data.customer || forms.find(form => form.id === selectedForm)?.title || 'نموذج');
      const saved = await saveFormRecord({ id: currentId || undefined, formType: selectedForm as FormRecord['formType'], title, data, status: requestedStatus ?? currentRecord?.status ?? 'draft', expectedUpdatedAt: currentRecord?.updatedAt });
      setCurrentId(saved.id);
      setCurrentRecord(saved);
      setRecords(previous => [saved, ...previous.filter(record => record.id !== saved.id)]);
      setDirty(false); setPreparedFile(null);
    } catch (cause) {
      const conflict = typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === '40001';
      setError(conflict
        ? 'تغيّر هذا النموذج في جلسة أخرى. بقيت بياناتك هنا، ارجع إلى الأرشيف وافتح النسخة الأحدث قبل الحفظ.'
        : 'تعذر حفظ النموذج. بقيت البيانات المدخلة ويمكن إعادة المحاولة.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!selectedForm || selectedForm === 'elevator-survey') return;
    const savedFields = formData.fields;
    if (!Array.isArray(savedFields)) return;
    const inputs = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('#printable-area input, #printable-area textarea, #printable-area select');
    inputs.forEach((input, index) => {
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = Boolean(savedFields[index]);
      else input.value = String(savedFields[index] ?? '');
    });
  }, [selectedForm, currentId]);

  useEffect(() => {
    if (!selectedForm) return;
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('#printable-area input, #printable-area textarea, #printable-area select');
    fields.forEach(field => { field.disabled = currentRecord?.status === 'approved'; });
  }, [selectedForm, currentRecord]);

  const forms = [
    { id: 'elevator-survey', title: 'نموذج مقايسة مصعد', icon: FileText },
    { id: 'handover', title: 'محضر استلام وتشغيل (Handover Certificate)', icon: CheckCircle2 },
    { id: 'readiness', title: 'نموذج جاهزية الموقع (Site Readiness)', icon: CheckSquare },
    { id: 'maintenance', title: 'نموذج طلب صيانة (Maintenance Request)', icon: AlertTriangle },
    { id: 'delivery', title: 'سند تسليم مواد (Delivery Note)', icon: Truck },
  ];
  const visibleRecords = records
    .filter(record => archiveType === 'all' || record.formType === archiveType)
    .filter(record => archiveStatus === 'all' || record.status === archiveStatus)
    .filter(record => {
      const search = debouncedArchiveSearch.trim().toLocaleLowerCase();
      return !search || [record.title, forms.find(form => form.id === record.formType)?.title, String(record.data.customer || ''), String(record.data.surveyNumber || '')]
        .some(value => String(value || '').toLocaleLowerCase().includes(search));
    })
    .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt));

  // --- Shared Header & Footer Components ---
  const FormHeader = ({ title }: { title: string }) => (
    <>
      <div className="mb-4 print:mb-2 flex flex-wrap items-center justify-between gap-3 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 print:py-1.5 text-white">
        <div className="flex min-w-0 items-center gap-3">
          {isDisplayableAssetUrl(config.logo) && <img key={config.logo as string} src={config.logo as string} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1" onError={e => { e.currentTarget.style.display = 'none'; }} />}
          <div className="min-w-0">
            <b className="block truncate text-[17px] font-black">{config.headerTitle || 'جيلكو للمصاعد'}</b>
            <div className="text-[11px] font-bold text-brand-navy-soft">{config.headerSubtitle || 'JEELCO Elevators'}</div>
          </div>
        </div>
        {(config.commercialRegistration || config.taxNumber || config.contactPhone || config.contactEmail) && (
          <div className="text-left text-[11px] font-bold text-brand-navy-soft">
            {config.commercialRegistration && <div>سجل تجاري <b dir="ltr" className="text-white">{config.commercialRegistration}</b></div>}
            {config.taxNumber && <div>الرقم الضريبي <b dir="ltr" className="text-white">{config.taxNumber}</b></div>}
            {config.contactPhone && <div dir="ltr" className="text-white">{config.contactPhone}</div>}
            {config.contactEmail && <div dir="ltr" className="break-all text-white">{config.contactEmail}</div>}
          </div>
        )}
      </div>
      <div className="mb-4 print:mb-2 text-center">
          <h2 className="m-0 text-[22px] font-black text-brand-navy">{title}</h2>
          {dirty && <div className="jf-draft-banner mx-auto mt-2 max-w-md border border-amber-200 bg-amber-50 p-2 text-sm font-bold text-amber-900">مسودة غير محفوظة — احفظ النموذج أولًا</div>}
      </div>
    </>
  );

  const FormFooter = () => (
    <footer className="jf-keep mt-auto w-full pt-4 print:pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] font-bold text-slate-500">
            <span>{config.footerText}</span>
            <span dir="ltr">{[config.contactPhone, config.contactEmail, config.website].filter(Boolean).join(' · ')}</span>
        </div>
    </footer>
  );

  const renderHandoverForm = () => (
    <div className="bg-white w-full max-w-[210mm] mx-auto p-8 relative flex flex-col border-2 border-slate-300 print:shadow-none print:w-auto print:max-w-none print:h-auto print:min-h-0 print:m-0 print:overflow-visible print:border-0 print:p-[2mm]">
        <FormHeader title="محضر استلام وتشغيل (Handover Certificate)" />

        <div className="rounded border border-slate-300 p-3 space-y-5 print:space-y-3 flex-1 flex flex-col print:border-0">
            {/* Project Details Grid */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 shrink-0">
                <div>
                    <label className={voucherLabelClass}>اسم العميل</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>المشروع / الموقع</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>نوع المصعد</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>عدد الوقفات</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>تاريخ التشغيل</label>
                    <input type="date" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>حمولة المصعد</label>
                    <input type="text" className={voucherInputClass} />
                </div>
            </div>

            {/* Checklist Table */}
            <div className="mt-6 flex-1">
                <h3 className="font-bold text-sm mb-3 border-b-2 border-brand-teal pb-2 text-brand-ink">قائمة الفحص والتسليم</h3>
                <div className="space-y-3">
                    {['غرفة الماكينة (الماكينة، اللوحة، المنظم)', 'الكابينة (الأزرار، الإضاءة، الباب، الإنتركوم)', 'بئر المصعد (الأبواب، السكك، الحبال)', 'التشغيل (الحركة، التوقف، النعومة)'].map((item, idx) => (
                        <div key={idx} className="flex items-center justify-between border-b border-slate-200 pb-2">
                            <span className="text-sm font-bold text-brand-ink flex items-center gap-2">
                                <div className="w-1.5 h-1.5 bg-black rounded-full"></div> {item}
                            </span>
                            <div className="grid gap-3 sm:grid-cols-3">
                                <label className="flex items-center gap-2 text-xs cursor-pointer font-bold"><input type="checkbox" className="w-4 h-4 accent-brand-teal" /> سليم</label>
                                <label className="flex items-center gap-2 text-xs cursor-pointer font-bold"><input type="checkbox" className="w-4 h-4 accent-brand-teal" /> ملاحظات</label>
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Warranty & Handover Statement */}
            <div className="bg-slate-50 p-4 rounded border border-slate-300 text-[10px] leading-loose text-justify mt-4 shrink-0">
                <p className="font-bold mb-1 text-brand-ink underline">إقرار الاستلام:</p>
                <p className="text-brand-ink font-medium">أقر أنا الموقع أدناه بصفتي (المالك / ممثل المالك) بأنني استلمت المصعد المذكور أعلاه وهو بحالة تشغيلية ممتازة، وتم استلام مفاتيح التشغيل وغرفة الماكينة، وتم تدريبي على كيفية استخدام المصعد في الحالات العادية والطارئة. يبدأ سريان فترة الضمان من تاريخ هذا المحضر.</p>
            </div>
        </div>

        {/* Signatures */}
        <div className="jf-keep mt-6 print:mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3 shrink-0 mb-4 print:mb-1">
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">مهندس التركيب</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">مدير المشاريع</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">توقيع العميل</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
        </div>

        <FormFooter />
    </div>
  );

  const renderDeliveryForm = () => (
    <div className="bg-white w-full max-w-[210mm] mx-auto p-8 relative flex flex-col border-2 border-slate-300 print:shadow-none print:w-auto print:max-w-none print:h-auto print:min-h-0 print:m-0 print:overflow-visible print:border-0 print:p-[2mm]">
        <FormHeader title="سند تسليم مواد (Delivery Note)" />

        <div className="rounded border border-slate-300 p-3 space-y-5 print:space-y-3 flex-1 flex flex-col print:border-0">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 shrink-0">
                <div>
                    <label className={voucherLabelClass}>اسم العميل</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>الموقع</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>التاريخ</label>
                    <input type="date" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>رقم السند</label>
                    <input type="text" className={voucherInputClass} />
                </div>
            </div>

            <div className="mt-3 flex-1 overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse print:min-w-0 print:table-fixed">
                    <colgroup><col className="w-[8%]" /><col className="w-[38%]" /><col className="w-[14%]" /><col className="w-[14%]" /><col className="w-[26%]" /></colgroup>
                    <thead>
                        <tr className="bg-brand-navy text-white">
                            <th className="p-2 border border-slate-300 w-10 text-center rounded-tr-lg">#</th>
                            <th className={voucherThClass}>وصف المادة (Description)</th>
                            <th className={voucherThClass}>العدد</th>
                            <th className={voucherThClass}>الوحدة</th>
                            <th className="p-2 border border-slate-300 w-1/3 text-right rounded-tl-lg">ملاحظات</th>
                        </tr>
                    </thead>
                    <tbody>
                        {[1,2,3,4,5,6,7,8,9,10].map(i => (
                            <tr key={i} className="h-10 border-b border-slate-300">
                                <td className="border-l border-r border-slate-300 p-2 text-center bg-slate-50 text-slate-500">{i}</td>
                                <td className="border-l border-r border-slate-300 p-0"><input type="text" className="w-full h-full p-2 outline-none bg-transparent" /></td>
                                <td className="border-l border-r border-slate-300 p-0"><input type="text" className="w-full h-full p-2 outline-none text-center bg-transparent" /></td>
                                <td className="border-l border-r border-slate-300 p-0"><input type="text" className="w-full h-full p-2 outline-none text-center bg-transparent" /></td>
                                <td className="border-l border-r border-slate-300 p-0"><input type="text" className="w-full h-full p-2 outline-none bg-transparent" /></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <div className="mt-auto shrink-0 rounded border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900">
                <p className="font-bold flex items-center gap-2 mb-1"><AlertTriangle size={14}/> تنبيه هام:</p>
                <p>يقر المستلم باستلام المواد المذكورة أعلاه بحالة جيدة وكاملة، وتصبح في عهدته ومسؤوليته من لحظة التوقيع.</p>
            </div>
        </div>

        <div className="jf-keep mt-6 print:mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3 shrink-0 mb-4 print:mb-1">
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">أمين المستودع</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">الناقل / السائق</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">استلام العميل</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
        </div>

        <FormFooter />
    </div>
  );

  const renderReadinessForm = () => (
    <div className="bg-white w-full max-w-[210mm] mx-auto p-8 relative flex flex-col border-2 border-slate-300 print:shadow-none print:w-auto print:max-w-none print:h-auto print:min-h-0 print:m-0 print:overflow-visible print:border-0 print:p-[2mm]">
        <FormHeader title="قائمة التحقق من جاهزية الموقع (Site Readiness Checklist)" />

        <div className="mb-3 shrink-0 rounded border border-slate-300 bg-slate-50 p-3 text-xs font-bold">
            <p className="font-bold text-brand-ink mb-2 flex items-center gap-2"><AlertTriangle size={14}/> تنبيه هام للعميل:</p>
            <p className="leading-relaxed text-brand-ink font-medium">لضمان سير أعمال التركيب في الموعد المحدد وبدون تأخير، يرجى التأكد من استيفاء جميع المتطلبات التالية. عدم جاهزية الموقع قد تؤدي إلى تأجيل موعد التركيب وحساب تكاليف إضافية.</p>
        </div>

        <div className="space-y-4 text-sm flex-1">
            <div className="overflow-hidden rounded border border-slate-300">
                <div className="flex items-center justify-between bg-brand-navy px-3 py-2 text-xs font-black text-white">
                    <span>1. الأعمال المدنية (Civil Works)</span>
                    <CheckSquare size={14}/>
                </div>
                <div className="p-4 space-y-3">
                    <label className="flex items-start gap-3 p-1 hover:bg-slate-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-brand-teal mt-0.5" />
                        <span className="font-bold text-brand-ink">نظافة بئر المصعد من المخلفات والخشب ومواد البناء.</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-slate-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-brand-teal mt-0.5" />
                        <span className="font-bold text-brand-ink">لياسة بئر المصعد من الداخل (إذا كان خرسانة/بلك) وسد الفتحات بشكل كامل.</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-slate-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-brand-teal mt-0.5" />
                        <span className="font-bold text-brand-ink">تجهيز السقالات (Scaffolding) داخل البئر حسب المواصفات المطلوبة للتركيب.</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-slate-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-brand-teal mt-0.5" />
                        <span className="font-bold text-brand-ink">توفير غرفة ماكينة (للمصاعد العلوية) مع تهوية وإضاءة وباب محكم الإغلاق.</span>
                    </label>
                </div>
            </div>

            <div className="overflow-hidden rounded border border-slate-300">
                <div className="flex items-center justify-between bg-brand-navy px-3 py-2 text-xs font-black text-white">
                    <span>2. الأعمال الكهربائية (Electrical Works)</span>
                    <CheckSquare size={14}/>
                </div>
                <div className="p-4 space-y-3">
                    <label className="flex items-start gap-3 p-1 hover:bg-slate-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-brand-teal mt-0.5" />
                        <span className="font-bold text-brand-ink">توفير مصدر تيار كهربائي (3 Phase) واصل لغرفة الماكينة/أعلى البئر.</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-slate-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-brand-teal mt-0.5" />
                        <span className="font-bold text-brand-ink">تركيب القاطع الرئيسي (Circuit Breaker) بالمواصفات المطلوبة (63A/40A).</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-slate-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-brand-teal mt-0.5" />
                        <span className="font-bold text-brand-ink">توفير إضاءة مؤقتة داخل البئر للعمل بأمان.</span>
                    </label>
                </div>
            </div>
        </div>

        <div className="jf-keep mt-6 print:mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 shrink-0 mb-4 print:mb-1">
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">مهندس الموقع (جيلكو)</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">إقرار العميل بالجاهزية</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
        </div>

        <FormFooter />
    </div>
  );

  const renderMaintenanceForm = () => (
      <div className="bg-white w-full max-w-[210mm] mx-auto p-8 relative flex flex-col border-2 border-slate-300 print:shadow-none print:w-auto print:max-w-none print:h-auto print:min-h-0 print:m-0 print:overflow-visible print:border-0 print:p-[2mm]">
        <FormHeader title="نموذج طلب صيانة (Maintenance Request)" />

        <div className="rounded border border-slate-300 p-3 space-y-5 print:space-y-3 flex-1 flex flex-col print:border-0">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 shrink-0">
                <div>
                    <label className={voucherLabelClass}>اسم العميل</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>رقم العقد / المشروع</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>الموقع</label>
                    <input type="text" className={voucherInputClass} />
                </div>
                <div>
                    <label className={voucherLabelClass}>رقم التواصل</label>
                    <input type="text" className={voucherInputClass} />
                </div>
            </div>

            <div className="shrink-0">
                <label className="block text-xs font-bold text-brand-ink mb-2">وصف العطل / المشكلة</label>
                <textarea className={`${voucherInputClass} h-24 resize-none`} placeholder="اكتب وصف المشكلة هنا..."></textarea>
            </div>

            <div className="shrink-0">
                <label className="block text-xs font-bold text-brand-ink mb-2">نوع الصيانة المطلوبة</label>
                <div className="flex flex-wrap gap-4 rounded border border-slate-300 bg-slate-50 p-3">
                    <label className="flex items-center gap-3 cursor-pointer"><input type="checkbox" className="w-5 h-5 accent-brand-teal" /> <span className="text-sm font-bold text-brand-ink">دورية (Periodic)</span></label>
                    <label className="flex items-center gap-3 cursor-pointer"><input type="checkbox" className="w-5 h-5 accent-brand-teal" /> <span className="text-sm font-bold text-brand-ink">طارئة (Emergency)</span></label>
                    <label className="flex items-center gap-3 cursor-pointer"><input type="checkbox" className="w-5 h-5 accent-brand-teal" /> <span className="text-sm font-bold text-brand-ink">قطع غيار (Spare Parts)</span></label>
                </div>
            </div>
            
            <div className="mt-3 print:mt-1 flex-1 rounded border border-slate-300 bg-white p-3 print:p-2">
                <h3 className="font-bold text-sm mb-4 border-b border-slate-300 pb-2 text-brand-ink flex items-center gap-2">
                    <FileText size={16}/> تقرير الفني (للاستخدام الداخلي)
                </h3>
                <div className="space-y-4 print:space-y-2">
                    <div className="grid gap-3 sm:grid-cols-3">
                        <div className="flex-1"><label className="text-xs text-slate-500 font-bold">تاريخ الزيارة:</label> <input type="date" className={voucherInputClass} /></div>
                        <div className="flex-1"><label className="text-xs text-slate-500 font-bold">وقت الوصول:</label> <input type="time" className={voucherInputClass} /></div>
                        <div className="flex-1"><label className="text-xs text-slate-500 font-bold">وقت المغادرة:</label> <input type="time" className={voucherInputClass} /></div>
                    </div>
                    <div><label className="text-xs text-slate-500 font-bold">الإجراء المتخذ:</label> <input type="text" className={`${voucherInputClass} mb-2`} /><input type="text" className={voucherInputClass} /></div>
                    <div><label className="text-xs text-slate-500 font-bold">قطع الغيار المستخدمة:</label> <input type="text" className={voucherInputClass} /></div>
                </div>
            </div>
        </div>

        <div className="jf-keep mt-6 print:mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 shrink-0 mb-4 print:mb-1">
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">توقيع الفني</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 print:mb-2 text-brand-ink text-xs">مصادقة العميل على الإنجاز</p>
                <input type="text" className={`${voucherInputClass} text-center`} placeholder="التوقيع" />
            </div>
        </div>

        <FormFooter />
      </div>
  );

  const printDisabled = dirty || busy || sharing;
  const deleteRecord = async (record: FormRecord) => {
    if (!(await confirmAction({ title: 'حذف المسودة نهائياً', message: 'ستُحذف المسودة نهائياً ولن يمكن استعادتها.', confirmLabel: 'حذف المسودة', danger: true }))) return;
    setDeletingId(record.id); setError('');
    try { await deleteFormRecord(record.id); setRecords(previous => previous.filter(item => item.id !== record.id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'تعذر حذف المسودة. حدّث الأرشيف وأعد المحاولة.'); }
    finally { setDeletingId(null); }
  };
  const recordActions = (record: FormRecord) => (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" onClick={() => openRecord(record)} className={voucherBtnNavyClass}>فتح</button>
      {record.status === 'draft'
        ? <button type="button" title="حذف المسودة" disabled={deletingId === record.id} onClick={() => void deleteRecord(record)}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded border border-red-200 bg-white px-3 py-1.5 text-[13px] font-extrabold text-red-700 transition hover:bg-red-50 disabled:opacity-45 sm:min-h-8">
            {deletingId === record.id ? 'جارٍ الحذف…' : <><Trash2 size={15} /> حذف</>}</button>
        : <span className="self-center text-xs font-extrabold text-slate-500">نسخة معتمدة محفوظة</span>}
    </div>
  );

  return (
    <div dir="rtl" style={voucherFontStyle} className="min-h-0 flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
        {/* Print anchor + form-field print sizing: the sheet starts on page 1;
            the central page border is the only frame (no inner A4 frame). */}
        <style>{`@media print{
          body:has(.jf-form-sheet) #root *:not(:has(.jf-form-sheet)):not(.jf-form-sheet):not(.jf-form-sheet *){display:none!important}
          .jf-form-sheet input,.jf-form-sheet textarea,.jf-form-sheet select{font-size:11px!important}
          .jf-form-sheet input{min-height:26px!important;padding-block:2px!important}
          .jf-form-sheet textarea{height:48px!important}
          .jf-form-sheet tr{height:auto!important}
          .jf-form-sheet td input{height:24px!important;padding-block:1px!important}
          .jf-form-sheet th{white-space:normal!important}
          .jf-form-sheet label{break-inside:avoid}
          .jf-form-sheet h2{font-size:19px!important}
        }`}</style>
        {!selectedForm ? (<>
            <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><FileText size={17} className="text-brand-teal" /> النماذج والمستندات</h1>
                <div className="relative order-first w-full sm:order-none sm:max-w-[420px] sm:flex-1">
                    <input type="search" aria-label="البحث في أرشيف النماذج" placeholder="ابحث بالعنوان أو العميل أو رقم المقايسة…" value={archiveSearch} onChange={event => setArchiveSearch(event.target.value)} className={voucherInputClass} />
                </div>
            </header>
            <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
                <VoucherStats items={[
                    { label: 'أنواع النماذج', value: String(forms.length), tone: 'navy' },
                    { label: 'إجمالي المحفوظة', value: archiveLoading ? '…' : String(records.length), tone: 'teal' },
                    { label: 'مسودات', value: archiveLoading ? '…' : String(records.filter(r => r.status === 'draft').length) },
                    { label: 'معتمدة', value: archiveLoading ? '…' : String(records.filter(r => r.status === 'approved').length) },
                ]} />
                <section className="rounded-md border border-slate-300 bg-white p-3">
                    <h2 className="mb-2.5 inline-block border-b-2 border-brand-teal pb-2 text-sm font-black text-brand-navy">إنشاء نموذج جديد</h2>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {forms.map(form => (
                            <button key={form.id} type="button" onClick={() => openNew(form.id)}
                                className="flex min-h-11 items-center gap-2.5 rounded border border-slate-300 bg-white px-3 py-2 text-start transition hover:bg-brand-teal-soft">
                                <span className="grid h-9 w-9 shrink-0 place-items-center rounded bg-brand-teal-soft text-brand-teal"><form.icon size={18} /></span>
                                <span className="min-w-0"><b className="block break-words text-brand-navy">{form.title}</b>
                                <span className="text-[11px] font-bold text-slate-500">إنشاء نموذج جديد</span></span>
                            </button>
                        ))}
                    </div>
                </section>
                <section className="overflow-hidden rounded-md border border-slate-300 bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-3 py-2">
                        <h2 className="inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">أرشيف النماذج</h2>
                        <span aria-live="polite" className="text-xs font-extrabold text-slate-500">{visibleRecords.length} من {records.length} نموذج</span>
                    </div>
                    <div className="grid gap-2 border-b border-slate-300 p-3 sm:grid-cols-3">
                        <div><label className={voucherLabelClass}>نوع النموذج</label>
                            <select aria-label="تصفية حسب نوع النموذج" value={archiveType} onChange={event => setArchiveType(event.target.value)} className={voucherInputClass}>
                                <option value="all">كل النماذج</option>
                                {forms.map(form => <option key={form.id} value={form.id}>{form.title}</option>)}
                            </select></div>
                        <div><label className={voucherLabelClass}>الحالة</label>
                            <select aria-label="تصفية حسب حالة النموذج" value={archiveStatus} onChange={event => setArchiveStatus(event.target.value)} className={voucherInputClass}>
                                <option value="all">كل الحالات</option><option value="draft">المسودات</option><option value="approved">المعتمدة</option>
                            </select></div>
                        <div className="flex items-end"><button type="button" onClick={() => { setArchiveSearch(''); setArchiveType('all'); setArchiveStatus('all'); }} className={voucherBtnClass}>إعادة ضبط التصفية</button></div>
                    </div>
                    {error && !selectedForm && <div role="alert" className="m-3 flex flex-wrap items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800"><span className="flex-1">{error}</span><button type="button" onClick={loadArchive} disabled={archiveLoading} className={voucherBtnClass}>{archiveLoading ? 'جارٍ التحميل…' : 'إعادة المحاولة'}</button></div>}
                    {archiveLoading && <p role="status" className="px-3 py-8 text-center font-bold text-slate-500">{archiveSlow ? 'ما زال تحميل الأرشيف جاريًا؛ الاتصال بطيء. انتظر أو أعد المحاولة بعد قليل…' : 'جارٍ تحميل الأرشيف…'}</p>}
                    {!archiveLoading && visibleRecords.length === 0 && (
                        <p className="px-3 py-10 text-center font-black text-slate-500">{records.length === 0 ? 'لا توجد نماذج محفوظة بعد.' : 'لا توجد نماذج تطابق البحث أو التصفية.'}</p>
                    )}
                    {!archiveLoading && visibleRecords.length > 0 && <>
                        <div className="hidden overflow-x-auto md:block">
                            <table className="w-full min-w-[760px] border-collapse">
                                <thead><tr>
                                    <th className={voucherThClass}>النموذج</th><th className={voucherThClass}>النوع</th>
                                    <th className={voucherThClass}>الحالة</th><th className={voucherThClass}>آخر تحديث</th><th className={voucherThClass}>إجراء</th>
                                </tr></thead>
                                <tbody>
                                    {pageSlice(visibleRecords, listPage).map(record => (
                                        <tr key={record.id} className="hover:bg-slate-50">
                                            <td className={`${voucherTdClass} whitespace-normal font-bold text-brand-navy`}>{record.title}</td>
                                            <td className={`${voucherTdClass} whitespace-normal`}>{forms.find(form => form.id === record.formType)?.title || record.formType}</td>
                                            <td className={voucherTdClass}><VoucherBadge tone={record.status === 'approved' ? 'ok' : 'draft'}>{record.status === 'approved' ? 'معتمد' : 'مسودة'}</VoucherBadge></td>
                                            <td className={`${voucherTdClass} tabular-nums`}>{new Date(record.updatedAt).toLocaleDateString('ar-SA')}</td>
                                            <td className={`${voucherTdClass} whitespace-normal`}>{recordActions(record)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="divide-y divide-slate-200 md:hidden">
                            {pageSlice(visibleRecords, listPage).map(record => (
                                <article key={record.id} className="space-y-2 p-3">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <b className="min-w-0 break-words text-brand-navy">{record.title}</b>
                                        <VoucherBadge tone={record.status === 'approved' ? 'ok' : 'draft'}>{record.status === 'approved' ? 'معتمد' : 'مسودة'}</VoucherBadge>
                                    </div>
                                    <p className="text-xs font-bold text-slate-500">{forms.find(form => form.id === record.formType)?.title} · {new Date(record.updatedAt).toLocaleDateString('ar-SA')}</p>
                                    {recordActions(record)}
                                </article>
                            ))}
                        </div>
                        <ListPager total={visibleRecords.length} page={listPage} onPage={setListPage} />
                    </>}
                </section>
            </div>
            <nav aria-label="تنقل النماذج" className="fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                <span className="flex-1 bg-brand-teal/40 px-1 py-3 text-center text-xs font-extrabold text-white">النماذج</span>
                <button type="button" onClick={() => openNew('elevator-survey')} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale">مقايسة جديدة</button>
            </nav>
        </>) : (
            <div className="print:block">
                <header className="no-print sticky top-0 z-20 border-b border-slate-300 bg-white px-3 py-2">
                    <div className="mx-auto flex max-w-[1100px] flex-wrap items-center gap-2">
                        <button type="button" onClick={async () => { if (dirty && !(await confirmAction({ title: 'الرجوع إلى القائمة', message: 'توجد تعديلات غير محفوظة ستفقدها عند الرجوع.', confirmLabel: 'فقد التعديلات والرجوع', danger: true }))) return; setSelectedForm(null); }} className={voucherBtnClass}>
                            <ArrowLeft size={15} /> رجوع للقائمة
                        </button>
                        <h1 className="m-0 min-w-0 flex-1 truncate text-[15px] font-black text-brand-navy">{currentRecord?.title || forms.find(f => f.id === selectedForm)?.title}</h1>
                        <div className="flex flex-wrap gap-1.5">
                            {currentRecord?.status !== 'approved' && <button type="button" onClick={() => void saveCurrent()} disabled={busy} className={voucherBtnPrimaryClass}><Save size={15} /> {busy ? 'جارٍ الحفظ…' : 'حفظ المسودة'}</button>}
                            {currentRecord?.status !== 'approved' && <button type="button" onClick={() => void saveCurrent('approved')} disabled={busy} className={voucherBtnClass}>اعتماد النموذج</button>}
                            {currentRecord?.status === 'approved' && <button type="button" onClick={() => { setCurrentId(null); setCurrentRecord(null); setDirty(true); setPreparedFile(null); }} className={voucherBtnClass}>نسخة جديدة</button>}
                            <button type="button" title={dirty ? 'احفظ النموذج أولًا لتفعيل الطباعة' : 'طباعة النموذج'} onClick={handlePrint} disabled={printDisabled} className={voucherBtnNavyClass}><Printer size={15} /> طباعة النموذج</button>
                        </div>
                    </div>
                </header>
                <div className="mx-auto grid max-w-[1100px] gap-3 p-3 pb-20 sm:pb-3 print:block print:max-w-none print:p-0">
                    <p role="status" className={`no-print rounded border px-3 py-1.5 text-xs font-bold ${dirty ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
                        {busy ? 'جارٍ حفظ النموذج…' : dirty ? 'احفظ النموذج أولًا لتفعيل الطباعة والمشاركة.' : 'النموذج محفوظ. الطباعة والمشاركة متاحتان.'}
                    </p>
                    {error && <p role="alert" className="no-print rounded border border-red-200 bg-red-50 px-3 py-2 font-bold text-red-800">{error}</p>}
                    <section className="no-print rounded-md border border-slate-300 bg-white p-3">
                        <h2 className="mb-2.5 inline-block border-b-2 border-brand-teal pb-2 text-sm font-black text-brand-navy">مشاركة PDF</h2>
                        <div className="flex flex-wrap items-end gap-2">
                            <div className="min-w-[220px] flex-1">
                                <label className={voucherLabelClass}>رقم واتساب أو بريد المستلم (اختياري)</label>
                                <input aria-label="رقم واتساب دولي أو بريد المستلم" placeholder="05xxxxxxxx أو name@company.com" value={shareRecipient} onChange={event => setShareRecipient(event.target.value)} dir="ltr" className={voucherInputClass} />
                            </div>
                            <button type="button" title={dirty ? 'احفظ النموذج أولًا' : 'مشاركة عبر واتساب'} onClick={() => void handleShare('whatsapp')} disabled={printDisabled} className={voucherBtnClass}>{sharing ? 'جارٍ تجهيز PDF…' : 'واتساب'}</button>
                            <button type="button" title={dirty ? 'احفظ النموذج أولًا' : 'مشاركة عبر البريد'} onClick={() => void handleShare('email')} disabled={printDisabled} className={voucherBtnClass}><Mail size={15} /> بريد إلكتروني</button>
                            <button type="button" title={dirty ? 'احفظ النموذج أولًا' : 'تجهيز PDF للمشاركة المباشرة'} onClick={() => void prepareShare()} disabled={printDisabled} className={voucherBtnClass}>{sharing ? 'جارٍ تجهيز PDF…' : 'تجهيز PDF للمشاركة'}</button>
                            {preparedFile && !dirty && typeof navigator.canShare === 'function' && navigator.canShare({ files: [preparedFile] }) &&
                                <button type="button" onClick={() => void sharePrepared()} className={voucherBtnPrimaryClass}>مشاركة الملف</button>}
                        </div>
                        {shareMessage && <p role="status" className="mt-2 rounded border border-brand-teal/40 bg-brand-teal-soft px-3 py-2 font-bold text-brand-teal-dark">{shareMessage}</p>}
                        {shareUrl && <a href={shareUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block font-extrabold text-brand-teal underline">فتح واتساب لإرفاق الملف</a>}
                    </section>
                    <div onInput={() => { setPreparedFile(null); if (currentRecord?.status !== 'approved') setDirty(true); }}
                         onChange={() => { setPreparedFile(null); if (currentRecord?.status !== 'approved') setDirty(true); }}
                         id="printable-area" style={voucherFontStyle}
                         className="jf-print-doc jf-form-sheet relative mx-auto w-full max-w-[860px] rounded-md border border-slate-400 bg-white text-brand-ink print:max-w-none print:border-0">
                        {selectedForm === 'elevator-survey' && dirty && <div className="jf-draft-banner m-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">مسودة غير محفوظة — احفظ النموذج أولًا</div>}
                        {selectedForm === 'elevator-survey' && <ElevatorSurveyForm config={config} data={Object.fromEntries(
                            Object.entries(formData).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
                        )} onChange={setFormData} customers={customers} />}
                        {selectedForm === 'readiness' && renderReadinessForm()}
                        {selectedForm === 'maintenance' && renderMaintenanceForm()}
                        {selectedForm === 'handover' && renderHandoverForm()}
                        {selectedForm === 'delivery' && renderDeliveryForm()}
                    </div>
                </div>
                <nav aria-label="تنقل النموذج" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                    <button type="button" onClick={async () => { if (dirty && !(await confirmAction({ title: 'الرجوع إلى القائمة', message: 'توجد تعديلات غير محفوظة ستفقدها عند الرجوع.', confirmLabel: 'فقد التعديلات والرجوع', danger: true }))) return; setSelectedForm(null); }} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale">القائمة</button>
                    {currentRecord?.status !== 'approved'
                        ? <button type="button" disabled={busy} onClick={() => void saveCurrent()} className="flex-1 bg-brand-teal/40 px-1 py-3 text-xs font-extrabold text-white disabled:opacity-50">{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
                        : <span className="flex-1 bg-brand-teal/40 px-1 py-3 text-center text-xs font-extrabold text-white">معتمد</span>}
                    <button type="button" disabled={printDisabled} onClick={handlePrint} className="flex-1 px-1 py-3 text-xs font-extrabold text-brand-navy-pale disabled:opacity-40">طباعة</button>
                </nav>
            </div>
        )}
    </div>
  );
};
