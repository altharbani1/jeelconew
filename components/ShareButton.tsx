import React, { useState, useRef, useEffect } from 'react';
import { Download, MessageCircle, X, Loader2, CheckCircle, AlertCircle, Phone } from 'lucide-react';
import { downloadPdf, prepareShareFile, generatePdfBlob } from '../lib/pdfShareService';
import { supabase } from '../services/supabaseClient';
import { normalizeWhatsAppPhone } from '../lib/whatsappShare';

interface ShareButtonProps {
    sourceDocument?: Document;
    language?: string;
    elementId: string;         // id العنصر المراد تحويله
    fileName: string;          // اسم الملف بدون امتداد
    documentTitle?: string;    // عنوان المستند
    recipientPhone?: string;   // رقم الهاتف (اختياري)
    recipientName?: string;    // اسم المستلم للرسالة
    documentType?: 'quote' | 'invoice' | 'receipt' | 'contract' | 'ticket' | 'project';
    documentLabel?: string;    // نوع المستند لرسالة واتساب (مثال: الفاتورة)
    documentNumber?: string;   // رقم المستند لرسالة واتساب
    documentKind?: 'saved' | 'report'; // محفوظ في النظام أو تقرير مسموح صراحة
    documentReference?: string; // معرّف السجل المحفوظ إن اختلف عن الرقم المعروض
    className?: string;
    disabled?: boolean;
    disabledTitle?: string;
}

const REPORT_LABELS = new Set([
    'كشف الحساب', 'تقرير المخزون', 'الملف التعريفي للشركة',
    'سجل نشاط المستخدمين', 'كشف راتب', 'مسير رواتب معتمد', 'كشف عمولة',
    'كشف تكاليف المشروع', 'تقرير إنجاز المشروع',
]);

const DOC_LABELS: Record<string, string> = {
    quote: 'عرض السعر',
    invoice: 'الفاتورة',
    receipt: 'سند القبض',
    contract: 'العقد',
    ticket: 'التذكرة',
    project: 'مستند المشروع',
};

const TITLE_LABELS: Array<[RegExp, string]> = [
    [/سند صرف/, 'سند الصرف'],
    [/سند قبض/, 'سند القبض'],
    [/كشف تكاليف.*مشروع/, 'كشف تكاليف المشروع'],
    [/تقرير إنجاز.*مشروع/, 'تقرير إنجاز المشروع'],
    [/كشف حساب/, 'كشف الحساب'],
    [/مطالبة مالية/, 'المطالبة المالية'],
    [/إشعار دائن/, 'الإشعار الدائن'],
    [/إشعار مدين/, 'الإشعار المدين'],
    [/فاتورة شراء/, 'فاتورة الشراء'],
    [/عرض السعر|عرض سعر/, 'عرض السعر'],
    [/فاتورة/, 'الفاتورة'],
    [/عقد/, 'العقد'],
];

function deriveDocumentLabel(documentType: string, documentTitle?: string): string {
    const title = documentTitle || '';
    for (const [pattern, label] of TITLE_LABELS) if (pattern.test(title)) return label;
    return DOC_LABELS[documentType] || 'المستند';
}

function deriveDocumentNumber(documentTitle?: string, fileName?: string): string {
    const fromTitle = (documentTitle || '').match(/رقم\s+([^\s]+)/)?.[1]
        || (documentTitle || '').match(/([A-Za-z]{1,6}[-_]?\d[\w-]*)/)?.[1];
    if (fromTitle) return fromTitle;
    const fromFile = (fileName || '').match(/([A-Za-z]{1,6}[-_]?\d[\w-]*|\d{2,})/)?.[1];
    return fromFile || '-';
}

async function blobToBase64(blob: Blob): Promise<string> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    return btoa(binary);
}

