
import { normalizeWhatsAppPhone, whatsappMessageUrl } from './whatsappShare';
import { pageCanvasHeightPx, pdfPageKind, pdfPageLayout, sliceHeightMm } from './pdfLayout.mjs';

/**
 * 📄 خدمة PDF الاحترافية — JilcoPdfService
 * توليد PDF من عنصر HTML ومشاركته عبر واتساب أو تحميله
 */

export interface ShareOptions {
    sourceDocument?: Document;
    elementId: string;        // id للعنصر المراد تحويله لـ PDF
    fileName: string;         // اسم ملف PDF مثل: "فاتورة_INV-001"
    recipientPhone?: string;  // رقم واتساب مع كود الدولة مثل: "966501234567"
    message?: string;         // رسالة مرافقة للواتساب
    documentTitle?: string;   // عنوان المستند للمشاركة
}

export type ShareResult =
    | { status: 'shared' }         // تم المشاركة عبر Web Share API
    | { status: 'manual_attachment'; whatsappUrl: string; whatsappOpened: boolean }
    | { status: 'error'; message: string };

export async function prepareShareFile(elementId: string, fileName: string, sourceDocument = document): Promise<File> {
    const blob = await generatePdfBlob(elementId, fileName, sourceDocument);
    return new File([blob], `${fileName}.pdf`, { type: 'application/pdf', lastModified: Date.now() });
}

function savePdfBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${fileName}.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Find a page break between rendered text lines or before an image. */
function getSafePageEnd(target: HTMLElement, canvas: HTMLCanvasElement, start: number, pageHeight: number, tailTolerance = 3, keepRows = false): number {
    const idealEnd = Math.min(start + pageHeight, canvas.height);
    // Independent width/height rounding during rasterization can leave a
    // one- or two-pixel strip after an otherwise exact A4 section.
    if (canvas.height - idealEnd <= tailTolerance) return canvas.height;

    const targetRect = target.getBoundingClientRect();
    const scale = canvas.width / targetRect.width;
    const occupied: Array<{ top: number; bottom: number }> = [];
    const addRect = (rect: DOMRect) => {
        if (rect.width <= 0 || rect.height <= 0) return;
        occupied.push({
            top: Math.max(0, (rect.top - targetRect.top) * scale),
            bottom: Math.min(canvas.height, (rect.bottom - targetRect.top) * scale)
        });
    };

    // A quote item may contain several description lines. Cut at the start of
    // a crossing row. Do this before line-by-line checks: adjacent table rows
    // share borders, so repeatedly backing up through them would reach the
    // table header and force a split at the original page boundary.
    if (keepRows) {
        for (const row of Array.from(target.querySelectorAll('tr, .jf-keep'))) {
            const rect = row.getBoundingClientRect();
            const top = (rect.top - targetRect.top) * scale;
            const bottom = (rect.bottom - targetRect.top) * scale;
            if (rect.height * scale < pageHeight * 0.9
                && top < idealEnd - 2 && bottom > idealEnd + 2
                && top >= start + pageHeight * 0.5) {
                return Math.floor(top);
            }
        }
    }

    // Range rectangles describe individual text lines, including wrapped Arabic
    // paragraphs. Element rectangles alone would treat an entire paragraph as
    // one indivisible block and leave large blank parts of a PDF page.
    const walker = target.ownerDocument.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    let textNode: Node | null;
    while ((textNode = walker.nextNode())) {
        if (!textNode.textContent?.trim()) continue;
        const range = target.ownerDocument.createRange();
        range.selectNodeContents(textNode);
        for (const rect of Array.from(range.getClientRects())) addRect(rect);
    }
    for (const image of Array.from(target.querySelectorAll('img'))) addRect(image.getBoundingClientRect());

    // Never extend a slice beyond A4. Move its end up to a gap when a glyph or
    // image crosses the intended cut, leaving that content for the next page.
    let safeEnd = idealEnd;
    for (let attempt = 0; attempt < occupied.length; attempt += 1) {
        const crossing = occupied.find(({ top, bottom }) => top < safeEnd + 2 && bottom > safeEnd - 2);
        if (!crossing) break;
        safeEnd = Math.floor(crossing.top) - 3;
    }
    return safeEnd >= start + pageHeight * (keepRows ? 0.5 : 0.7) ? safeEnd : idealEnd;
}

