
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Sidebar } from './Sidebar.tsx';
import { ShareButton } from './ShareButton.tsx';
import { QuotePreview } from './QuotePreview.tsx';
import { QuoteItem, QuoteDetails, CompanyConfig, TechnicalSpecs } from '../types.ts';
import { ArrowLeft, Plus, Search, Trash2, Edit, Copy, Calculator, Printer, Save, Download } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { useData } from '../contexts/DataContext.tsx';
import { loggerService } from '../services/loggerService.ts';
import { openPdfForPrinting } from '../lib/pdfShareService.ts';

interface SavedQuote {
    id: string;
    details: QuoteDetails;
    items: QuoteItem[];
    techSpecs: TechnicalSpecs;
    lastModified: string;
}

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

const localDateString = (date = new Date()) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

export const QuoteModule: React.FC = () => {
    const { currentUser } = useAuth();
    const { quotes, saveQuote, deleteQuote } = useSales();
    const { config: globalConfig } = useData();
    const [viewMode, setViewMode] = useState<'list' | 'editor' | 'preview'>('list');
    const [searchTerm, setSearchTerm] = useState('');
    const [archivePage, setArchivePage] = useState(1);
    const [currentQuoteId, setCurrentQuoteId] = useState<string | null>(null);
    const [items, setItems] = useState<QuoteItem[]>([]);
    const saveInProgress = useRef(false);
    const draftId = useRef<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [itemError, setItemError] = useState<{ index: number; message: string } | null>(null);
    const [details, setDetails] = useState<QuoteDetails>({
        number: '', date: '', customerName: '', customerAddress: '', projectName: '', validity: '', taxRate: 15, warrantyInstallation: '2', warrantyMotor: '5',
        paymentTerms: [],
        termsAndConditions: DEFAULT_TERMS,
        features: DEFAULT_FEATURES,
        handoverAndWarranty: DEFAULT_HANDOVER,
        firstPartyObligations: DEFAULT_FIRST_PARTY,
        secondPartyObligations: DEFAULT_SECOND_PARTY,
        worksDuration: DEFAULT_DURATION
    });
    const [techSpecs, setTechSpecs] = useState<TechnicalSpecs>({
        elevatorType: '', capacity: '', speed: '', stops: '', driveType: '', controlSystem: '', powerSupply: '', cabin: '', doors: '', externalDoors: '', machineRoom: '', rails: '', ropes: '', safety: '', emergency: ''
    });
    const [config, setConfig] = useState<CompanyConfig>({
        logo: null, stamp: null, headerTitle: 'جيلكو للمصاعد', headerSubtitle: 'JILCO ELEVATORS', taxNumber: '311834758800003', footerText: '', contactPhone: '', contactEmail: '', bankAccounts: []
    });

    useEffect(() => {
        if (globalConfig && Object.keys(globalConfig).length > 0) {
            setConfig(globalConfig);
        }
    }, [globalConfig]);

    const handleCreateNew = () => {
        draftId.current = null;
        setItemError(null);
        setItems([]);
        setTechSpecs({ elevatorType: '', capacity: '', speed: '', stops: '', driveType: '', controlSystem: '', powerSupply: '', cabin: '', doors: '', externalDoors: '', machineRoom: '', rails: '', ropes: '', safety: '', emergency: '' });
        const currentYear = new Date().getFullYear();
        const quoteNumberPattern = new RegExp(`^Q-${currentYear}-(\\d+)$`);
        const nextQuoteSequence = quotes.reduce((max, quote) => {
            const match = String(quote.details?.number || '').match(quoteNumberPattern);
            return match ? Math.max(max, Number(match[1]) || 0) : max;
        }, 0) + 1;
        setDetails({
            number: `Q-${currentYear}-${String(nextQuoteSequence).padStart(3, '0')}`,
            date: localDateString(),
            customerName: '',
            customerAddress: '',
            projectName: '',
            validity: '15 يوماً',
            taxRate: 15,
            warrantyInstallation: '2',
            warrantyMotor: '5',
            paymentTerms: [
                { name: 'الدفعة الأولى (عند توقيع العقد)', percentage: 40 },
                { name: 'الدفعة الثانية (عند تركيب السكك والأبواب)', percentage: 30 },
                { name: 'الدفعة الثالثة (قبل تركيب الكهرباء والمحرك)', percentage: 20 },
                { name: 'الدفعة الرابعة (عند التسليم والتشغيل)', percentage: 10 }
            ],
            termsAndConditions: DEFAULT_TERMS,
            features: DEFAULT_FEATURES,
            handoverAndWarranty: DEFAULT_HANDOVER,
            firstPartyObligations: DEFAULT_FIRST_PARTY,
            secondPartyObligations: DEFAULT_SECOND_PARTY,
            worksDuration: DEFAULT_DURATION
        });
        setCurrentQuoteId(null);
        setViewMode('editor');
    };

    const handleEdit = (quote: SavedQuote) => {
        setCurrentQuoteId(quote.id);
        setItemError(null);
        setItems(Array.isArray(quote.items) ? quote.items : []);
        setDetails({
            ...quote.details,
            termsAndConditions: quote.details.termsAndConditions ?? '',
            features: quote.details.features ?? [],
            handoverAndWarranty: quote.details.handoverAndWarranty ?? '',
            firstPartyObligations: quote.details.firstPartyObligations ?? '',
            secondPartyObligations: quote.details.secondPartyObligations ?? '',
            worksDuration: quote.details.worksDuration ?? '',
            paymentTerms: Array.isArray(quote.details.paymentTerms) ? quote.details.paymentTerms : []
        });
        setTechSpecs(quote.techSpecs || {
            elevatorType: '', capacity: '', speed: '', stops: '', driveType: '', controlSystem: '', powerSupply: '', cabin: '', doors: '', externalDoors: '', machineRoom: '', rails: '', ropes: '', safety: '', emergency: ''
        });
        setViewMode('editor');
    };

    const handleSaveCurrentQuote = async () => {
        if (saveInProgress.current) return;
        const quoteNumber = details.number.trim();
        if (!quoteNumber) {
            alert('أدخل رقم عرض السعر قبل الحفظ.');
            return;
        }
        if (!details.customerName.trim()) {
            alert('أدخل اسم العميل قبل الحفظ.');
            return;
        }
        if (items.length === 0) {
            alert('أضف بنداً واحداً على الأقل قبل حفظ العرض.');
            return;
        }
        const invalidItemIndex = items.findIndex(item => !item.description?.trim()
            || !Number.isInteger(item.quantity) || item.quantity <= 0
            || !Number.isFinite(item.unitPrice) || item.unitPrice < 0
            || !Number.isFinite(item.total) || item.total < 0
            || Math.abs(item.total - item.quantity * item.unitPrice) > 0.01);
        if (invalidItemIndex >= 0) {
            const item = items[invalidItemIndex];
            const message = !item.description?.trim() ? 'أدخل وصف البند.'
                : !Number.isInteger(item.quantity) || item.quantity <= 0 ? 'أدخل كمية صحيحة أكبر من صفر.'
                : !Number.isFinite(item.unitPrice) || item.unitPrice < 0 ? 'أدخل سعراً صحيحاً غير سالب.'
                : 'راجع إجمالي البند والسعر والكمية.';
            setItemError({ index: invalidItemIndex, message });
            return;
        }
        setItemError(null);
        if (!Number.isFinite(details.taxRate) || details.taxRate < 0 || details.taxRate > 100) {
            alert('أدخل نسبة ضريبة صحيحة بين 0 و100%.');
            return;
        }
        const paymentTerms = Array.isArray(details.paymentTerms) ? details.paymentTerms : [];
        const paymentTotal = paymentTerms.reduce((sum, term) => sum + (Number.isFinite(term.percentage) ? term.percentage : Number.NaN), 0);
        if (paymentTerms.length === 0
            || paymentTerms.some(term => !term.name?.trim() || !Number.isFinite(term.percentage) || term.percentage < 0 || term.percentage > 100)
            || !Number.isFinite(paymentTotal)
            || Math.abs(paymentTotal - 100) > 0.001) {
            alert('راجع جدول الدفعات؛ يجب أن تكون النسب صحيحة ومجموعها 100%.');
            return;
        }
        if (quotes.some(quote => quote.id !== currentQuoteId && quote.details?.number?.trim() === quoteNumber)) {
            alert('رقم عرض السعر مستخدم بالفعل. اختر رقماً آخر.');
            return;
        }

        const quoteId = currentQuoteId || (draftId.current ??= crypto.randomUUID());
        const quoteObj: SavedQuote = {
            id: quoteId,
            details: { ...details, number: quoteNumber },
            items,
            techSpecs,
            lastModified: localDateString()
        };

        saveInProgress.current = true;
        setIsSaving(true);
        try {
            const saved = await saveQuote(quoteId, quoteObj);
            if (!saved) throw new Error('Quote save was not confirmed');
            setCurrentQuoteId(quoteId);
            loggerService.addLog(currentUser, currentQuoteId ? 'تعديل عرض سعر' : 'إنشاء عرض سعر', `رقم العرض: ${quoteObj.details.number}`, 'عروض الأسعار');
            alert('تم حفظ العرض بنجاح عبر السحابة!');
        } catch {
            alert('تعذر تأكيد حفظ العرض. ما زالت تعديلاتك في المحرر؛ تحقق من الاتصال ثم أعد الحفظ.');
        } finally {
            saveInProgress.current = false;
            setIsSaving(false);
        }
    };

    const search = searchTerm.trim().toLocaleLowerCase();
    const filteredQuotes = useMemo(() => quotes.filter(quote => !search || [quote.details?.number, quote.details?.customerName, quote.details?.projectName]
        .some(value => String(value || '').toLocaleLowerCase().includes(search)))
        .sort((a, b) => String(b.details?.date || '').localeCompare(String(a.details?.date || ''))
            || String(b.details?.number || '').localeCompare(String(a.details?.number || ''), undefined, { numeric: true })
            || String(b.id).localeCompare(String(a.id))), [quotes, search]);
    const pageSize = 25;
    const pageCount = Math.max(1, Math.ceil(filteredQuotes.length / pageSize));
    const currentPage = Math.min(archivePage, pageCount);
    const visibleQuotes = filteredQuotes.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    if (viewMode === 'list') {
        return (
            <div className="flex-1 bg-gray-100 p-4 sm:p-8 overflow-auto h-full animate-fade-in">
                <div className="max-w-6xl mx-auto">
                    <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-center mb-6">
                        <div>
                            <h1 className="text-2xl font-bold text-jilco-900">أرشيف عروض الأسعار</h1>
                            <p className="text-gray-500 text-sm">إدارة كافة عروض الأسعار الصادرة</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            <button onClick={async () => {
                                if(window.confirm('هل أنت متأكد من ترحيل العروض من قاعدة البيانات القديمة للجديدة؟')) {
                                    try {
                                        const { cloudService } = await import('../services/cloudService');
                                        const { migrated, failed } = await cloudService.migrateLegacyQuotes();
                                        if (failed.length > 0) {
                                            alert(`تم ترحيل ${migrated} عرض. تعذر ترحيل العروض التالية: ${failed.join('، ')}. تحقق من بياناتها ثم أعد المحاولة.`);
                                        } else {
                                            alert(`تم ترحيل ${migrated} عرض سعر بنجاح. يرجى تحديث الصفحة.`);
                                        }
                                    } catch {
                                        alert('تعذر قراءة عروض الأسعار القديمة أو ترحيلها. تحقق من الاتصال والصلاحيات ثم أعد المحاولة.');
                                    }
                                }
                            }} className="bg-orange-500 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-orange-600 shadow-sm text-sm">ترحيل البيانات للجدول الجديد</button>
                            <button onClick={handleCreateNew} className="bg-jilco-600 text-white px-6 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-700 shadow-md">
                                <Plus size={20} /> عرض سعر جديد
                            </button>
                        </div>
                    </div>
                    <div className="mb-4 relative">
                        <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                            type="search"
                            value={searchTerm}
                            onChange={e => { setSearchTerm(e.target.value); setArchivePage(1); }}
                            placeholder="ابحث برقم العرض أو العميل أو المشروع"
                            aria-label="البحث في عروض الأسعار"
                            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pr-10 pl-3 text-sm outline-none focus:border-jilco-500"
                        />
                    </div>
                    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
                        <table className="w-full min-w-[38rem] text-sm text-right">
                            <thead className="bg-gray-50 text-gray-500">
                                <tr>
                                    <th className="p-4">رقم العرض</th>
                                    <th className="p-4">العميل</th>
                                    <th className="p-4">التاريخ</th>
                                    <th className="p-4">الإجمالي</th>
                                    <th className="p-4 text-center">إجراءات</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {visibleQuotes.map(quote => (
                                    <tr key={quote.id} className="hover:bg-gray-50">
                                        <td className="p-4 font-bold">{quote.details.number}</td>
                                        <td className="p-4">{quote.details.customerName || 'عميل نقدي'}</td>
                                        <td className="p-4 font-mono text-xs">{quote.details.date}</td>
                                        <td className="p-4 font-bold text-green-700">{(quote.items.reduce((sum: number, item: QuoteItem) => sum + item.total, 0) * (1 + quote.details.taxRate / 100)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td className="p-4 flex justify-center gap-2">
                                            <button onClick={() => handleEdit(quote)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-full" title="تعديل"><Edit size={16} /></button>
                                            <button onClick={() => { handleEdit(quote); setViewMode('preview'); }} className="p-2 text-gray-600 hover:bg-gray-50 rounded-full" title="معاينة وطباعة ومشاركة العرض"><Printer size={16} /></button>
                                            <button onClick={async () => {
                                                if (!window.confirm(`هل تريد حذف عرض السعر ${quote.details?.number || ''}؟ هذا الإجراء لا يمكن التراجع عنه.`)) return;
                                                const deleted = await deleteQuote(quote.id);
                                                if (!deleted) {
                                                    alert('تعذر حذف عرض السعر من السحابة. لم يتم تأكيد الحذف؛ حدّث الأرشيف بعد التحقق من الاتصال.');
                                                    return;
                                                }
                                                loggerService.addLog(currentUser, 'حذف عرض سعر', `رقم العرض: ${quote.details?.number || quote.id}`, 'عروض الأسعار');
                                            }} className="p-2 text-red-500 hover:bg-red-50 rounded-full" title="حذف"><Trash2 size={16} /></button>
                                        </td>
                                    </tr>
                                ))}
                                {quotes.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-gray-400">لا توجد عروض محفوظة</td></tr>}
                                {quotes.length > 0 && filteredQuotes.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-gray-400">لا توجد نتائج مطابقة</td></tr>}
                            </tbody>
                        </table>
                        {filteredQuotes.length > pageSize && (
                            <nav aria-label="صفحات عروض الأسعار" className="flex items-center justify-between gap-3 border-t p-4 text-sm">
                                <button type="button" disabled={currentPage === 1} onClick={() => setArchivePage(currentPage - 1)} className="rounded border px-3 py-2 disabled:opacity-40">السابق</button>
                                <span>صفحة {currentPage} من {pageCount} · {filteredQuotes.length} عرض</span>
                                <button type="button" disabled={currentPage === pageCount} onClick={() => setArchivePage(currentPage + 1)} className="rounded border px-3 py-2 disabled:opacity-40">التالي</button>
                            </nav>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    const handlePrintQuote = () => {
        void openPdfForPrinting('printable-area', 'عرض_سعر_' + details.number)
            .then(result => { if (result === 'downloaded') alert('تم تنزيل PDF. افتحه للطباعة.'); })
            .catch(() => alert('تعذر تجهيز PDF للطباعة. أعد المحاولة.'));
    };

    if (viewMode === 'preview') {
        return (
            <div className="flex h-full min-h-0 flex-col overflow-hidden print:block">
                <div className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-white p-3 print:hidden">
                    <button type="button" onClick={() => setViewMode('list')} className="rounded-lg border px-3 py-2">العودة إلى الأرشيف</button>
                    <button type="button" onClick={handlePrintQuote} className="flex items-center gap-2 rounded-lg bg-jilco-600 px-3 py-2 text-white">
                        <Printer size={16} /> فتح PDF للطباعة
                    </button>
                    <ShareButton
                        elementId="printable-area"
                        fileName={`عرض_سعر_${details.number}`}
                        documentTitle={`عرض السعر رقم ${details.number}`}
                        recipientName={details.customerName || ''}
                        documentType="quote"
                    />
                </div>
                <QuotePreview items={items} details={details} techSpecs={techSpecs} config={config} />
            </div>
        );
    }

    const hasUnspecifiedTechnicalDetails = Object.values(techSpecs).some(value => !String(value || '').trim());

    return (
        <div className="flex flex-col h-full w-full overflow-hidden print:block">
            {hasUnspecifiedTechnicalDetails && (
                <div role="status" className="shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900 print:hidden">
                    توجد مواصفات فنية غير محددة. راجع مواصفات المصعد والمزايا المعتمدة قبل إرسال العرض؛ ستظهر في المستند المواصفات التي أدخلتها فقط.
                </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col lg:flex-row overflow-hidden print:block">
                <Sidebar
                    items={items} setItems={setItems} itemError={itemError}
                    details={details} setDetails={setDetails}
                    techSpecs={techSpecs} setTechSpecs={setTechSpecs}
                    config={config} setConfig={setConfig}
                    onPrint={handlePrintQuote}
                    onSave={handleSaveCurrentQuote} isSaving={isSaving}
                />
                <QuotePreview items={items} details={details} techSpecs={techSpecs} config={config} />
            </div>
        </div>
    );
};
