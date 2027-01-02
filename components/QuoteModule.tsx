import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Sidebar } from './Sidebar.tsx';
import { ShareButton } from './ShareButton.tsx';
import { QuotePreview } from './QuotePreview.tsx';
import { QuoteItem, QuoteDetails, CompanyConfig, TechnicalSpecs } from '../types.ts';
import { ArrowRight, Plus, Search, Trash2, Edit, Printer, Send, CheckCircle2, XCircle, Copy, FileSignature, ReceiptText, Download, Save } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { useData } from '../contexts/DataContext.tsx';
import { loggerService } from '../services/loggerService.ts';
import { openPdfForPrinting } from '../lib/pdfShareService.ts';
import { voucherBtnClass, voucherBtnNavyClass, voucherBtnPrimaryClass, voucherFontStyle, voucherIconBtnClass, voucherInputClass, voucherTdClass, voucherThClass, VoucherBadge } from './VoucherPrint.tsx';
import { QUOTE_STATUS_LABELS, appendQuoteHistory, canConvertQuote, displayQuoteStatus, effectiveQuoteStatus, isQuoteLocked, nextQuoteNumber, normalizeQuoteDetails, normalizeQuoteItems, quoteAmounts, quoteConversionState, quoteExpiryDate, quoteVersionNumber } from '../lib/quotes.mjs';
import { contractAmountsFromBeforeTax, nextContractNumber } from '../lib/contracts.mjs';
import { supabase } from '../services/supabaseClient';
import { cloudService } from '../services/cloudService.ts';
import { useConfirm } from './AppFeedback.tsx';

interface SavedQuote { id: string; details: QuoteDetails; items: QuoteItem[]; techSpecs: TechnicalSpecs; lastModified: string; }
const money = (v:number)=>v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const EMPTY_SPECS: TechnicalSpecs = { elevatorType:'',capacity:'',speed:'',stops:'',driveType:'',controlSystem:'',powerSupply:'',cabin:'',doors:'',externalDoors:'',machineRoom:'',rails:'',ropes:'',safety:'',emergency:'' };

const DEFAULT_TERMS = `1. مدة صلاحية هذا العرض وفق المدة الموضحة في بيانات العرض.
2. الضمان:
   - يشمل الضمان استبدال القطع المعيبة مصنعياً مجاناً خلال فترة الضمان.
   - لا يشمل الضمان الأعطال الناتجة عن سوء الاستخدام، تذبذب التيار الكهربائي، أو الكوارث الطبيعية.
   - يسقط الضمان في حال قيام طرف ثالث بأي أعمال صيانة أو تعديل على المصعد.
3. الملكية:
   - تظل المواد ملكاً للمؤسسة حتى سداد كامل قيمة العقد، ولا يحق للعميل التصرف بها قبل ذلك.`;

const DEFAULT_HANDOVER = `1. تقوم المؤسسة بإخطار العميل بإنتهاء أعمال التركيب والتشغيل للمصعد وأنه جاهز للإستخدام ويتم تسليم المصعد للعميل عن طريق كتاب خطي للتوقيع من الطرفين.

2. في حال عدم قيام العميل باستلام المصعد في مدة أقصاها ثلاثون يوماً (٣٠) يوم من تاريخ إخطار العميل سواء بالإتصال أو عن طريق رسالة واتس أب للجوال المدون في العقد حينها تعتبر المدة التي تليها من الصيانة المجانية ويعتبر المصعد قد سلم للعميل.

3. تخلي المؤسسة مسؤوليتها عن أي أضرار ناتجة عن عدم تمكين فريق الصيانة من عمل الصيانة الدورية للمصعد أو أي أضرار تنتج للمصعد.

4. مدة ضمان أعمال التركيب وفق المدة الموضحة في بيانات العرض. وتُحدد مدة الصيانة المجانية وتغطية قطع الغيار في العقد النهائي.

5. مدة ضمان الماكينة (حسب المدة المحددة في جدول فترات الضمان) ضد عيوب الصنع من تاريخ تسليم المصعد بشرط أن تتم الصيانة للمصعد عن طريق المؤسسة بعد إنتهاء الفترة المجانية بعقود منفصلة.

6. عند عدم تجديد عقد الصيانة بمدة أقصاها ثلاثون يوماً (٣٠) يوم) من إنتهاء الفترة المجانية يسقط حق العميل في ضمان الماكينة ويتحمل العميل نفقات الإصلاح، يستمر الضمان عن طريق عقود سنوية يتفق عليها.

7. لا تضمن المؤسسة الأضرار التي يسببها الغير بشكل مقصود أو في حال وصول الماء لأجزاء المصعد أو في حال استخدام مواد كيمائية في التنظيف.`;

const DEFAULT_FEATURES = [
    "نظام تحكم وتشغيل ذكي للمصعد مع إتصال إنتركوم.",
    "جهاز الوقاية من الحمولة الزائدة وتوقف المصعد مع إشارة ضوئية (OPD).",
    "إضاءة طوارئ تعمل داخل العربة عند انقطاع التيار الكهربائي.",
    "جرس إشعار (Gong) عند وصول الصاعدة للدور المطلوب.",
    "أزرار فتح وإغلاق الباب.",
    "مسند (درابزين) على جدار عربة المصعد.",
    "جدران عربة المصعد مكسية بخامات الإستانلس ستيل المقاوم للصدأ.",
    "إمكانية الربط بجهاز الإنذار والحريق في المبنى (BMS).",
    "درابزين حماية فوق العربة (Car Top Safety Guard).",
    "جرس إنذار للطوارئ.",
    "توقيت زمني لفصل المروحة والإضاءة أوتوماتيكياً عند عدم الإستعمال.",
    "توقف المصعد بالدور الأرضي (الدور الرئيسي) أوتوماتيكياً.",
    "أجهزة حماية الموتور عند إنعكاس أحد أوجه التيار أو زيادته.",
    "مبينات لبيان حركة وموقع الصاعدة لجميع الأدوار.",
    "مروحة تهوية ذات قوة دفع بكفاءة عالية.",
    "إعادة تسوية المصعد بمستوى الدور عند توفر الطاقة.",
    "تشخيص أوتوماتيكي لحساس الباب يمنع فتح أي دور عند عدم وجود العربة.",
    "الهبوط بأمان (Safe Landing).",
    "محكم سرعة (Governor) مع جير الأمان التدريجي.",
    "محكم السرعة الزائدة يعمل أوتوماتيكياً في حال زيادة السرعة.",
    "سوستة امتصاص الصدمات (Buffers) داخل الحفرة للعربة والوزن.",
    "باب أوتوماتيكي بالكامل يعمل بنظام (VVVF).",
    "حساس للباب بأشعة متعددة (MBS) لإعادة فتح الأبواب عند إعتراضها.",
    "بطارية طوارئ (ARD) لإنزال المصعد لأقرب وقفة في حال انقطاع التيار.",
    "محرك (Gearless) عالي الكفاءة وموفر للطاقة.",
    "مشغل مصعد (Drive) بنظام VVVF يعطي كفاءة عالية ونعومة في الحركة.",
    "الوزن المعاكس مع ثقل من الحديد الزهر المتين.",
    "سكك (T-section) مع أحذية توجيه ذات جودة عالية.",
    "حبال جر فولاذية مصنوعة خصيصاً للمصاعد.",
    "مفاتيح نهاية المشوار في الأعلى والأسفل لمنع تجاوز الأدوار.",
    "لوحات تشغيل بالعربة (هاتف طوارئ، مفتاح إنارة ومروحة، كاميرات)."
];

