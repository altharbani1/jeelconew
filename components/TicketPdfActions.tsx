import { useEffect, useState } from 'react';
import { prepareShareFile } from '../lib/pdfShareService';
import { normalizeWhatsAppPhone, whatsappMessageUrl } from '../lib/whatsappShare';

export function TicketPdfActions({ source, number, phone, message }: { message: string; source?: Document; number: string; phone?: string }) {
    const [file, setFile] = useState<File>();
    const [url, setUrl] = useState('');
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    const [native, setNative] = useState(false);
    const [sharing, setSharing] = useState(false);
    const [downloaded, setDownloaded] = useState(false);
    const [notice, setNotice] = useState('');
    useEffect(() => {
        if (!source) return;
        let active = true;
        let objectUrl = '';
        setFailed(false);
        prepareShareFile('maintenance-ticket-pdf', `تذكرة_${number}`, source).then(pdf => {
            if (!active) return;
            objectUrl = URL.createObjectURL(pdf);
            setUrl(objectUrl);
            setFile(pdf);
            try { setNative(Boolean(navigator.share && navigator.canShare?.({ files: [pdf] }))); }
            catch { setNative(false); }
        }).catch(() => { if (active) setFailed(true); });
        return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [source, number, attempt]);

    async function share() {
        if (!file) return;
        setSharing(true);
        setNotice('');
        try { await navigator.share({ files: [file], text: message }); }
        catch (error) {
            if (!(error instanceof Error && error.name === 'AbortError')) {
                setNative(false);
                setNotice('تعذرت مشاركة المرفق من الجهاز.');
            }
        } finally { setSharing(false); }
    }

    const action = 'inline-flex min-h-11 items-center rounded-lg border px-3 text-sm font-bold';
    return <div className="mb-2 flex flex-wrap items-center gap-2" aria-live="polite">
        {failed ? <><span>تعذر تجهيز ملف التذكرة.</span><button className={action} onClick={() => setAttempt(value => value + 1)}>إعادة المحاولة</button></>
            : !file ? <span>جارٍ تجهيز ملف التذكرة…</span> : <>
                {native && <button className={action + ' bg-green-700 text-white'} disabled={sharing} onClick={share}>مشاركة الملف واختيار واتساب</button>}
                <a className={action} href={url} download={file.name} onClick={() => setDownloaded(true)}>تنزيل ملف التذكرة</a>
                {downloaded && <a className={action} target="_blank" rel="noopener noreferrer" href={whatsappMessageUrl(normalizeWhatsAppPhone(phone || ''), message)}>فتح واتساب وإرفاق الملف</a>}
                <p className="w-full text-xs text-slate-700">{notice} {downloaded ? 'اختر الملف من التنزيلات وأرفقه في المحادثة.' : native ? 'اختر واتساب ثم حدد المستلم من قائمة المشاركة.' : 'نزّل الملف أولًا، ثم افتح واتساب وأرفقه في المحادثة.'}</p>
            </>}
    </div>;
}
