
import { normalizeWhatsAppPhone, whatsappMessageUrl } from './whatsappShare';
import { PX_PER_MM, pageCanvasHeightPx, pdfPageKind, pdfPageLayout, sliceHeightMm } from './pdfLayout.mjs';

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

/**
 * The one safe print invocation: wait for Cairo and the document's
 * images (bounded, so a stuck image can never block printing), then
 * open the browser print dialog. Every print button routes here
 * instead of calling window.print() directly.
 */
export async function printDocument(elementId?: string): Promise<void> {
    const element = (elementId ? document.getElementById(elementId) : null)
        || document.getElementById('printable-area')
        || document.querySelector('.jf-print-doc,.jf-print-doc-landscape,.print-document,.quote-print-document');
    const wait = element instanceof HTMLElement
        ? waitForDocumentAssets(element)
        : Promise.resolve(document.fonts?.ready).then(() => undefined);
    await Promise.race([wait, new Promise<void>(resolve => setTimeout(resolve, 3000))]);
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
        /* Screen paper-frame must not leak into the capture. */
        ${scope} > * { outline: none !important; }
        ${scope} :is(.jf-print-doc,.jf-print-doc-landscape,.a4-page,.jf-contract-page) {
            border: 0 !important; outline: none !important; padding: 0 !important;
        }
    `];
    // Single source of truth: re-emit the document's own @media print
    // rules — index.html print engine, Tailwind print: variants AND the
    // per-component <style> blocks (warranty, subcontract, HR, forms) —
    // scoped to the capture clone. The old hand-copied list drifted from
    // print with every edit and never saw component rules at all.
    const scopeSelector = (selector: string): string | null => {
        let sel = selector.trim();
        // Isolation anchors and page-shell resets are print-layout only;
        // inside the clone they would hide or distort the document.
        if (sel.includes(':has(') || sel.includes(':not(')) return null;
        sel = sel.replace(/^body\s+#root\s+/, '').replace(/^body\s+/, '');
        if (!sel || sel === '*' || sel === '#root' || sel === 'html' || sel === 'body') return null;
        // Match the clone root itself (direct child) and descendants.
        return `${scope} ${sel}, ${scope} > ${sel}`;
    };
    const emit = (rule: CSSRule): void => {
        if (rule instanceof CSSMediaRule) {
            if (!rule.conditionText.includes('print')) return;
            for (const inner of Array.from(rule.cssRules)) emit(inner);
            return;
        }
        if (!(rule instanceof CSSStyleRule)) return; // @page etc. stay print-only
        const css = rule.style.cssText;
        // visibility/all:unset shell rules must never reach the clone.
        if (/visibility\s*:\s*hidden/.test(css) || /(^|;)\s*all\s*:/.test(css)) return;
        // Split on top-level commas only: :is(.a,.b) lists must survive.
        const parts: string[] = [];
        let depth = 0; let current = '';
        for (const ch of rule.selectorText) {
            if (ch === '(' || ch === '[') depth += 1;
            if (ch === ')' || ch === ']') depth -= 1;
            if (ch === ',' && depth === 0) { parts.push(current); current = ''; }
            else current += ch;
        }
        if (current) parts.push(current);
        const selectors = parts
            .map(scopeSelector).filter((sel): sel is string => Boolean(sel));
        if (selectors.length) rules.push(`${selectors.join(', ')} { ${css} }`);
    };
    for (const sheet of Array.from(sourceDocument.styleSheets)) {
        let cssRules: CSSRuleList;
        try { cssRules = sheet.cssRules; } catch { continue; }
        for (const rule of Array.from(cssRules)) emit(rule);
    }
    return rules.join('\n');
}

/** Arabic running header/footer drawn with Cairo, matching @page print
 *  (jsPDF's built-in Helvetica cannot shape Arabic). */
function arabicTextImage(text: string): { data: string; aspect: number } | null {
    try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        const font = '700 42px "Cairo Variable", "Segoe UI", sans-serif';
        ctx.font = font;
        canvas.width = Math.ceil(ctx.measureText(text).width) + 16;
        canvas.height = 64;
        const draw = canvas.getContext('2d');
        if (!draw) return null;
        draw.font = font;
        draw.fillStyle = '#64748b';
        draw.textAlign = 'center';
        draw.textBaseline = 'middle';
        draw.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
        return { data: canvas.toDataURL('image/png'), aspect: canvas.width / canvas.height };
    } catch { return null; }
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
    // Inline !important: generated print rules (e.g. width:210mm) must
    // never widen the clone beyond the print content width.
    root.style.setProperty('width', `${captureWidthPx}px`, 'important');
    root.style.maxWidth = 'none';
    root.style.minWidth = '0';
    root.style.margin = '0';
    if (isPrintDoc) root.style.padding = '0';
    root.style.border = '0';
    root.style.borderRadius = '0';
    root.style.boxShadow = 'none';
    root.style.overflow = 'visible';
    root.style.background = '#ffffff';
    root.querySelectorAll<HTMLElement>('.a4-page, .jf-contract-page').forEach(section => {
        section.style.setProperty('width', `${captureWidthPx}px`, 'important');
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
        // Quote sections and contract sheets are independent A4 pages in
        // print (break-after: page); capture each on its own so a sheet
        // never starts mid-page in the PDF.
        const pages = Array.from(root.querySelectorAll<HTMLElement>('.jf-contract-page, .a4-page'));
        const targets = pages.length > 0 ? pages : [root];
        const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
        const pdf = new jsPDF({ orientation: layout.orientation, unit: 'mm', format: 'a4', compress: true });
        pdf.setProperties({ title: fileName, author: 'JEELCO Finance', creator: 'JEELCO Finance' });

        // Known limitation: a table longer than one sheet does not repeat
        // its <thead> on PDF slices 2+ (browser print does); rows are
        // never split and section sheets always start a fresh page.
        const slices: Array<{ image: string; width: number; height: number }> = [];
        for (const target of targets) {
            const targetRect = target.getBoundingClientRect();
            const pixelCapScale = Math.sqrt(24_000_000 / Math.max(1, targetRect.width * targetRect.height));
            const canvas = await html2canvas(target, {
                scale: Math.max(1, Math.min(2.5, pixelCapScale)),
                // Fixed print viewport: media queries (Tailwind sm/md/lg)
                // resolve exactly as in browser print at this page width,
                // on phone and desktop alike — never at device width.
                windowWidth: layout.captureWidthPx,
                windowHeight: Math.round(layout.contentHeight * PX_PER_MM),
                useCORS: true,
                allowTaint: false,
                backgroundColor: '#ffffff',
                logging: false,
                foreignObjectRendering: false,
            });
            const pageHeight = pageCanvasHeightPx(canvas.width, layout);
            for (let y = 0; y < canvas.height;) {
                const pageEnd = getSafePageEnd(target, canvas, y, pageHeight, Math.round(pageHeight * 0.025), true);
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
            // Same Arabic Cairo header/footer as @page print margins.
            const headerImg = arabicTextImage('جيلكو المالية | JEELCO Finance');
            const footerImg = arabicTextImage(`صفحة ${index + 1} من ${slices.length}`);
            if (headerImg && footerImg) {
                const textHeight = 4.2;
                pdf.addImage(headerImg.data, 'PNG',
                    layout.pageWidth / 2 - (textHeight * headerImg.aspect) / 2,
                    layout.headerY - textHeight + 1, textHeight * headerImg.aspect, textHeight);
                pdf.addImage(footerImg.data, 'PNG',
                    layout.pageWidth / 2 - (textHeight * footerImg.aspect) / 2,
                    layout.footerY - textHeight + 1, textHeight * footerImg.aspect, textHeight);
            } else {
                pdf.setTextColor(100, 116, 139);
                pdf.setFont('helvetica', 'bold');
                pdf.setFontSize(9);
                pdf.text('JEELCO Finance', layout.pageWidth / 2, layout.headerY, { align: 'center' });
                pdf.text(`Page ${index + 1} of ${slices.length}`, layout.pageWidth / 2, layout.footerY, { align: 'center' });
            }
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