export const ShareButton: React.FC<ShareButtonProps> = ({
    language = "ar",
    sourceDocument,
    elementId,
    fileName,
    documentTitle,
    recipientPhone: defaultPhone = '',
    recipientName = '',
    documentType = 'invoice',
    documentLabel,
    documentNumber,
    documentKind,
    documentReference,
    className = '',
    disabled = false,
    disabledTitle,
}) => {
    const copy = (ar: string, en: string) => language === "en" ? en : ar;
    const [isOpen, setIsOpen] = useState(false);
    const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
    const [message, setMessage] = useState('');
    const [phone, setPhone] = useState(defaultPhone);
    const [feedback, setFeedback] = useState('');
    const [confirming, setConfirming] = useState(false);
    const sendingRef = useRef(false);
    const idempotencyKeyRef = useRef<string | null>(null);
    const [preparedFile, setPreparedFile] = useState<File | null>(null);
    const [filePreparing, setFilePreparing] = useState(false);
    const [nativeShareAvailable, setNativeShareAvailable] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const label = deriveDocumentLabel(documentType, documentTitle);
    const number = documentNumber || deriveDocumentNumber(documentTitle, fileName);
    const kind = documentKind || (REPORT_LABELS.has(documentLabel || label) ? 'report' : 'saved');
    const autoMessage = `السلام عليكم ${recipientName || 'عميلنا الكريم'}، مرفق لكم ${label} رقم ${number} من جيلكو للمصاعد. شكرًا لتعاملكم معنا.`;

    useEffect(() => { setMessage(autoMessage); }, [autoMessage]);
    useEffect(() => { setPhone(defaultPhone); setConfirming(false); }, [defaultPhone]);

    useEffect(() => {
        if (!isOpen || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return;
        let active = true;
        setPreparedFile(null);
        setFilePreparing(true);
        prepareShareFile(elementId, fileName, sourceDocument).then(file => {
            if (!active) return;
            setPreparedFile(file);
            try {
                setNativeShareAvailable(typeof navigator.share === 'function'
                    && typeof navigator.canShare === 'function'
                    && navigator.canShare({ files: [file] }));
            } catch {
                setNativeShareAvailable(false);
            }
        }).catch(() => {
            if (active) setNativeShareAvailable(false);
        }).finally(() => {
            if (active) setFilePreparing(false);
        });
        return () => { active = false; };
    }, [isOpen, elementId, fileName, sourceDocument]);

    useEffect(() => { if (disabled) setIsOpen(false); }, [disabled]);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => {
            document.removeEventListener('mousedown', handler);
            if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
        };
    }, []);

    const handleShare = async (type: 'whatsapp' | 'download') => {
        if (type === 'whatsapp') {
            if (!phone.trim() || !normalizeWhatsAppPhone(phone)) {
                setStatus('error');
                setFeedback(copy('أدخل رقم واتساب صحيحًا: جوال سعودي يبدأ بـ05 أو رقمًا دوليًا كاملًا.', 'Enter a valid Saudi or international WhatsApp number.'));
                return;
            }
            if (!confirming) { setConfirming(true); setStatus('idle'); setFeedback(''); return; }
        }
        if (sendingRef.current) return;
        sendingRef.current = true;
        if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
        setStatus('loading');
        setFeedback('');

        try {
            if (type === 'download') {
                await downloadPdf(elementId, fileName, sourceDocument);
                setIsOpen(false);
                setStatus('success');
                setFeedback(copy("اختر «حفظ بصيغة PDF» في نافذة الطباعة.", "Choose Save as PDF in the print dialog."));
                feedbackTimerRef.current = setTimeout(() => setStatus('idle'), 3000);
                return;
            }

            const blob = await generatePdfBlob(elementId, fileName, sourceDocument);
            const pdfBase64 = await blobToBase64(blob);
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData.session?.access_token;
            if (!token) throw new Error(copy('سجل الدخول أولًا ثم أعد الإرسال.', 'Sign in first, then send again.'));
            const res = await fetch('/.netlify/functions/whatsapp-document', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    phone: normalizeWhatsAppPhone(phone),
                    documentType,
                    customerName: recipientName || '',
                    documentLabel: documentLabel || label,
                    documentNumber: number,
                    documentKind: kind,
                    documentReference: documentReference || '',
                    idempotencyKey: idempotencyKeyRef.current
                        || (idempotencyKeyRef.current = crypto.randomUUID()),
                    fileName: `${fileName}.pdf`,
                    pdfBase64,
                }),
            });
            const data = await res.json().catch(() => null);
            if (!res.ok || !data?.ok) {
                // A definitive failure may be retried with a fresh key; an
                // unknown outcome keeps the key so it can never duplicate.
                if (data?.sendStatus !== 'unknown' && data?.sendStatus !== 'in_progress') {
                    idempotencyKeyRef.current = null;
                }
                throw new Error(data?.error || copy('تعذر إرسال المستند عبر واتساب الآن.', 'Could not send the document via WhatsApp.'));
            }
            idempotencyKeyRef.current = null;
            setConfirming(false);
            setIsOpen(false);
            setStatus('success');
            setFeedback(copy(`أُرسل ${label} رقم ${number} عبر واتساب إلى ${phone}.`, `Sent via WhatsApp to ${phone}.`));
            feedbackTimerRef.current = setTimeout(() => setStatus('idle'), 5000);
        } catch (error) {
            setStatus('error');
            setFeedback(error instanceof Error ? error.message : copy("تعذر تجهيز المستند.", "Could not prepare the document."));
            feedbackTimerRef.current = setTimeout(() => setStatus('idle'), 6000);
        } finally {
            sendingRef.current = false;
        }
    };

    const handleNativeShare = async () => {
        if (!preparedFile || !nativeShareAvailable) return;
        const finalMessage = message.trim();
        // Call share immediately in the click handler while user activation exists.
        let operation: Promise<void>;
        try {
            operation = navigator.share({ title: documentTitle || label, text: finalMessage, files: [preparedFile] });
        } catch (error) {
            setStatus('error');
            setFeedback(copy('تعذر فتح قائمة المشاركة.', 'Could not open the share menu.'));
            return;
        }
        setIsOpen(false);
        setStatus('loading');
        try {
            await operation;
            setStatus('success');
            setFeedback(copy('تم تسليم الملف لتطبيق المشاركة. تأكد من اختيار واتساب والمستلم ثم أرسل.', 'File handed to your share app. Choose WhatsApp and the recipient, then send.'));
        } catch (error) {
            const cancelled = error instanceof DOMException && error.name === 'AbortError';
            setStatus(cancelled ? 'idle' : 'error');
            setFeedback(cancelled ? copy('أُلغيت المشاركة، ولم يُرسل الملف.', 'Sharing cancelled; the file was not sent.')
                : copy('تعذرت المشاركة عبر الجهاز. استخدم واتساب أو حمّل PDF.', 'Device sharing failed. Use WhatsApp or download the PDF.'));
        }
    };

    // ======= Render =======
    const isLoading = status === 'loading';

    return (
        <div className={`relative ${className}`} ref={dropdownRef}>

            {/* زر الإرسال الرئيسي */}
            <button
                onClick={() => !disabled && !isLoading && setIsOpen(o => !o)}
                disabled={disabled || isLoading}
                aria-expanded={isOpen}
                title={disabled ? (disabledTitle || copy("احفظ أولًا", "Save first")) : copy("مشاركة المستند", "Share document")}
                className={`
          flex items-center gap-2 px-4 py-2.5 rounded-xl font-black text-sm shadow-lg transition-all duration-200
          ${disabled || isLoading
                        ? 'bg-gray-300 text-white cursor-not-allowed shadow-none'
                        : status === 'success'
                            ? 'bg-green-600 text-white'
                            : status === 'error'
                                ? 'bg-red-500 text-white'
                            : 'bg-[#25D366] hover:bg-[#1da851] active:scale-95 text-white'
                    }
        `}
            >
                {isLoading
                    ? <Loader2 size={16} className="animate-spin" />
                    : status === 'success'
                        ? <CheckCircle size={16} />
                        : status === 'error'
                            ? <AlertCircle size={16} />
                            : (
                                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-white" xmlns="http://www.w3.org/2000/svg">
                                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
                                    <path d="M12 0C5.373 0 0 5.373 0 12c0 2.127.558 4.126 1.528 5.858L0 24l6.335-1.658A11.945 11.945 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 01-5.017-1.376l-.36-.214-3.734.979.994-3.634-.235-.374A9.818 9.818 0 1112 21.818z" />
                                </svg>
                            )
                }
                <span>
                    {isLoading ? copy("جاري الإرسال...", "Sending…") : status === 'success' ? copy("تم ✓", "Done") : status === 'error' ? copy("خطأ!", "Error") : copy("إرسال", "Share")}
                </span>
            </button>

            {feedback && status !== 'loading' && (
                <div role="status" className={`mt-2 max-w-80 rounded-xl p-3 text-xs font-bold shadow-sm ${status === 'error' ? 'bg-red-50 text-red-700' : status === 'idle' ? 'bg-gray-50 text-gray-700' : 'bg-green-50 text-green-800'}`}>
                    {feedback}
                </div>
            )}

            {/* الدرابدون */}
            {isOpen && (
                <div className="fixed inset-x-4 top-24 max-h-[calc(100dvh-7rem)] overflow-y-auto sm:absolute sm:inset-x-auto sm:top-full sm:mt-2 sm:end-0 sm:w-80 bg-white rounded-2xl shadow-2xl border border-gray-100 z-[9999] animate-in">
                    {/* Header */}
                    <div className="bg-gradient-to-r from-[#25D366] to-[#128C7E] p-4 text-white">
                        <div className="flex justify-between items-center mb-1">
                            <span className="font-black text-base flex items-center gap-2">
                                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-white" xmlns="http://www.w3.org/2000/svg">
                                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" /><path d="M12 0C5.373 0 0 5.373 0 12c0 2.127.558 4.126 1.528 5.858L0 24l6.335-1.658A11.945 11.945 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 01-5.017-1.376l-.36-.214-3.734.979.994-3.634-.235-.374A9.818 9.818 0 1112 21.818z" />
                                </svg>
                                {copy("إرسال عبر واتساب", "Share via WhatsApp")}
                            </span>
                            <button title={copy("إغلاق نافذة المشاركة", "Close sharing options")} onClick={() => setIsOpen(false)} className="text-white/70 hover:text-white">
                                <X size={16} />
                            </button>
                        </div>
                        <p className="text-white/80 text-xs">{documentTitle || label}</p>
                    </div>

                    <div className="p-4 space-y-3">
                        {/* رقم الهاتف */}
                        <div>
                            <label className="text-[11px] font-black text-gray-700 mb-1 flex items-center gap-1">
                                <Phone size={11} /> {copy("رقم واتساب المستلم", "Recipient WhatsApp number")}
                            </label>
                            <input
                                type="tel"
                                title={copy("رقم واتساب مع كود الدولة", "WhatsApp number with country code")}
                                placeholder="966501234567"
                                value={phone}
                                onChange={e => {
                                    setPhone(e.target.value
                                        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
                                        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)));
                                    setConfirming(false);
                                }}
                                className="w-full p-2.5 border border-gray-300 rounded-xl text-sm text-gray-900 bg-white font-mono font-bold outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366] text-left placeholder-gray-400"
                                dir="ltr"
                            />
                            <p className="text-[10px] text-gray-500 mt-1">{copy("يقبل 05 أو +966 أو 00966، ويُرسل الملف مباشرة من رقم جيلكو الرسمي.", "Accepts 05, +966 or 00966; sent directly from the JEELCO number.")}</p>
                        </div>

                        {/* الرسالة */}
                        <div>
                            <label className="text-[11px] font-black text-gray-700 mb-1 flex items-center gap-1">
                                <MessageCircle size={11} /> {copy("نص الرسالة ثم ملف PDF", "Message, then the PDF file")}
                            </label>
                            <textarea
                                title={copy("نص الرسالة المرفقة", "Message to send")}
                                value={message}
                                readOnly
                                rows={4}
                                className="w-full p-2.5 border border-gray-300 rounded-xl text-xs text-gray-900 bg-white font-bold outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366] resize-none leading-relaxed"
                            />
                        </div>

                        {nativeShareAvailable && preparedFile && (
                            <button onClick={handleNativeShare} className="w-full bg-[#128C7E] hover:bg-[#0e7267] text-white py-2.5 rounded-xl font-black text-xs">
                                {copy('مشاركة ملف PDF عبر تطبيقات الجهاز', 'Share PDF using device apps')}
                            </button>
                        )}
                        {filePreparing && <p className="text-[10px] text-gray-500">{copy('جاري تجهيز خيار مشاركة الملف…', 'Preparing file sharing…')}</p>}

                        {confirming && (
                            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs font-bold text-amber-900 leading-relaxed">
                                {copy(`تأكيد الإرسال: سيصل ${label} رقم ${number} ملف PDF إلى الرقم ${phone} من رقم جيلكو الرسمي.`, `Confirm: ${label} ${number} PDF will be sent to ${phone}.`)}
                                <button onClick={() => setConfirming(false)} className="mt-2 block underline">{copy('إلغاء التأكيد', 'Cancel')}</button>
                            </div>
                        )}

                        {/* أزرار الإجراءات */}
                        <div className="grid grid-cols-2 gap-2 pt-1">
                            <button
                                title={copy("إرسال عبر واتساب", "Share via WhatsApp")}
                                disabled={isLoading}
                                onClick={() => handleShare('whatsapp')}
                                className="flex items-center justify-center gap-2 bg-[#25D366] hover:bg-[#1da851] text-white py-2.5 rounded-xl font-black text-sm transition-all active:scale-95 shadow-md"
                            >
                                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-white" xmlns="http://www.w3.org/2000/svg">
                                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" /><path d="M12 0C5.373 0 0 5.373 0 12c0 2.127.558 4.126 1.528 5.858L0 24l6.335-1.658A11.945 11.945 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 21.818a9.818 9.818 0 01-5.017-1.376l-.36-.214-3.734.979.994-3.634-.235-.374A9.818 9.818 0 1112 21.818z" />
                                </svg>
                                {confirming ? copy('تأكيد الإرسال', 'Confirm send') : 'WhatsApp'}
                            </button>
                            <button
                                title={copy("تحميل المستند كملف PDF", "Download document as PDF")}
                                onClick={() => handleShare('download')}
                                className="flex items-center justify-center gap-2 bg-gray-800 hover:bg-black text-white py-2.5 rounded-xl font-black text-sm transition-all active:scale-95 shadow-md"
                            >
                                <Download size={15} />
                                {copy("تحميل PDF", "Download PDF")}
                            </button>
                        </div>

                        {/* ملاحظة طريقة العمل */}
                        <div className="bg-blue-50 rounded-xl p-3 text-[10px] text-blue-700 font-bold leading-relaxed">
                            {copy("يرسل المستند مباشرة من رقم جيلكو الرسمي بعد تأكيدك الرقم، ولا يرسل شيء تلقائيا عند الحفظ.", "Sent directly from the JEELCO number after you confirm. Nothing is sent automatically on save.")}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