async function waitForDocumentAssets(element: HTMLElement): Promise<void> {
    await element.ownerDocument.fonts?.ready;
    const images = Array.from(element.querySelectorAll<HTMLImageElement>('img'));
    await Promise.all(images.map(async image => {
        if (!image.complete) {
            await new Promise<void>(resolve => {
                image.addEventListener('load', () => resolve(), { once: true });
                image.addEventListener('error', () => resolve(), { once: true });
            });
        }
        try { await image.decode(); } catch { /* continue if decoding is unsupported */ }
    }));
}

export async function printDocument(elementId: string): Promise<void> {
    const element = document.getElementById(elementId);
    if (!element) throw new Error(`العنصر "${elementId}" غير موجود`);
    await waitForDocumentAssets(element);
    window.print();
}

/** Open the same paginated PDF used for sharing, so printed quotes match the
 * file sent to customers. Open the tab before generation to avoid popup blocks. */
export async function openPdfForPrinting(elementId: string, fileName: string): Promise<'opened' | 'downloaded'> {
    const preview = window.open('about:blank', '_blank');
    try {
        const blob = await generatePdfBlob(elementId, fileName);
        const url = URL.createObjectURL(blob);
        if (preview && !preview.closed) {
            preview.location.replace(url);
            setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
            return 'opened';
        }
        const link = document.createElement('a');
        link.href = url;
        link.download = `${fileName}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
        return 'downloaded';
    } catch (error) {
        preview?.close();
        throw error;
    }
}


const CAPTURE_ID = 'jf-pdf-capture';

/**
 * Print-equivalent CSS for the capture clone. Browser print applies the
 * @media print rules in index.html plus Tailwind `print:` variants; a plain
 * screenshot of the screen element applied neither, then shrank the result
 * into a different frame — that is why WhatsApp PDFs differed from print in
 * scale, wrapping and margins, differently per document width (860/900px,
 * quote 210mm, phone viewport). The clone is laid out at the exact print
 * content width with these rules, scoped so the visible page is untouched.
 */
function printCaptureCss(sourceDocument: Document): string {
    const scope = `#${CAPTURE_ID}`;
    const rules: string[] = [`
        ${scope} * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        ${scope} .no-print { display: none !important; }
        ${scope} :is(.jf-print-doc,.jf-print-doc-landscape) .overflow-x-auto { overflow: visible !important; }
        ${scope} :is(.jf-print-doc,.jf-print-doc-landscape) table { width: 100% !important; min-width: 0 !important; font-size: 11px !important; }
        ${scope} :is(.jf-print-doc,.jf-print-doc-landscape) th,
        ${scope} :is(.jf-print-doc,.jf-print-doc-landscape) td { padding-inline: 4px !important; }
        ${scope} .jf-voucher { display: flex !important; flex-direction: column !important; min-height: 246mm !important; }
        ${scope} .jf-voucher .jf-voucher-end { margin-top: auto !important; }
        ${scope} .jf-tax-document { font-size: 10.5px !important; }
        ${scope} .jf-tax-document table { table-layout: fixed !important; font-size: 10px !important; }
        ${scope} .jf-tax-document th, ${scope} .jf-tax-document td { white-space: normal !important; overflow-wrap: break-word !important; word-break: normal !important; }
        ${scope} .jf-tax-document td span { white-space: nowrap !important; }
        ${scope} .jf-tax-document dl dt, ${scope} .jf-tax-document dl dd { padding-block: 2.5px !important; }
        ${scope} .jf-tax-document h2 { font-size: 20px !important; margin-block: 4px 0 !important; }
        ${scope} .jf-tax-document table td { padding-block: 3px !important; }
        ${scope} .jf-tax-document img[alt="رمز QR الضريبي"] { width: 88px !important; height: 88px !important; }
        ${scope} .jf-customer-statement table { table-layout: fixed !important; font-size: 10px !important; }
        ${scope} .jf-customer-statement th, ${scope} .jf-customer-statement td { white-space: normal !important; overflow-wrap: anywhere !important; word-break: break-word !important; }
        ${scope} .jf-customer-statement td span { white-space: nowrap !important; }
        ${scope} .jf-project-document { font-size: 11px !important; }
        ${scope} .jf-project-document table { table-layout: fixed !important; font-size: 10px !important; }
        ${scope} .jf-project-document th, ${scope} .jf-project-document td { white-space: normal !important; overflow-wrap: anywhere !important; word-break: break-word !important; }
        ${scope} .jf-contract-document { font-size: 10.5px !important; }
        ${scope} .jf-contract-document p { line-height: 1.6 !important; margin-block: 2px !important; }
        ${scope} .jf-contract-document dl dt, ${scope} .jf-contract-document dl dd { padding-block: 2.5px !important; }
        ${scope} .jf-contract-document table { table-layout: fixed !important; font-size: 10.5px !important; }
        ${scope} .jf-contract-document table td { padding-block: 3px !important; }
        ${scope} .jf-contract-document th, ${scope} .jf-contract-document td { white-space: normal !important; overflow-wrap: anywhere !important; }
        ${scope} .jf-contract-page { min-height: 0 !important; }
        ${scope} .jf-hr-print table { font-size: 10px !important; }
        ${scope} .jf-hr-print td { padding-block: 2px !important; }
        ${scope} .quote-print-document table { width: 100% !important; table-layout: fixed !important; }
        ${scope} .quote-print-document th, ${scope} .quote-print-document td { overflow-wrap: break-word !important; word-break: normal !important; }
        ${scope} .quote-print-document .a4-page { width: auto !important; height: auto !important; min-height: 0 !important; overflow: visible !important; box-shadow: none !important; }
        ${scope} .quote-print-document .quote-flow,
        ${scope} .quote-print-document .quote-flow > .relative,
        ${scope} .quote-print-document .quote-flow > .relative > .flex-1 { display: block !important; overflow-wrap: anywhere; }
        ${scope} .quote-print-document .a4-page::after { content: none !important; display: none !important; }
        ${scope} .quote-print-document table td, ${scope} .quote-print-document table th { padding-block: 3px !important; }
        ${scope} .quote-print-document td p { margin-bottom: 1px !important; font-size: 12px !important; }
        ${scope} .quote-print-document td div { padding: 4px 8px !important; font-size: 10.5px !important; line-height: 1.45 !important; }
        ${scope} .quote-print-document header h1 { font-size: 16px !important; line-height: 1.3 !important; }
        ${scope} .quote-print-document header h2 { font-size: 13px !important; line-height: 1.3 !important; }
        ${scope} .quote-print-document header { padding-block: 4px !important; }
    `];
    // Tailwind `print:` variants live in @media print blocks; re-emit only
    // those rules, scoped to the capture clone.
    for (const sheet of Array.from(sourceDocument.styleSheets)) {
        let cssRules: CSSRuleList;
        try { cssRules = sheet.cssRules; } catch { continue; }
        for (const rule of Array.from(cssRules)) {
            if (!(rule instanceof CSSMediaRule) || !rule.conditionText.includes('print')) continue;
            for (const inner of Array.from(rule.cssRules)) {
                if (!(inner instanceof CSSStyleRule) || !inner.selectorText.includes('print\\:')) continue;
                const scoped = inner.selectorText.split(',').map(sel => `${scope} ${sel.trim()}`).join(', ');
                rules.push(`${scoped} { ${inner.style.cssText} }`);
            }
        }
    }
    return rules.join('\n');
}

/** Clone the document off-screen at print content width with print CSS. */
function buildCaptureClone(element: HTMLElement, captureWidthPx: number): { container: HTMLElement; root: HTMLElement } {
    const doc = element.ownerDocument;
    const container = doc.createElement('div');
    container.id = CAPTURE_ID;
    container.setAttribute('aria-hidden', 'true');
    container.style.cssText = `position:fixed;top:0;left:-100000px;width:${captureWidthPx}px;background:#ffffff;z-index:-1;`;
    const style = doc.createElement('style');
    style.textContent = printCaptureCss(doc);
    container.appendChild(style);

    const root = element.cloneNode(true) as HTMLElement;
    // cloneNode copies attributes, not live form values or canvas bitmaps.
    const sync = <T extends Element>(selector: string, apply: (from: T, to: T) => void) => {
        const from = Array.from(element.querySelectorAll<T>(selector));
        const to = Array.from(root.querySelectorAll<T>(selector));
        from.forEach((node, i) => { if (to[i]) apply(node, to[i]); });
    };
    sync<HTMLInputElement>('input', (a, b) => { b.value = a.value; b.checked = a.checked; });
    sync<HTMLTextAreaElement>('textarea', (a, b) => { b.value = a.value; });
    sync<HTMLSelectElement>('select', (a, b) => { b.value = a.value; });
    sync<HTMLCanvasElement>('canvas', (a, b) => {
        b.width = a.width; b.height = a.height;
        b.getContext('2d')?.drawImage(a, 0, 0);
    });

    const isPrintDoc = root.classList.contains('jf-print-doc')
        || root.classList.contains('jf-print-doc-landscape')
        || root.classList.contains('quote-print-document');
    root.style.width = `${captureWidthPx}px`;
    root.style.maxWidth = 'none';
    root.style.minWidth = '0';
    root.style.margin = '0';
    if (isPrintDoc) root.style.padding = '0';
    root.style.border = '0';
    root.style.borderRadius = '0';
    root.style.boxShadow = 'none';
    root.style.overflow = 'visible';
    root.style.background = '#ffffff';
    root.querySelectorAll<HTMLElement>('.a4-page').forEach(section => {
        section.style.width = `${captureWidthPx}px`;
        section.style.margin = '0';
        section.style.boxShadow = 'none';
        section.style.minHeight = '0';
        section.style.height = 'auto';
    });
    container.appendChild(root);
    doc.body.appendChild(container);
    return { container, root };
}

/**
 * توليد PDF من عنصر HTML — بنفس هندسة الطباعة تمامًا:
 * يُعاد تخطيط المستند بعرض محتوى الطباعة (183مم للمالية، 186مم للعرض)
 * مع قواعد الطباعة، ثم يوضع بلا تصغير داخل إطار الصفحة نفسه.
 */
export async function generatePdfBlob(elementId: string, fileName: string, sourceDocument = document): Promise<Blob> {
    const element = sourceDocument.getElementById(elementId);
    if (!element) throw new Error(`العنصر "${elementId}" غير موجود`);

    await waitForDocumentAssets(element);
    const layout = pdfPageLayout(pdfPageKind(element.classList));
    const { container, root } = buildCaptureClone(element, layout.captureWidthPx);
    try {
        await waitForDocumentAssets(root);
        // Quote sections are independent A4 sheets; capture each on its own.
        const pages = Array.from(root.querySelectorAll<HTMLElement>('.a4-page'));
        const targets = pages.length > 0 ? pages : [root];
        const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
        const pdf = new jsPDF({ orientation: layout.orientation, unit: 'mm', format: 'a4', compress: true });
        pdf.setProperties({ title: fileName, author: 'JEELCO Finance', creator: 'JEELCO Finance' });

        const slices: Array<{ image: string; width: number; height: number }> = [];
        for (const target of targets) {
            const targetRect = target.getBoundingClientRect();
            const pixelCapScale = Math.sqrt(24_000_000 / Math.max(1, targetRect.width * targetRect.height));
            const canvas = await html2canvas(target, {
                scale: Math.max(1, Math.min(2.5, pixelCapScale)),
                useCORS: true,
                allowTaint: false,
                backgroundColor: '#ffffff',
                logging: false,
                foreignObjectRendering: false,
            });
            const pageHeight = pageCanvasHeightPx(canvas.width, layout);
            for (let y = 0; y < canvas.height;) {
                const pageEnd = getSafePageEnd(target, canvas, y, pageHeight, 3, true);
                const sliceHeight = pageEnd - y;
                const pageCanvas = document.createElement('canvas');
                pageCanvas.width = canvas.width;
                pageCanvas.height = sliceHeight;
                const context = pageCanvas.getContext('2d');
                if (!context) throw new Error('تعذر تجهيز صفحة PDF');
                context.drawImage(canvas, 0, y, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);
                const image = pageCanvas.toDataURL('image/jpeg', 0.92);
                const naturalHeight = sliceHeightMm(sliceHeight, canvas.width, layout);
                const scaleToPage = Math.min(1, layout.contentHeight / naturalHeight);
                slices.push({
                    image,
                    width: layout.contentWidth * scaleToPage,
                    height: naturalHeight * scaleToPage,
                });
                pageCanvas.width = 0; pageCanvas.height = 0;
                y = pageEnd;
            }
        }

        slices.forEach((slice, index) => {
            if (index > 0) pdf.addPage('a4', layout.orientation);
            pdf.addImage(slice.image, 'JPEG',
                layout.contentX + (layout.contentWidth - slice.width) / 2,
                layout.contentY, slice.width, slice.height, undefined, 'FAST');
            // Same Document Border as @page print: navy outline offset 1.6mm
            // around the teal border on the margin box.
            pdf.setDrawColor(27, 43, 91);
            pdf.setLineWidth(layout.outline.lineWidth);
            pdf.rect(layout.outline.x, layout.outline.y, layout.outline.width, layout.outline.height);
            pdf.setDrawColor(8, 116, 116);
            pdf.setLineWidth(layout.border.lineWidth);
            pdf.rect(layout.border.x, layout.border.y, layout.border.width, layout.border.height);
            pdf.setTextColor(100, 116, 139);
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(9);
            pdf.text('JEELCO Finance', layout.pageWidth / 2, layout.headerY, { align: 'center' });
            pdf.text(`Page ${index + 1} of ${slices.length}`, layout.pageWidth / 2, layout.footerY, { align: 'center' });
        });

        return pdf.output('blob');
    } finally {
        container.remove();
    }
}

/**
 * تحميل PDF مباشرة
 */
export async function downloadPdf(elementId: string, fileName: string, sourceDocument = document): Promise<void> {
    const blob = await generatePdfBlob(elementId, fileName, sourceDocument);
    savePdfBlob(blob, fileName);
}

/** Browser mail and WhatsApp links cannot attach local files. Download the PDF
 * and open the chosen composer so the user can attach it before sending. */
export async function shareFormDocument(options: {
    elementId: string;
    fileName: string;
    channel: 'whatsapp' | 'email';
    title: string;
    recipientPhone?: string;
    recipientEmail?: string;
}): Promise<{ opened: boolean; url: string }> {
    const { elementId, fileName, channel, title, recipientPhone, recipientEmail } = options;
    const message = `يرجى الاطلاع على ${title}. ملف PDF جاهز للإرفاق.`;
    const phone = recipientPhone?.trim() ? normalizeWhatsAppPhone(recipientPhone) : null;
    if (channel === 'whatsapp' && recipientPhone?.trim() && !phone) {
        throw new Error('رقم الواتساب غير صحيح. أدخل رقمًا دوليًا أو رقم جوال سعودي.');
    }
    const url = channel === 'whatsapp'
        ? whatsappMessageUrl(phone, message)
        : `mailto:${encodeURIComponent(recipientEmail || '')}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(message)}`;

    // Open synchronously after the user click so popup blockers do not discard
    // the destination while PDF generation waits for images and fonts.
    const windowReference = channel === 'whatsapp' ? window.open('about:blank', '_blank') : null;
    if (windowReference) windowReference.opener = null;
    try {
        await downloadPdf(elementId, fileName);
        if (windowReference && !windowReference.closed) windowReference.location.href = url;
        else if (channel === 'email') window.location.href = url;
        return { opened: channel === 'email' || Boolean(windowReference && !windowReference.closed), url };
    } catch (error) {
        windowReference?.close();
        throw error;
    }
}

/** Download the PDF and open a WhatsApp composer. Click-to-chat cannot attach files. */
export async function shareDocument(options: ShareOptions): Promise<ShareResult> {
    const { elementId, fileName, recipientPhone, message, documentTitle, sourceDocument } = options;
    const phone = recipientPhone?.trim() ? normalizeWhatsAppPhone(recipientPhone) : null;
    if (recipientPhone?.trim() && !phone) {
        return { status: 'error', message: 'رقم الواتساب غير صحيح. أدخل رقمًا دوليًا أو رقم جوال سعودي.' };
    }
    const defaultMessage = `مرحباً،\n\nيرجى مراجعة ${documentTitle || fileName} والتواصل معنا لأي استفسار.\n\nجيلكو للمصاعد 🏢`;
    const whatsappUrl = whatsappMessageUrl(phone, message?.trim() || defaultMessage);
    // The click handler calls this before its first await. Reserve the tab while
    // transient user activation is available, then generate the PDF.
    const whatsappWindow = window.open('about:blank', '_blank');
    if (whatsappWindow) whatsappWindow.opener = null;
    try {
        const blob = await generatePdfBlob(elementId, fileName, sourceDocument);
        savePdfBlob(blob, fileName);
        const whatsappOpened = Boolean(whatsappWindow && !whatsappWindow.closed);
        if (whatsappOpened && whatsappWindow) whatsappWindow.location.href = whatsappUrl;
        return { status: 'manual_attachment', whatsappUrl, whatsappOpened };
    } catch (error: unknown) {
        whatsappWindow?.close();
        console.error('Share Error:', error);
        return { status: 'error', message: error instanceof Error ? error.message : 'تعذر المعالجة' };
    }
}