// --- NEW DEFAULTS FOR OBLIGATIONS PAGE ---
const DEFAULT_FIRST_PARTY = `توريد وتركيب وتشغيل المصاعد بحسب الموصفات الفنية المعتمدة وذلك بحسب المدة المتفق عليها.
فتح الفتحات اللازمة لعلب الطلبات الخارجية.
عمل الإختبارات المطلوبة بعد الانتهاء من التركيب والتشغيل للتأكد من سلامة المصاعد وتقديم شهادة بذلك.
تقديم شهادة الضمان للمصاعد بعد تشغيل المصاعد وإستلام الدفعة الأخيرة.
توفير طرف ثالث لفحص المصاعد بعد الإنتهاء من التركيب والتشغيل عند الطلب.`;

const DEFAULT_SECOND_PARTY = `تجهيز البئر بالكامل قبل البدء في التركيب بأسبوع على الأقل.
تركيب كابل ١٦ مم و قاطع ٦٠ أمبير بالدور الأخير للمصعد.
تحديد المنسوب النهائي للبلاط قبل تركيب الأبواب.
جميع أعمال التكسيير والتشطيب والتلييس والتقفيل على الأبواب وجوانبها وأعمال الجسور المعدنية داخل بئر المصعد.
تأمين مكان جاف لحفظ المواد طوال فترة التركيب.
تأمين السكن المناسب للفنيين ومهندس المشروع خلال فترة التركيب والتشغيل.`;

const DEFAULT_DURATION = `60 يوماً`;

// Business dates follow Asia/Riyadh regardless of the device timezone.
const localDateString = (date = new Date()) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);


