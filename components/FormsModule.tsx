import React, { useState, useEffect } from 'react';
import { FileText, Printer, ArrowLeft, CheckSquare, AlertTriangle, CheckCircle2, Truck, Phone, Mail, MapPin, Globe, Save, Trash2 } from 'lucide-react';
import { CompanyConfig } from '../types';
import { ElevatorSurveyForm } from './ElevatorSurveyForm';
import { useSales } from '../contexts/SalesContext';
import { FormRecord, listFormRecords, saveFormRecord, deleteFormRecord } from '../services/formRecords';
import { shareFormDocument, generatePdfBlob } from '../lib/pdfShareService';
import { normalizeWhatsAppPhone } from '../lib/whatsappShare';

const INITIAL_CONFIG: CompanyConfig = {
  taxNumber: '',
    logo: null,
    stamp: null,
    headerTitle: 'جيلكو للمصاعد',
    headerSubtitle: 'Jilco Elevators Co.',
    footerText: '',
    contactPhone: '',
    contactEmail: '',
    bankAccounts: []
};

export const FormsModule: React.FC = () => {
  const [selectedForm, setSelectedForm] = useState<string | null>(null);
  const [config, setConfig] = useState<CompanyConfig>(INITIAL_CONFIG);
  const { customers } = useSales();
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
  const [archiveType, setArchiveType] = useState('all');
  const [archiveStatus, setArchiveStatus] = useState('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    void listFormRecords().then(setRecords).catch(() => setError('تعذر تحميل أرشيف النماذج. حاول تحديث الصفحة.')).finally(() => setArchiveLoading(false));
  }, []);

  useEffect(() => {
    const savedConfig = localStorage.getItem('jilco_quote_data');
    if (savedConfig) {
      try {
        const parsed = JSON.parse(savedConfig);
        if (parsed.config) setConfig(parsed.config);
      } catch (e) {}
    }
  }, []);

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

  const handlePrint = () => window.print();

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
    setPreparedFile(null);
    setCurrentId(null);
    setCurrentRecord(null);
    setFormData({});
    setError('');
    setSelectedForm(formType);
  };

  const openRecord = (record: FormRecord) => {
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
      const search = archiveSearch.trim().toLocaleLowerCase();
      return !search || [record.title, forms.find(form => form.id === record.formType)?.title, String(record.data.customer || ''), String(record.data.surveyNumber || '')]
        .some(value => String(value || '').toLocaleLowerCase().includes(search));
    })
    .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt));

  // --- Shared Header & Footer Components ---
  const FormHeader = ({ title }: { title: string }) => (
    <>
      <div className="flex justify-between items-center border-b-2 border-jilco-100 pb-4 mb-4 h-[140px] shrink-0">
        <div className="w-1/3 text-right">
          <h1 className="text-2xl font-black text-jilco-900 mb-0.5">{config.headerTitle || 'جيلكو للمصاعد'}</h1>
          <p className="text-[10px] font-bold text-gray-500 mb-3">{config.headerSubtitle || 'للمصاعد والسلالم الكهربائية'}</p>
          <div className="text-[9px] text-gray-400 font-bold border-r-2 border-gold-500 pr-2 leading-tight">
            <p>سجل تجاري: ١٠١٠٧٢٤٥٨٢</p>
            <p>الرقم الضريبي: ٣١٠٢٤٥٦٧٨٩٠٠٠٠٣</p>
          </div>
        </div>
        <div className="w-1/3 flex justify-center">
          {config.logo ? (
            <img src={config.logo} alt="Logo" className="h-28 w-auto object-contain" />
          ) : (
            <div className="h-24 w-24 bg-gray-50 border border-dashed border-gray-200 rounded-full flex items-center justify-center text-[8px] text-gray-300 uppercase">Logo</div>
          )}
        </div>
        <div className="w-1/3 text-left flex flex-col items-end" dir="ltr">
          <h2 className="text-lg font-black text-jilco-900 tracking-tighter">JILCO ELEVATORS</h2>
          <div className="mt-3 space-y-1">
            <div className="flex items-center gap-2 text-[10px] font-black text-gray-700 bg-gray-50 px-2 py-1 rounded-l-full border-r-2 border-jilco-600">
                <span>{config.contactPhone}</span>
                <Phone size={10} className="text-jilco-600"/>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-black text-gray-700 bg-gray-50 px-2 py-1 rounded-l-full border-r-2 border-gold-500">
                <span>{config.contactEmail}</span>
                <Mail size={10} className="text-gold-600"/>
            </div>
          </div>
        </div>
      </div>
      
      <div className="text-center mb-6 relative shrink-0">
          <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-gray-300"></div></div>
          <h2 className="relative inline-block px-6 bg-white text-lg font-black text-black border-2 border-black py-1 rounded-lg z-10 shadow-sm">
              {title}
          </h2>
      </div>
    </>
  );

  const FormFooter = () => (
    <footer className="w-full mt-auto pt-4 shrink-0">
        <div className="bg-jilco-900 text-white py-2 px-6 flex justify-between items-center text-[10px] font-bold h-[40px] rounded-lg">
            <div className="flex items-center gap-2">
                <MapPin size={12} className="text-gold-400"/>
                <span>{config.footerText || 'المملكة العربية السعودية - الرياض'}</span>
            </div>
            <div className="flex items-center gap-2" dir="ltr">
                <Globe size={12} className="text-gold-400"/>
                <span>www.jilco-elevators.com</span>
            </div>
        </div>
    </footer>
  );

  const renderHandoverForm = () => (
    <div className="bg-white shadow-2xl w-[210mm] min-h-[297mm] mx-auto p-8 relative flex flex-col border-2 border-black print:shadow-none print:w-[210mm] print:h-[296mm] print:m-0 print:overflow-hidden">
        <FormHeader title="محضر استلام وتشغيل (Handover Certificate)" />

        <div className="border border-black rounded-lg p-5 space-y-5 flex-1 flex flex-col">
            {/* Project Details Grid */}
            <div className="grid grid-cols-2 gap-x-8 gap-y-4 shrink-0">
                <div>
                    <label className="block text-xs font-bold text-black mb-1">اسم العميل</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">المشروع / الموقع</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">نوع المصعد</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">عدد الوقفات</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">تاريخ التشغيل</label>
                    <input type="date" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">حمولة المصعد</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
            </div>

            {/* Checklist Table */}
            <div className="mt-6 flex-1">
                <h3 className="font-bold text-sm mb-3 border-b-2 border-black pb-2 text-black">قائمة الفحص والتسليم</h3>
                <div className="space-y-3">
                    {['غرفة الماكينة (الماكينة، اللوحة، المنظم)', 'الكابينة (الأزرار، الإضاءة، الباب، الإنتركوم)', 'بئر المصعد (الأبواب، السكك، الحبال)', 'التشغيل (الحركة، التوقف، النعومة)'].map((item, idx) => (
                        <div key={idx} className="flex items-center justify-between border-b border-gray-200 pb-2">
                            <span className="text-sm font-bold text-black flex items-center gap-2">
                                <div className="w-1.5 h-1.5 bg-black rounded-full"></div> {item}
                            </span>
                            <div className="flex gap-6">
                                <label className="flex items-center gap-2 text-xs cursor-pointer font-bold"><input type="checkbox" className="w-4 h-4 accent-black" /> سليم</label>
                                <label className="flex items-center gap-2 text-xs cursor-pointer font-bold"><input type="checkbox" className="w-4 h-4 accent-black" /> ملاحظات</label>
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Warranty & Handover Statement */}
            <div className="bg-gray-50 p-4 rounded-lg border border-black text-[10px] leading-loose text-justify mt-4 shadow-sm shrink-0">
                <p className="font-bold mb-1 text-black underline">إقرار الاستلام:</p>
                <p className="text-black font-medium">أقر أنا الموقع أدناه بصفتي (المالك / ممثل المالك) بأنني استلمت المصعد المذكور أعلاه وهو بحالة تشغيلية ممتازة، وتم استلام مفاتيح التشغيل وغرفة الماكينة، وتم تدريبي على كيفية استخدام المصعد في الحالات العادية والطارئة. يبدأ سريان فترة الضمان من تاريخ هذا المحضر.</p>
            </div>
        </div>

        {/* Signatures */}
        <div className="mt-6 grid grid-cols-3 gap-8 shrink-0 mb-4">
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">مهندس التركيب</p>
                <input type="text" className="w-2/3 mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">مدير المشاريع</p>
                <input type="text" className="w-2/3 mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">توقيع العميل</p>
                <input type="text" className="w-2/3 mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
        </div>

        <FormFooter />
    </div>
  );

  const renderDeliveryForm = () => (
    <div className="bg-white shadow-2xl w-[210mm] min-h-[297mm] mx-auto p-8 relative flex flex-col border-2 border-black print:shadow-none print:w-[210mm] print:h-[296mm] print:m-0 print:overflow-hidden">
        <FormHeader title="سند تسليم مواد (Delivery Note)" />

        <div className="border border-black rounded-lg p-5 space-y-5 flex-1 flex flex-col">
            <div className="grid grid-cols-2 gap-x-8 gap-y-4 shrink-0">
                <div>
                    <label className="block text-xs font-bold text-black mb-1">اسم العميل</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">الموقع</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">التاريخ</label>
                    <input type="date" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">رقم السند</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
            </div>

            <div className="mt-4 flex-1">
                <table className="w-full text-xs border-collapse">
                    <thead>
                        <tr className="bg-black text-white">
                            <th className="p-2 border border-black w-10 text-center rounded-tr-lg">#</th>
                            <th className="p-2 border border-black text-right">وصف المادة (Description)</th>
                            <th className="p-2 border border-black w-20 text-center">العدد</th>
                            <th className="p-2 border border-black w-20 text-center">الوحدة</th>
                            <th className="p-2 border border-black w-1/3 text-right rounded-tl-lg">ملاحظات</th>
                        </tr>
                    </thead>
                    <tbody>
                        {[1,2,3,4,5,6,7,8,9,10].map(i => (
                            <tr key={i} className="h-10 border-b border-gray-300">
                                <td className="border-l border-r border-gray-300 p-2 text-center bg-gray-50 text-gray-500">{i}</td>
                                <td className="border-l border-r border-gray-300 p-0"><input type="text" className="w-full h-full p-2 outline-none bg-transparent" /></td>
                                <td className="border-l border-r border-gray-300 p-0"><input type="text" className="w-full h-full p-2 outline-none text-center bg-transparent" /></td>
                                <td className="border-l border-r border-gray-300 p-0"><input type="text" className="w-full h-full p-2 outline-none text-center bg-transparent" /></td>
                                <td className="border-l border-r border-gray-300 p-0"><input type="text" className="w-full h-full p-2 outline-none bg-transparent" /></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <div className="bg-amber-50 p-3 rounded border border-black text-xs text-black shadow-sm mt-auto shrink-0">
                <p className="font-bold flex items-center gap-2 mb-1"><AlertTriangle size={14}/> تنبيه هام:</p>
                <p>يقر المستلم باستلام المواد المذكورة أعلاه بحالة جيدة وكاملة، وتصبح في عهدته ومسؤوليته من لحظة التوقيع.</p>
            </div>
        </div>

        <div className="mt-6 grid grid-cols-3 gap-8 shrink-0 mb-4">
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">أمين المستودع</p>
                <input type="text" className="w-2/3 mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">الناقل / السائق</p>
                <input type="text" className="w-2/3 mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">استلام العميل</p>
                <input type="text" className="w-2/3 mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
        </div>

        <FormFooter />
    </div>
  );

  const renderReadinessForm = () => (
    <div className="bg-white shadow-2xl w-[210mm] min-h-[297mm] mx-auto p-8 relative flex flex-col border-2 border-black print:shadow-none print:w-[210mm] print:h-[296mm] print:m-0 print:overflow-hidden">
        <FormHeader title="قائمة التحقق من جاهزية الموقع (Site Readiness Checklist)" />

        <div className="bg-gray-100 p-4 rounded-lg border border-black mb-4 text-xs shadow-inner shrink-0">
            <p className="font-bold text-black mb-2 flex items-center gap-2"><AlertTriangle size={14}/> تنبيه هام للعميل:</p>
            <p className="leading-relaxed text-black font-medium">لضمان سير أعمال التركيب في الموعد المحدد وبدون تأخير، يرجى التأكد من استيفاء جميع المتطلبات التالية. عدم جاهزية الموقع قد تؤدي إلى تأجيل موعد التركيب وحساب تكاليف إضافية.</p>
        </div>

        <div className="space-y-4 text-sm flex-1">
            <div className="border-2 border-black rounded-xl overflow-hidden">
                <div className="bg-black text-white p-2 font-bold text-xs flex justify-between items-center">
                    <span>1. الأعمال المدنية (Civil Works)</span>
                    <CheckSquare size={14}/>
                </div>
                <div className="p-4 space-y-3">
                    <label className="flex items-start gap-3 p-1 hover:bg-gray-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-black mt-0.5" />
                        <span className="font-bold text-black">نظافة بئر المصعد من المخلفات والخشب ومواد البناء.</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-gray-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-black mt-0.5" />
                        <span className="font-bold text-black">لياسة بئر المصعد من الداخل (إذا كان خرسانة/بلك) وسد الفتحات بشكل كامل.</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-gray-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-black mt-0.5" />
                        <span className="font-bold text-black">تجهيز السقالات (Scaffolding) داخل البئر حسب المواصفات المطلوبة للتركيب.</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-gray-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-black mt-0.5" />
                        <span className="font-bold text-black">توفير غرفة ماكينة (للمصاعد العلوية) مع تهوية وإضاءة وباب محكم الإغلاق.</span>
                    </label>
                </div>
            </div>

            <div className="border-2 border-black rounded-xl overflow-hidden">
                <div className="bg-black text-white p-2 font-bold text-xs flex justify-between items-center">
                    <span>2. الأعمال الكهربائية (Electrical Works)</span>
                    <CheckSquare size={14}/>
                </div>
                <div className="p-4 space-y-3">
                    <label className="flex items-start gap-3 p-1 hover:bg-gray-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-black mt-0.5" />
                        <span className="font-bold text-black">توفير مصدر تيار كهربائي (3 Phase) واصل لغرفة الماكينة/أعلى البئر.</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-gray-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-black mt-0.5" />
                        <span className="font-bold text-black">تركيب القاطع الرئيسي (Circuit Breaker) بالمواصفات المطلوبة (63A/40A).</span>
                    </label>
                    <label className="flex items-start gap-3 p-1 hover:bg-gray-50 rounded cursor-pointer">
                        <input type="checkbox" className="w-5 h-5 accent-black mt-0.5" />
                        <span className="font-bold text-black">توفير إضاءة مؤقتة داخل البئر للعمل بأمان.</span>
                    </label>
                </div>
            </div>
        </div>

        <div className="mt-8 grid grid-cols-2 gap-16 shrink-0 mb-4">
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">مهندس الموقع (جيلكو)</p>
                <input type="text" className="w-full mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">إقرار العميل بالجاهزية</p>
                <input type="text" className="w-full mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
        </div>

        <FormFooter />
    </div>
  );

  const renderMaintenanceForm = () => (
      <div className="bg-white shadow-2xl w-[210mm] min-h-[297mm] mx-auto p-8 relative flex flex-col border-2 border-black print:shadow-none print:w-[210mm] print:h-[296mm] print:m-0 print:overflow-hidden">
        <FormHeader title="نموذج طلب صيانة (Maintenance Request)" />

        <div className="border border-black rounded-lg p-5 space-y-5 flex-1 flex flex-col">
            <div className="grid grid-cols-2 gap-x-8 gap-y-4 shrink-0">
                <div>
                    <label className="block text-xs font-bold text-black mb-1">اسم العميل</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">رقم العقد / المشروع</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">الموقع</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-black mb-1">رقم التواصل</label>
                    <input type="text" className="w-full border-b border-gray-400 py-1 bg-transparent outline-none focus:border-black transition-colors text-sm font-bold text-black" />
                </div>
            </div>

            <div className="shrink-0">
                <label className="block text-xs font-bold text-black mb-2">وصف العطل / المشكلة</label>
                <textarea className="w-full border border-black rounded h-24 p-3 bg-transparent outline-none text-sm font-medium resize-none" placeholder="اكتب وصف المشكلة هنا..."></textarea>
            </div>

            <div className="shrink-0">
                <label className="block text-xs font-bold text-black mb-2">نوع الصيانة المطلوبة</label>
                <div className="flex gap-8 p-3 bg-gray-50 border border-black rounded-lg">
                    <label className="flex items-center gap-3 cursor-pointer"><input type="checkbox" className="w-5 h-5 accent-black" /> <span className="text-sm font-bold text-black">دورية (Periodic)</span></label>
                    <label className="flex items-center gap-3 cursor-pointer"><input type="checkbox" className="w-5 h-5 accent-black" /> <span className="text-sm font-bold text-black">طارئة (Emergency)</span></label>
                    <label className="flex items-center gap-3 cursor-pointer"><input type="checkbox" className="w-5 h-5 accent-black" /> <span className="text-sm font-bold text-black">قطع غيار (Spare Parts)</span></label>
                </div>
            </div>
            
            <div className="mt-4 border border-black rounded-lg p-4 bg-white shadow-sm flex-1">
                <h3 className="font-bold text-sm mb-4 border-b border-gray-300 pb-2 text-black flex items-center gap-2">
                    <FileText size={16}/> تقرير الفني (للاستخدام الداخلي)
                </h3>
                <div className="space-y-4">
                    <div className="flex gap-6">
                        <div className="flex-1"><label className="text-xs text-gray-500 font-bold">تاريخ الزيارة:</label> <input type="date" className="w-full border-b border-gray-400 py-1 outline-none" /></div>
                        <div className="flex-1"><label className="text-xs text-gray-500 font-bold">وقت الوصول:</label> <input type="time" className="w-full border-b border-gray-400 py-1 outline-none" /></div>
                        <div className="flex-1"><label className="text-xs text-gray-500 font-bold">وقت المغادرة:</label> <input type="time" className="w-full border-b border-gray-400 py-1 outline-none" /></div>
                    </div>
                    <div><label className="text-xs text-gray-500 font-bold">الإجراء المتخذ:</label> <input type="text" className="w-full border-b border-gray-400 py-1 outline-none mb-2" /><input type="text" className="w-full border-b border-gray-400 py-1 outline-none" /></div>
                    <div><label className="text-xs text-gray-500 font-bold">قطع الغيار المستخدمة:</label> <input type="text" className="w-full border-b border-gray-400 py-1 outline-none" /></div>
                </div>
            </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-16 shrink-0 mb-4">
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">توقيع الفني</p>
                <input type="text" className="w-2/3 mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
            <div className="text-center">
                <p className="font-bold mb-6 text-black text-xs">مصادقة العميل على الإنجاز</p>
                <input type="text" className="w-2/3 mx-auto border-b border-black text-center outline-none bg-transparent" placeholder="التوقيع" />
            </div>
        </div>

        <FormFooter />
      </div>
  );

  return (
    <div className="flex-1 bg-gray-100 p-4 sm:p-8 overflow-auto h-full animate-fade-in print:p-0 print:bg-white print:overflow-visible">
        {!selectedForm ? (
            <div className="max-w-5xl mx-auto">
                <div className="flex justify-between items-center mb-8">
                    <div>
                        <h1 className="text-2xl font-bold text-jilco-900 flex items-center gap-2">
                            <FileText className="text-gold-500" /> النماذج والمستندات
                        </h1>
                        <p className="text-gray-500 text-sm mt-1">تعبئة النماذج وحفظها وطباعتها</p>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {forms.map(form => (
                        <button 
                            key={form.id}
                            onClick={() => openNew(form.id)}
                            className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm hover:shadow-md transition-all text-right group"
                        >
                            <div className="w-12 h-12 bg-jilco-50 text-jilco-700 rounded-lg flex items-center justify-center mb-4 group-hover:bg-jilco-900 group-hover:text-white transition-colors">
                                <form.icon size={24} />
                            </div>
                            <h3 className="font-bold text-gray-800 group-hover:text-jilco-900">{form.title}</h3>
                            <p className="text-xs text-gray-500 mt-2">إنشاء نموذج جديد</p>
                        </button>
                    ))}
                </div>
                <section className="mt-8 rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-lg font-bold text-jilco-900">أرشيف النماذج</h2>
                        <span className="text-sm text-gray-500">{visibleRecords.length} نموذج</span>
                    </div>
                    <div className="mb-4 grid gap-2 sm:grid-cols-3">
                        <input type="search" aria-label="البحث في أرشيف النماذج" placeholder="ابحث بالعنوان أو العميل أو رقم المقايسة" value={archiveSearch} onChange={event => setArchiveSearch(event.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
                        <select aria-label="تصفية حسب نوع النموذج" value={archiveType} onChange={event => setArchiveType(event.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                            <option value="all">كل النماذج</option>
                            {forms.map(form => <option key={form.id} value={form.id}>{form.title}</option>)}
                        </select>
                        <select aria-label="تصفية حسب حالة النموذج" value={archiveStatus} onChange={event => setArchiveStatus(event.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                            <option value="all">كل الحالات</option><option value="draft">المسودات</option><option value="approved">المعتمدة</option>
                        </select>
                    </div>
                    {error && <p role="alert" className="mb-3 text-red-700">{error}</p>}
                    {archiveLoading && <p role="status" className="text-sm text-gray-500">جارٍ تحميل الأرشيف…</p>}
                    {!archiveLoading && records.length === 0 && <p className="text-sm text-gray-500">لا توجد نماذج محفوظة بعد.</p>}
                    {!archiveLoading && records.length > 0 && visibleRecords.length === 0 && <p className="text-sm text-gray-500">لا توجد نماذج تطابق البحث أو التصفية.</p>}
                    <div className="space-y-2">
                        {visibleRecords.map(record => (
                            <div key={record.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                                <div className="min-w-0 flex-1">
                                    <p className="font-bold">{record.title}</p>
                                    <p className="text-xs text-gray-500">{forms.find(form => form.id === record.formType)?.title} · {record.status === 'approved' ? 'معتمد' : 'مسودة'} · {new Date(record.updatedAt).toLocaleDateString('ar-SA')}</p>
                                </div>
                                <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                                    <button type="button" onClick={() => openRecord(record)} className="rounded-lg bg-jilco-900 px-3 py-2 text-sm font-bold text-white">فتح</button>
                                    {record.status === 'draft' ? <button type="button" title="حذف المسودة" disabled={deletingId === record.id} onClick={async () => {
                                        if (!window.confirm('حذف المسودة نهائياً؟ لن يمكن استعادتها.')) return;
                                        setDeletingId(record.id);
                                        setError('');
                                        try { await deleteFormRecord(record.id); setRecords(previous => previous.filter(item => item.id !== record.id)); }
                                        catch (cause) { setError(cause instanceof Error ? cause.message : 'تعذر حذف المسودة. حدّث الأرشيف وأعد المحاولة.'); }
                                        finally { setDeletingId(null); }
                                    }} className="rounded-lg border p-2 text-red-700 disabled:opacity-50">{deletingId === record.id ? 'جارٍ الحذف…' : <Trash2 size={16} />}</button> : <span className="self-center text-xs text-gray-500">نسخة معتمدة محفوظة</span>}
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
            </div>
        ) : (
            <div className="max-w-[210mm] mx-auto print:w-full print:max-w-none">
                <div className="flex flex-wrap gap-3 justify-between items-center mb-6 print:hidden">
                    <button onClick={() => setSelectedForm(null)} className="flex items-center gap-2 text-gray-600 hover:text-gray-900 font-bold bg-white px-4 py-2 rounded-lg shadow-sm">
                        <ArrowLeft size={18} /> رجوع للقائمة
                    </button>
                    <div className="flex flex-wrap gap-2">
                        {currentRecord?.status !== 'approved' && <button onClick={() => void saveCurrent()} disabled={busy} className="flex items-center gap-2 rounded-lg bg-green-700 px-4 py-2 font-bold text-white disabled:opacity-50"><Save size={18} /> {busy ? 'جارٍ الحفظ…' : 'حفظ المسودة'}</button>}
                        {currentRecord?.status !== 'approved' && <button onClick={() => void saveCurrent('approved')} disabled={busy} className="rounded-lg border border-jilco-900 bg-white px-4 py-2 font-bold text-jilco-900 disabled:opacity-50">اعتماد النموذج</button>}
                        {currentRecord?.status === 'approved' && <button type="button" onClick={() => { setCurrentId(null); setCurrentRecord(null); }} className="rounded-lg border px-4 py-2 font-bold">نسخة جديدة</button>}
                        <button onClick={handlePrint} className="flex items-center gap-2 bg-jilco-900 text-white px-4 py-2 rounded-lg font-bold shadow-md hover:bg-jilco-800"><Printer size={18} /> طباعة النموذج</button>
                        <button type="button" onClick={() => void handleShare('whatsapp')} disabled={sharing} className="rounded-lg border bg-white px-4 py-2 font-bold text-green-800 disabled:opacity-50">{sharing ? 'جارٍ تجهيز PDF…' : 'واتساب'}</button>
                        <button type="button" onClick={() => void handleShare('email')} disabled={sharing} className="rounded-lg border bg-white px-4 py-2 font-bold text-jilco-900 disabled:opacity-50"><Mail size={16} className="inline" /> بريد إلكتروني</button>
                    </div>
                </div>
                {error && <p role="alert" className="mb-3 rounded bg-red-50 p-3 text-red-700 print:hidden">{error}</p>}
                <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
                  <input aria-label="رقم واتساب دولي أو بريد المستلم" placeholder="رقم واتساب دولي أو بريد المستلم (اختياري)" value={shareRecipient} onChange={event => setShareRecipient(event.target.value)} dir="ltr" className="rounded border p-2 text-sm" />
                  <button type="button" onClick={() => void prepareShare()} disabled={sharing} className="rounded border bg-white px-3 py-2 font-bold disabled:opacity-50">{sharing ? 'جارٍ تجهيز PDF…' : 'تجهيز PDF للمشاركة المباشرة'}</button>
                  {preparedFile && typeof navigator.canShare === 'function' && navigator.canShare({ files: [preparedFile] }) && <button type="button" onClick={() => void sharePrepared()} className="rounded bg-green-700 px-3 py-2 font-bold text-white">مشاركة الملف</button>}
                </div>
                {shareMessage && <p role="status" className="mb-3 rounded bg-blue-50 p-3 text-blue-900 print:hidden">{shareMessage}</p>}
                {shareUrl && <a href={shareUrl} target="_blank" rel="noopener noreferrer" className="mb-3 block font-bold text-blue-700 underline print:hidden">فتح واتساب لإرفاق الملف</a>}
                <div onInput={() => setPreparedFile(null)} onChange={() => setPreparedFile(null)} id="printable-area" className="print:w-full">
                    {selectedForm === 'elevator-survey' && <ElevatorSurveyForm config={config} data={Object.fromEntries(
                        Object.entries(formData).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
                    )} onChange={setFormData} customers={customers} />}
                    {selectedForm === 'readiness' && renderReadinessForm()}
                    {selectedForm === 'maintenance' && renderMaintenanceForm()}
                    {selectedForm === 'handover' && renderHandoverForm()}
                    {selectedForm === 'delivery' && renderDeliveryForm()}
                </div>
            </div>
        )}
    </div>
  );
};