export const QuoteModule: React.FC = () => {
    const confirmAction = useConfirm();
    const { currentUser } = useAuth();
    const { quotes, customers, invoices, saveQuote, deleteQuote, reserveInvoiceNumber, setInvoices } = useSales();
    const { contracts, saveProjectRecord } = useProject();
    const { config: globalConfig } = useData();
    const [viewMode, setViewMode] = useState<'list'|'editor'|'preview'>('list');
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [customerFilter, setCustomerFilter] = useState('');
    const [dateFrom, setDateFrom] = useState(''); const [dateTo, setDateTo] = useState('');
    const [archivePage, setArchivePage] = useState(1);
    const [currentQuoteId, setCurrentQuoteId] = useState<string|null>(null);
    const [items, setItems] = useState<QuoteItem[]>([]);
    const [snapshot, setSnapshot] = useState('');
    const [migrated, setMigrated] = useState(()=>localStorage.getItem('jilco_quotes_migrated')==='1');
    const saveInProgress = useRef(false); const converting = useRef(false); const draftId = useRef<string|null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [itemError, setItemError] = useState<{index:number;message:string}|null>(null);
    const [details, setDetails] = useState<QuoteDetails>({ number:'',date:'',customerName:'',customerAddress:'',projectName:'',validity:'15 يوماً',validityDays:15,taxRate:15,status:'draft',version:1,history:[],warrantyInstallation:'2',warrantyMotor:'5',paymentTerms:[],termsAndConditions:DEFAULT_TERMS,features:DEFAULT_FEATURES,handoverAndWarranty:DEFAULT_HANDOVER,firstPartyObligations:DEFAULT_FIRST_PARTY,secondPartyObligations:DEFAULT_SECOND_PARTY,worksDuration:DEFAULT_DURATION });
    const [techSpecs, setTechSpecs] = useState<TechnicalSpecs>(EMPTY_SPECS);
    const [config, setConfig] = useState<CompanyConfig>({ logo:null,stamp:null,headerTitle:'جيلكو للمصاعد',headerSubtitle:'JEELCO ELEVATORS',taxNumber:'311834758800003',commercialRegistration:'1010925780',footerText:'',contactPhone:'',contactEmail:'',bankAccounts:[] });
    useEffect(()=>{ if(globalConfig && Object.keys(globalConfig).length) setConfig(globalConfig); },[globalConfig]);

    const normalizedQuotes: SavedQuote[] = useMemo(()=>quotes.map((q:any)=>({ ...q, details: (normalizeQuoteDetails as any)(q.details||{}), items: (normalizeQuoteItems as any)(q.items||[]), techSpecs: q.techSpecs||EMPTY_SPECS })),[quotes]);
    const dirty = snapshot !== '' && JSON.stringify({details,items,techSpecs}) !== snapshot;
    const currentEff = effectiveQuoteStatus(details, localDateString());
    const locked = isQuoteLocked(details) || currentEff === 'expired' || currentEff === 'converted';
    const canPrint = Boolean(currentQuoteId) && !dirty;

    // Ctrl+P must not print an unsaved draft preview.
    useEffect(() => {
        const blockDraftPrint = (event: KeyboardEvent) => {
            if (viewMode !== 'list' && !canPrint
                && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
                event.preventDefault();
                alert('احفظ العرض أولًا؛ لا تُطبع المسودة.');
            }
        };
        window.addEventListener('keydown', blockDraftPrint);
        return () => window.removeEventListener('keydown', blockDraftPrint);
    });

    // Freshest known copy of a quote, to refuse stale-session transitions.
    const freshQuote = (quote: SavedQuote) => normalizedQuotes.find(q => q.id === quote.id) || quote;
    const staleStatus = (quote: SavedQuote) => {
        const fresh = freshQuote(quote);
        if (fresh.details.status !== quote.details.status) {
            alert(`تغيّرت حالة العرض إلى «${(QUOTE_STATUS_LABELS as Record<string, string>)[fresh.details.status || ''] || fresh.details.status}» في جلسة أخرى؛ حدّث الصفحة قبل المتابعة.`);
            return true;
        }
        return false;
    };

    const openEditor = async (quote: SavedQuote|null) => {
        setItemError(null);
        if (!quote) {
            const newDraftId = crypto.randomUUID();
            draftId.current=newDraftId; setCurrentQuoteId(null); setItems([]); setTechSpecs(EMPTY_SPECS);
            // Server reservation first (sequential across sessions); the
            // local max-sequence is only a fallback when the RPC is absent.
            const reserved = await cloudService.reserveDocumentNumber(
                'quote', Number(localDateString().slice(0, 4)), newDraftId).catch(() => null);
            const d = (normalizeQuoteDetails as any)({ number: reserved || nextQuoteNumber(normalizedQuotes), date: localDateString(), customerName:'',customerAddress:'',projectName:'',validityDays:15,status:'draft',version:1,history:[],warrantyInstallation:'2',warrantyMotor:'5',
                paymentTerms:[{name:'الدفعة الأولى (عند توقيع العقد)',percentage:40},{name:'الدفعة الثانية (عند تركيب السكك والأبواب)',percentage:30},{name:'الدفعة الثالثة (قبل تركيب الكهرباء والمحرك)',percentage:20},{name:'الدفعة الرابعة (عند التسليم والتشغيل)',percentage:10}],
                termsAndConditions:DEFAULT_TERMS,features:DEFAULT_FEATURES,handoverAndWarranty:DEFAULT_HANDOVER,firstPartyObligations:DEFAULT_FIRST_PARTY,secondPartyObligations:DEFAULT_SECOND_PARTY,worksDuration:DEFAULT_DURATION });
            setDetails(d); setSnapshot(JSON.stringify({details:d,items:[],techSpecs:EMPTY_SPECS}));
        } else {
            setCurrentQuoteId(quote.id); setItems(quote.items);
            const d = (normalizeQuoteDetails as any)({ ...quote.details, termsAndConditions: quote.details.termsAndConditions??'', features: quote.details.features??[], handoverAndWarranty: quote.details.handoverAndWarranty??'', firstPartyObligations: quote.details.firstPartyObligations??'', secondPartyObligations: quote.details.secondPartyObligations??'', worksDuration: quote.details.worksDuration??'', paymentTerms: Array.isArray(quote.details.paymentTerms)?quote.details.paymentTerms:[] });
            const specs = quote.techSpecs || EMPTY_SPECS;
            setDetails(d); setTechSpecs(specs); setSnapshot(JSON.stringify({details:d,items:quote.items,techSpecs:specs}));
        }
        setViewMode('editor');
    };

    const validate = (d: QuoteDetails, list: QuoteItem[]) => {
        if (!d.customerId) return 'اختر عميلًا مسجلًا قبل الحفظ.';
        if (!d.date) return 'أدخل تاريخ العرض.';
        if (!(Number(d.validityDays)>0)) return 'أدخل مدة صلاحية بالأيام أكبر من صفر.';
        if (!list.length) return 'أضف بندًا واحدًا على الأقل.';
        const bad = list.findIndex(item=>!item.description?.trim()||!Number.isInteger(item.quantity)||item.quantity<=0||!(item.unitPrice>=0)||(item.discount||0)<0||(item.discount||0)>item.quantity*item.unitPrice+0.01);
        if (bad>=0) { setItemError({index:bad,message:'راجع وصف البند والكمية والسعر والخصم.'}); return 'راجع بنود العرض.'; }
        const terms = d.paymentTerms||[];
        if (!terms.length || terms.some(t=>!t.name?.trim()||!(t.percentage>0)) || Math.abs(terms.reduce((s,t)=>s+t.percentage,0)-100)>0.001)
            return 'راجع جدول الدفعات؛ مجموع النسب يجب أن يساوي 100%.';
        return '';
    };

    const persist = async (d: QuoteDetails, list: QuoteItem[], specs: TechnicalSpecs, id?: string) => {
        const quoteId = id || currentQuoteId || (draftId.current ??= crypto.randomUUID());
        const normalized = (normalizeQuoteDetails as any)({ ...d, expiryDate: quoteExpiryDate(d.date, d.validityDays||15), taxRate: 15 });
        const obj: SavedQuote = { id: quoteId, details: normalized, items: (normalizeQuoteItems as any)(list), techSpecs: specs, lastModified: localDateString() };
        const saved = await saveQuote(quoteId, obj);
        if (!saved) return null;
        return obj;
    };

    const handleSave = async () => {
        if (saveInProgress.current) return;
        if (locked) { alert(currentEff === 'expired' ? 'انتهت صلاحية العرض؛ أنشئ إصدارًا جديدًا بدل تعديله.' : currentEff === 'converted' ? 'العرض محوَّل لعقد/فاتورة؛ أنشئ إصدارًا جديدًا للتعديل.' : 'العرض مقفل بعد الإرسال؛ أنشئ إصدارًا جديدًا للتعديل.'); return; }
        const error = validate(details, items); if (error) { alert(error); return; }
        // Safe numbering: reserve at first save from the highest existing
        // number and retry on collision instead of trusting the draft label.
        if (currentQuoteId) {
            const fresh = normalizedQuotes.find(q => q.id === currentQuoteId);
            if (fresh && fresh.details.status !== 'draft') {
                alert('العرض لم يعد مسودة (تغيّر في جلسة أخرى)؛ أنشئ إصدارًا جديدًا للتعديل.');
                return;
            }
        }
        let number = details.number;
        for (let attempt=0; attempt<5; attempt++) {
            if (!currentQuoteId && attempt > 1) {
                // A transient failure retries the same number first; only a
                // repeated collision steps to the next sequence by one.
                const match = number.match(/^(Q-\d{4}-)(\d+)$/);
                number = match ? `${match[1]}${String(Number(match[2]) + 1).padStart(3, '0')}` : nextQuoteNumber(normalizedQuotes);
            }
            saveInProgress.current=true; setIsSaving(true);
            try {
                const obj = await persist({ ...details, number }, items, techSpecs);
                if (obj) {
                    setCurrentQuoteId(obj.id); setDetails(obj.details); setItems(obj.items);
                    setSnapshot(JSON.stringify({details:obj.details,items:obj.items,techSpecs}));
                    loggerService.addLog(currentUser, currentQuoteId?'تعديل عرض سعر':'إنشاء عرض سعر', `رقم العرض: ${obj.details.number}`, 'عروض الأسعار');
                    alert('تم حفظ العرض بنجاح.');
                    return;
                }
            } finally { saveInProgress.current=false; setIsSaving(false); }
            if (currentQuoteId) break;
        }
        alert('تعذر تأكيد حفظ العرض. تعديلاتك باقية في المحرر؛ تحقق من الاتصال ثم أعد الحفظ.');
    };

    const transition = async (rawQuote: SavedQuote, status: 'sent'|'accepted'|'rejected') => {
        if (staleStatus(rawQuote)) return;
        const quote = freshQuote(rawQuote);
        const allowed = (quote.details.status === 'draft' && status === 'sent')
            || (quote.details.status === 'sent' && (status === 'accepted' || status === 'rejected'));
        if (!allowed) { alert('انتقال الحالة غير مسموح من الحالة الحالية.'); return; }
        if (status === 'sent') { const error = validate(quote.details, quote.items); if (error) { alert(error); return; }
            if (effectiveQuoteStatus(quote.details, localDateString()) === 'expired') { alert('انتهت صلاحية العرض؛ حدّث تاريخه أو مدة صلاحيته في المحرر ثم أرسله، أو أنشئ إصدارًا جديدًا.'); return; } }
        const label = (QUOTE_STATUS_LABELS as Record<string, string>)[status] || status;
        if (!(await confirmAction({
            title: `تغيير حالة العرض ${quote.details.number} إلى «${label}»`,
            message: status === 'sent' ? 'سيُقفل العرض عن التعديل بعد الإرسال.' : `ستتغير حالة العرض إلى «${label}».`,
            confirmLabel: `تغيير الحالة إلى «${label}»`,
            danger: status === 'rejected',
        }))) return;
        const now = new Date().toISOString();
        const d = (normalizeQuoteDetails as any)({ ...quote.details, status,
            sentAt: status==='sent'?now:quote.details.sentAt,
            acceptedAt: status==='accepted'?now:quote.details.acceptedAt,
            rejectedAt: status==='rejected'?now:quote.details.rejectedAt,
            history: appendQuoteHistory(quote.details, label, now) });
        const obj = await persist(d, quote.items, quote.techSpecs, quote.id);
        if (!obj) { alert('تعذر حفظ تغيير الحالة.'); return; }
        if (currentQuoteId===quote.id) { setDetails(obj.details); setSnapshot(JSON.stringify({details:obj.details,items:obj.items,techSpecs:quote.techSpecs})); }
        loggerService.addLog(currentUser, `حالة عرض سعر: ${label}`, `رقم العرض: ${quote.details.number}`, 'عروض الأسعار');
    };

    const newVersion = async (rawQuote: SavedQuote) => {
        if (staleStatus(rawQuote)) return;
        const quote = freshQuote(rawQuote);
        const converted = quoteConversionState(quote.details, invoices, contracts, quote.id);
        if ((converted.invoiceNumber || converted.contractNumber)
            && !(await confirmAction({
                title: 'إنشاء إصدار جديد من عرض محوّل مسبقًا',
                message: `هذا العرض حُوّل مسبقًا${converted.invoiceNumber ? ` إلى فاتورة ${converted.invoiceNumber}` : ''}${converted.contractNumber ? ` إلى عقد ${converted.contractNumber}` : ''}. الإصدار الجديد مستقل، وتحويله مرة أخرى ينشئ مستندًا ثانيًا.`,
                confirmLabel: 'إنشاء إصدار جديد',
                danger: true,
            }))) return;
        const version = (quote.details.version||1)+1;
        const now = new Date().toISOString();
        const d = (normalizeQuoteDetails as any)({ ...quote.details, number: quoteVersionNumber(quote.details.number, version), version,
            parentQuoteId: quote.id, status:'draft', date: localDateString(), expiryDate: undefined,
            sentAt: undefined, acceptedAt: undefined, rejectedAt: undefined,
            convertedInvoiceNumber: undefined, convertedContractNumber: undefined,
            history: appendQuoteHistory(quote.details, `إصدار ${version}`, now) });
        const id = crypto.randomUUID();
        const obj = await persist(d, quote.items, quote.techSpecs, id);
        if (!obj) { alert('تعذر إنشاء الإصدار الجديد.'); return; }
        openEditor(obj);
    };

    const convertToInvoice = async (quote: SavedQuote) => {
        if (converting.current) return; converting.current = true;
        try { await convertToInvoiceInner(quote); } finally { converting.current = false; }
    };
    const parentConverted = (quote: SavedQuote, kind: 'invoice' | 'contract') => {
        const parent = quote.details.parentQuoteId
            ? normalizedQuotes.find(q => q.id === quote.details.parentQuoteId) : null;
        if (!parent) return '';
        const state = quoteConversionState(parent.details, invoices, contracts, parent.id);
        return kind === 'invoice' ? state.invoiceNumber : state.contractNumber;
    };
    const convertToInvoiceInner = async (rawQuote: SavedQuote) => {
        if (staleStatus(rawQuote)) return;
        const quote = freshQuote(rawQuote);
        const check = canConvertQuote(quote.details); if (!check.ok) { alert(check.reason); return; }
        const state = quoteConversionState(quote.details, invoices, contracts, quote.id);
        if (state.invoiceNumber) { alert(`حُوّل العرض مسبقًا إلى فاتورة ${state.invoiceNumber}.`); return; }
        if (!quote.details.customerId) { alert('العرض بلا عميل مسجل؛ اربطه بعميل قبل التحويل.'); return; }
        if (!String(quote.details.customerVatNumber || '').trim()) {
            alert('الفاتورة الضريبية للمنشآت تتطلب الرقم الضريبي للعميل في العرض.'); return;
        }
        if (quoteAmounts(quote.items).grandTotal <= 0.005) { alert('لا يمكن تحويل عرض بإجمالي صفر إلى فاتورة.'); return; }
        const parentInvoice = parentConverted(quote, 'invoice');
        if (!(await confirmAction(parentInvoice
            ? {
                title: 'تحويل العرض إلى فاتورة ثانية',
                message: `الإصدار السابق من هذا العرض حُوّل إلى فاتورة ${parentInvoice}. تحويل هذا الإصدار ينشئ فاتورة ثانية.`,
                confirmLabel: 'إنشاء فاتورة ثانية',
                danger: true,
            }
            : {
                title: `تحويل العرض ${quote.details.number} إلى فاتورة ضريبية`,
                message: 'سيُنشأ مستند فاتورة ضريبية من هذا العرض.',
                confirmLabel: 'تحويل إلى فاتورة',
            }))) return;
        try {
            const number = await reserveInvoiceNumber(Number(localDateString().slice(0, 4)));
            const amounts = quoteAmounts(quote.items);
            const issuedAt = new Date().toISOString();
            const invoice = { number, date: localDateString(), dueDate: quoteExpiryDate(localDateString(),15), supplyDate: localDateString(),
                customerId: quote.details.customerId, customerName: quote.details.customerName,
                customerVatNumber: quote.details.customerVatNumber||'', customerAddress: quote.details.customerAddress||'', customerPhone: quote.details.customerPhone||'',
                items: quote.items, status:'pending', discountAmount:0, isTaxInclusive:false, type:'standard',
                quoteRef: quote.details.number, quoteId: quote.id, subtotal: amounts.subtotal, taxAmount: amounts.taxAmount, grandTotal: amounts.grandTotal, issuedAt };
            const { error: invoiceError } = await supabase.rpc('save_invoice_record', {
                p_invoice: {
                    legacy_id: number, number, date: invoice.date, due_date: invoice.dueDate,
                    customer_name: invoice.customerName,
                    customer_vat_number: invoice.customerVatNumber || null,
                    customer_legacy_id: invoice.customerId || null,
                    quote_legacy_id: quote.id, quote_ref: quote.details.number,
                    items: quote.items, total: amounts.grandTotal, discount_amount: 0,
                    is_tax_inclusive: false, invoice_type: 'standard',
                    supply_date: invoice.supplyDate, issued_at: issuedAt,
                    customer_address: invoice.customerAddress || null,
                    customer_phone: invoice.customerPhone || null,
                },
            });
            if (invoiceError) throw invoiceError;
            setInvoices((prev: any[]) => [invoice, ...prev.filter(i => i.number !== number)]);
            const d = (normalizeQuoteDetails as any)({ ...quote.details, convertedInvoiceNumber:number, history: appendQuoteHistory(quote.details, `حُوّل لفاتورة ${number}`) });
            if (!await persist(d, quote.items, quote.techSpecs, quote.id)) alert('أُنشئت الفاتورة لكن تعذر حفظ رابط التحويل على العرض؛ لا تحوّل مرة أخرى.');
            alert(`أُنشئت الفاتورة ${number} وربطت بالعرض.`);
        } catch { alert('تعذر تحويل العرض إلى فاتورة. تحقق من الاتصال ثم أعد المحاولة.'); }
    };

    const convertToContract = async (quote: SavedQuote) => {
        if (converting.current) return; converting.current = true;
        try { await convertToContractInner(quote); } finally { converting.current = false; }
    };
    const convertToContractInner = async (rawQuote: SavedQuote) => {
        if (staleStatus(rawQuote)) return;
        const quote = freshQuote(rawQuote);
        const check = canConvertQuote(quote.details); if (!check.ok) { alert(check.reason); return; }
        const state = quoteConversionState(quote.details, invoices, contracts, quote.id);
        if (state.contractNumber) { alert(`حُوّل العرض مسبقًا إلى عقد ${state.contractNumber}.`); return; }
        if (!quote.details.customerId) { alert('العرض بلا عميل مسجل؛ اربطه بعميل قبل التحويل.'); return; }
        const parentContract = parentConverted(quote, 'contract');
        if (!(await confirmAction(parentContract
            ? {
                title: 'تحويل العرض إلى عقد ثانٍ',
                message: `الإصدار السابق من هذا العرض حُوّل إلى عقد ${parentContract}. تحويل هذا الإصدار ينشئ عقدًا ثانيًا.`,
                confirmLabel: 'إنشاء عقد ثانٍ',
                danger: true,
            }
            : {
                title: `تحويل العرض ${quote.details.number} إلى عقد مسودة`,
                message: 'سيُنشأ عقد مسودة من هذا العرض.',
                confirmLabel: 'تحويل إلى عقد مسودة',
            }))) return;
        const amounts = quoteAmounts(quote.items);
        const id = crypto.randomUUID();
        const number = await cloudService.reserveDocumentNumber(
            'contract', Number(localDateString().slice(0, 4)), id).catch(() => null)
            || nextContractNumber(contracts.map((c:any)=>c.data||c));
        const contract = { id, number, date: localDateString(), status:'draft', quoteNumber: quote.details.number, quoteId: quote.id,
            firstPartyName:'شركة الجيل الحديث للأمن والسلامة', secondPartyName: quote.details.customerName,
            secondPartyId: quote.details.customerId||'', customerId: quote.details.customerId,
            secondPartyNationalId: quote.details.customerVatNumber||'', location: quote.details.projectName||quote.details.customerAddress||'',
            ...contractAmountsFromBeforeTax(amounts.subtotal),
            elevatorType: quote.techSpecs?.elevatorType||'', stops: Number(String(quote.techSpecs?.stops||'').match(/\d+/)?.[0])||0,
            elevatorCount: quote.items.reduce((s,i)=>s+(Number(i.quantity)||0),0)||1, durationMonths:2,
            paymentTerms: quote.details.paymentTerms, firstPartyObligations: quote.details.firstPartyObligations,
            secondPartyObligations: quote.details.secondPartyObligations, handoverAndWarranty: quote.details.handoverAndWarranty,
            worksDuration: quote.details.worksDuration, amendments: [] };
        const saved = await saveProjectRecord('jilco_contracts_archive', id, { id, data: contract, specs: quote.techSpecs||{} });
        if (!saved) { alert('تعذر إنشاء العقد.'); return; }
        const d = (normalizeQuoteDetails as any)({ ...quote.details, convertedContractNumber:number, history: appendQuoteHistory(quote.details, `حُوّل لعقد ${number}`) });
        if (!await persist(d, quote.items, quote.techSpecs, quote.id)) alert('أُنشئ العقد لكن تعذر حفظ رابط التحويل على العرض؛ لا تحوّل مرة أخرى.');
        alert(`أُنشئ العقد المسودة ${number} وربط بالعرض.`);
    };

    const search = searchTerm.trim().toLocaleLowerCase();
    // Derived display status (package C): expired drafts read «منتهي»
    // and converted quotes read «محوَّل» in list, filters and counters.
    const effOf = (q: SavedQuote) => displayQuoteStatus(q.details, invoices, contracts, q.id, localDateString());
    const statusCounts = useMemo(()=>{ const counts: Record<string, number> = { all: normalizedQuotes.length };
        normalizedQuotes.forEach(q=>{ const eff = effOf(q); counts[eff] = (counts[eff]||0)+1; }); return counts;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    },[normalizedQuotes,invoices,contracts]);
    const filtered = useMemo(()=>normalizedQuotes.filter(q=>{
        const eff = effOf(q);
        if (statusFilter!=='all' && eff!==statusFilter) return false;
        if (customerFilter && q.details.customerId!==customerFilter) return false;
        if (dateFrom && q.details.date<dateFrom) return false;
        if (dateTo && q.details.date>dateTo) return false;
        return !search || [q.details.number,q.details.customerName,q.details.projectName].some(v=>String(v||'').toLocaleLowerCase().includes(search));
    }).sort((a,b)=>String(b.details.date||'').localeCompare(String(a.details.date||''))||String(b.details.number).localeCompare(String(a.details.number),undefined,{numeric:true})),[normalizedQuotes,search,statusFilter,customerFilter,dateFrom,dateTo,invoices,contracts]);
    const pageSize=25, pageCount=Math.max(1,Math.ceil(filtered.length/pageSize)), currentPage=Math.min(archivePage,pageCount);
    const visible=filtered.slice((currentPage-1)*pageSize,currentPage*pageSize);
    const monthPrefix=localDateString().slice(0,7);
    const monthQuotes=normalizedQuotes.filter(q=>String(q.details.date||'').startsWith(monthPrefix));
    const stats=[
        ['عروض الشهر', String(monthQuotes.length)],
        ['قيمة عروض الشهر شاملة الضريبة', money(monthQuotes.reduce((s,q)=>s+quoteAmounts(q.items).grandTotal,0))],
        ['بانتظار الرد', String(statusCounts.sent||0)],
        ['مقبولة سارية', String(statusCounts.accepted||0)],
        ['منتهية الصلاحية', String(statusCounts.expired||0)],
        ['محوَّلة لعقد/فاتورة', String(statusCounts.converted||0)],
    ];
    const exportCsv=()=>{
        const rows=[['رقم العرض','العميل','المشروع','التاريخ','الانتهاء','قبل الضريبة','الضريبة','الإجمالي','الحالة','فاتورة','عقد']];
        for(const q of filtered){const a=quoteAmounts(q.items);const st=quoteConversionState(q.details,invoices,contracts,q.id);
            rows.push([q.details.number,q.details.customerName,q.details.projectName,q.details.date,q.details.expiryDate||'',String(a.subtotal),String(a.taxAmount),String(a.grandTotal),(QUOTE_STATUS_LABELS as Record<string, string>)[effOf(q)] || effOf(q),st.invoiceNumber,st.contractNumber]);}
        const csv='﻿'+rows.map(r=>r.map(c=>`"${String(c??'').replace(/"/g,'""')}"`).join(',')).join('\n');
        const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));link.download='jeelco-quotes.csv';link.click();URL.revokeObjectURL(link.href);
    };
    const handlePrint=()=>{ if(!canPrint){alert('احفظ العرض أولًا قبل الطباعة.');return;}
        void openPdfForPrinting('printable-area','عرض_سعر_'+details.number).then(r=>{if(r==='downloaded')alert('تم تنزيل PDF. افتحه للطباعة.');}).catch(()=>alert('تعذر تجهيز PDF للطباعة.')); };

    if (viewMode==='list') return (
        <div className="h-full flex-1 overflow-auto bg-slate-100 p-3 sm:p-5" style={voucherFontStyle}>
            <div className="mx-auto max-w-7xl">
                <header className="sticky top-0 z-10 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-2">
                    <div><h1 className="text-base font-black text-brand-navy">عروض الأسعار</h1><p className="text-xs font-bold text-slate-500">جيلكو المالية | JEELCO Finance</p></div>
                    <div className="flex flex-wrap gap-2">
                        {!migrated && <button className={voucherBtnClass} onClick={async()=>{ if(!(await confirmAction({ title: 'ترحيل العروض القديمة', message: 'سيتم ترحيل العروض القديمة إلى الجدول الجديد.', confirmLabel: 'ترحيل العروض' })))return;
                            try{const {cloudService}=await import('../services/cloudService');const r=await cloudService.migrateLegacyQuotes();
                            if(r.failed.length) alert(`رُحّل ${r.migrated} وتعذر ${r.failed.join('، ')}`);
                            else {localStorage.setItem('jilco_quotes_migrated','1');setMigrated(true);alert(`رُحّل ${r.migrated} عرض. حدّث الصفحة.`);}}
                            catch{alert('تعذر الترحيل.');}}}>ترحيل البيانات</button>}
                        <button className={voucherBtnClass} onClick={exportCsv}><Download size={15}/> تصدير</button>
                        <button className={voucherBtnPrimaryClass} onClick={()=>openEditor(null)}><Plus size={15}/> عرض سعر جديد</button>
                    </div>
                </header>
                <div className="mb-3 flex flex-wrap gap-1.5">
                    {[['all','الكل'],['draft','مسودة'],['sent','مرسل'],['accepted','مقبول'],['rejected','مرفوض'],['expired','منتهي'],['converted','محوَّل']].map(([id,label])=>(
                        <button key={id} onClick={()=>{setStatusFilter(id);setArchivePage(1);}} className={statusFilter===id?voucherBtnNavyClass:voucherBtnClass}>{label} ({statusCounts[id]||0})</button>))}
                </div>
                <section className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-3 xl:grid-cols-6">
                    {stats.map(([label,value])=>(<div key={label} className="rounded-md border border-slate-300 bg-white p-3"><p className="text-xs font-extrabold text-slate-500">{label}</p><p className="mt-1 text-lg font-black text-brand-navy">{value}</p></div>))}
                </section>
                <section className="mb-3 grid gap-2 rounded-md border border-slate-300 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="relative"><Search size={15} className="absolute right-2 top-2.5 text-slate-400"/><input type="search" value={searchTerm} onChange={e=>{setSearchTerm(e.target.value);setArchivePage(1);}} placeholder="رقم العرض أو العميل أو المشروع" className={voucherInputClass+' pr-8'}/></label>
                    <select title="تصفية بالعميل" value={customerFilter} onChange={e=>setCustomerFilter(e.target.value)} className={voucherInputClass}><option value="">كل العملاء</option>{customers.map((c:any)=><option key={c.id} value={c.id}>{c.fullName}</option>)}</select>
                    <input title="من تاريخ" type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)} className={voucherInputClass}/>
                    <input title="إلى تاريخ" type="date" value={dateTo} onChange={e=>setDateTo(e.target.value)} className={voucherInputClass}/>
                </section>
                <section className="overflow-x-auto rounded-md border border-slate-300 bg-white">
                    <table className="w-full min-w-[980px] text-[13px]">
                        <thead><tr>{['رقم العرض','العميل','المشروع','التاريخ','الانتهاء','قبل الضريبة','الضريبة','الإجمالي شاملًا','الحالة','التحويل','إجراءات'].map(h=><th key={h} className={voucherThClass}>{h}</th>)}</tr></thead>
                        <tbody>{visible.map(q=>{const a=quoteAmounts(q.items);const eff=effOf(q);const st=quoteConversionState(q.details,invoices,contracts,q.id);const conv=canConvertQuote(q.details);
                            return (<tr key={q.id} className="hover:bg-slate-50">
                                <td className={voucherTdClass+' font-black text-brand-navy'}>{q.details.number}{(q.details.version||1)>1?` · إصدار ${q.details.version}`:''}</td>
                                <td className={voucherTdClass}>{q.details.customerName||'—'}</td><td className={voucherTdClass}>{q.details.projectName||'—'}</td>
                                <td className={voucherTdClass}>{q.details.date}</td><td className={voucherTdClass}>{q.details.expiryDate||'—'}</td>
                                <td className={voucherTdClass}>{money(a.subtotal)}</td><td className={voucherTdClass}>{money(a.taxAmount)}</td>
                                <td className={voucherTdClass+' font-black text-brand-teal'}>{money(a.grandTotal)}</td>
                                <td className={voucherTdClass}><VoucherBadge tone={eff==='accepted'||eff==='converted'?'ok':eff==='rejected'||eff==='expired'?'out':eff==='sent'?'in':'draft'}>{(QUOTE_STATUS_LABELS as Record<string, string>)[eff] || eff}</VoucherBadge></td>
                                <td className={voucherTdClass+' text-xs font-bold'}>{[st.invoiceNumber&&`فاتورة ${st.invoiceNumber}`,st.contractNumber&&`عقد ${st.contractNumber}`].filter(Boolean).join(' · ')||'—'}</td>
                                <td className={voucherTdClass}><div className="flex gap-1">
                                    <button title={eff==='expired'?'عرض منتهٍ مقفل — أنشئ إصدارًا جديدًا':eff==='converted'?'عرض محوَّل مقفل':q.details.status==='draft'?'تعديل':'عرض مقفل'} aria-label={`${q.details.status==='draft'&&eff!=='expired'?'تعديل':'عرض'} ${q.details.number}`} className={voucherIconBtnClass} onClick={()=>openEditor(q)}><Edit size={14}/></button>
                                    <button title="معاينة وطباعة" aria-label={`معاينة وطباعة ${q.details.number}`} className={voucherIconBtnClass} onClick={()=>{openEditor(q);setViewMode('preview');}}><Printer size={14}/></button>
                                    {q.details.status==='draft' && <button title={eff==='expired'?'انتهت الصلاحية؛ لا يُرسل — أنشئ إصدارًا جديدًا':'إرسال وقفل'} disabled={eff==='expired'} aria-label={`إرسال وقفل ${q.details.number}`} className={`${voucherIconBtnClass} disabled:opacity-40`} onClick={()=>transition(q,'sent')}><Send size={14}/></button>}
                                    {q.details.status==='sent' && eff!=='expired' && <><button title="قبول" aria-label={`قبول ${q.details.number}`} className={voucherIconBtnClass} onClick={()=>transition(q,'accepted')}><CheckCircle2 size={14}/></button><button title="رفض" aria-label={`رفض ${q.details.number}`} className={voucherIconBtnClass} onClick={()=>transition(q,'rejected')}><XCircle size={14}/></button></>}
                                    {(q.details.status!=='draft' || eff==='expired') && <button title="إصدار جديد" aria-label={`إصدار جديد من ${q.details.number}`} className={voucherIconBtnClass} onClick={()=>newVersion(q)}><Copy size={14}/></button>}
                                    {conv.ok && !st.invoiceNumber && <button title="تحويل لفاتورة" aria-label={`تحويل ${q.details.number} لفاتورة`} className={voucherIconBtnClass} onClick={()=>convertToInvoice(q)}><ReceiptText size={14}/></button>}
                                    {conv.ok && !st.contractNumber && <button title="تحويل لعقد" aria-label={`تحويل ${q.details.number} لعقد`} className={voucherIconBtnClass} onClick={()=>convertToContract(q)}><FileSignature size={14}/></button>}
                                    {q.details.status==='draft' && <button title={eff==='expired'?'عرض منتهٍ؛ يُحتفظ به للسجل ولا يُحذف':'حذف مسودة'} disabled={eff==='expired'} aria-label={`حذف مسودة ${q.details.number}`} className={`${voucherIconBtnClass} disabled:opacity-40`} onClick={async()=>{if(staleStatus(q))return; if(freshQuote(q).details.status!=='draft' || effOf(freshQuote(q))==='expired'){alert('لا تُحذف إلا مسودة سارية.');return;} if(!(await confirmAction({ title: `حذف مسودة العرض ${q.details.number}`, message: 'ستُحذف مسودة العرض نهائيًا.', confirmLabel: 'حذف المسودة', danger: true })))return; if(freshQuote(q).details.status!=='draft' || effOf(freshQuote(q))==='expired'){alert('لا تُحذف إلا مسودة سارية.');return;} if(!await deleteQuote(q.id))alert('تعذر حذف المسودة.');}}><Trash2 size={14}/></button>}
                                </div></td></tr>);})}
                            {!visible.length && <tr><td colSpan={11} className="p-8 text-center font-bold text-slate-400">لا توجد عروض مطابقة</td></tr>}
                        </tbody>
                    </table>
                    {filtered.length>pageSize && <nav className="flex items-center justify-between border-t p-3 text-[13px] font-bold"><button disabled={currentPage===1} onClick={()=>setArchivePage(currentPage-1)} className={voucherBtnClass}>السابق</button><span>صفحة {currentPage} من {pageCount} · {filtered.length} عرض</span><button disabled={currentPage===pageCount} onClick={()=>setArchivePage(currentPage+1)} className={voucherBtnClass}>التالي</button></nav>}
                </section>
                <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-3 bg-brand-navy text-white sm:hidden">
                    <button className="py-2.5 text-xs font-black" onClick={()=>setStatusFilter('all')}>العروض</button>
                    <button className="py-2.5 text-xs font-black" onClick={()=>setStatusFilter('sent')}>بانتظار الرد</button>
                    <button className="py-2.5 text-xs font-black" onClick={()=>openEditor(null)}>عرض جديد</button>
                </nav>
            </div>
        </div>
    );

    const currentQuote = normalizedQuotes.find(q=>q.id===currentQuoteId) || null;
    const toolbar = (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-300 bg-white p-2 print:hidden" style={voucherFontStyle}>
            <button className={voucherBtnClass} onClick={()=>setViewMode('list')}><ArrowRight size={15}/> العروض</button>
            <span className="text-[13px] font-black text-brand-navy">{details.number} · {(QUOTE_STATUS_LABELS as Record<string, string>)[displayQuoteStatus(details, invoices, contracts, currentQuoteId || '', localDateString())] || effectiveQuoteStatus(details)}{dirty?' · تعديلات غير محفوظة':''}</span>
            <span className="flex-1"/>
            {currentQuote?.details.status==='draft' && !dirty && <button className={`${voucherBtnNavyClass} disabled:opacity-40`} disabled={currentEff==='expired'} title={currentEff==='expired'?'انتهت الصلاحية؛ لا يُرسل — أنشئ إصدارًا جديدًا':'إرسال وقفل'} onClick={()=>transition(currentQuote,'sent')}><Send size={15}/> إرسال وقفل</button>}
            {currentQuote?.details.status==='sent' && effectiveQuoteStatus(details)!=='expired' && <><button className={voucherBtnPrimaryClass} onClick={()=>transition(currentQuote,'accepted')}><CheckCircle2 size={15}/> قبول</button><button className={voucherBtnClass} onClick={()=>transition(currentQuote,'rejected')}><XCircle size={15}/> رفض</button></>}
            {currentQuote && (currentQuote.details.status!=='draft' || currentEff==='expired') && <button className={voucherBtnClass} onClick={()=>newVersion(currentQuote)}><Copy size={15}/> إصدار جديد</button>}
            {currentQuote && canConvertQuote(details).ok && <><button className={voucherBtnClass} onClick={()=>convertToInvoice(currentQuote)}><ReceiptText size={15}/> تحويل لفاتورة</button><button className={voucherBtnClass} onClick={()=>convertToContract(currentQuote)}><FileSignature size={15}/> تحويل لعقد</button></>}
            {!locked && <button className={voucherBtnPrimaryClass} disabled={isSaving} onClick={handleSave}><Save size={15}/> {isSaving?'جارٍ الحفظ…':'حفظ العرض'}</button>}
            <button className={voucherBtnClass} disabled={!canPrint} title={canPrint?'طباعة':'احفظ العرض أولًا'} onClick={handlePrint}><Printer size={15}/> طباعة</button>
            <ShareButton elementId="printable-area" fileName={`عرض_سعر_${details.number}`} documentTitle={`عرض السعر رقم ${details.number}`} recipientName={details.customerName||''} recipientPhone={details.customerPhone||''} documentType="quote" documentLabel="عرض السعر" documentNumber={details.number} disabled={!canPrint || currentEff==='expired' || currentEff==='converted'} disabledTitle={currentEff==='expired'?'انتهت صلاحية العرض؛ أنشئ إصدارًا جديدًا قبل الإرسال':currentEff==='converted'?'العرض محوَّل؛ لا يُرسل من جديد':'احفظ العرض أولًا'}/>
        </div>
    );

    if (viewMode==='preview') return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden print:block">{toolbar}
            <QuotePreview items={items} details={details} techSpecs={techSpecs} config={config}/></div>
    );

    const hasUnspecified = Object.values(techSpecs).some(v=>!String(v||'').trim());
    return (
        <div className="flex h-full w-full flex-col overflow-hidden print:block">
            {toolbar}
            {locked && <div role="status" className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[13px] font-bold text-amber-900 print:hidden">{currentEff==='expired'?'انتهت صلاحية هذا العرض؛ وهو مقفل عن التعديل والإرسال والحذف. أنشئ إصدارًا جديدًا.':currentEff==='converted'?'هذا العرض محوَّل لعقد/فاتورة؛ وهو مقفل. للتعديل أنشئ إصدارًا جديدًا.':'العرض مقفل بعد الإرسال. للتعديل أنشئ إصدارًا جديدًا.'}</div>}
            {hasUnspecified && <div role="status" className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[13px] font-bold text-amber-900 print:hidden">توجد مواصفات فنية غير محددة؛ ستظهر في المستند المواصفات المدخلة فقط.</div>}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row print:block">
                <Sidebar items={items} setItems={locked ? () => undefined : setItems} itemError={itemError}
                    details={details} setDetails={locked ? () => undefined : setDetails}
                    techSpecs={techSpecs} setTechSpecs={locked ? () => undefined : setTechSpecs} config={config} setConfig={setConfig}
                    onPrint={handlePrint} onSave={handleSave} isSaving={isSaving} locked={locked} canPrint={canPrint} shareBlockedTitle={currentEff==='expired'?'انتهت صلاحية العرض؛ أنشئ إصدارًا جديدًا قبل الإرسال':currentEff==='converted'?'العرض محوَّل؛ لا يُرسل من جديد':undefined}/>
                <QuotePreview items={items} details={details} techSpecs={techSpecs} config={config}/>
            </div>
        </div>
    );
};
