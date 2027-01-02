
import { normalizeWhatsAppPhone, whatsappMessageUrl } from './whatsappShare';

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

/**
 * توليد PDF من عنصر HTML
 */
export async function generatePdfBlob(elementId: string, fileName: string, sourceDocument = document): Promise<Blob> {
    const element = sourceDocument.getElementById(elementId);
    if (!element) throw new Error(`العنصر "${elementId}" غير موجود`);

    await waitForDocumentAssets(element);

    // عروض الأسعار تتكون من صفحات A4 مستقلة. تصوير كل صفحة على حدة
    // يمنع الصفحة البيضاء والملف الضخم الناتجين عن تصوير الحاوية كاملة.
    const pages = Array.from(element.querySelectorAll<HTMLElement>('.a4-page'));
    const targets = pages.length > 0 ? pages : [element];
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
    const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
    pdf.setProperties({ title: fileName, author: 'JEELCO Finance', creator: 'JEELCO Finance' });

    const ticketReference = element.dataset.ticketReference;
    // Exported/shared PDFs carry the same Page Border as browser printing:
    // content sits inside a double navy/teal frame with header and paging.
    const marginX = ticketReference === undefined ? 10 : 12;
    const marginTop = 14;
    const marginBottom = 14;
    const contentWidth = 210 - 2 * marginX;
    const contentHeight = 297 - marginTop - marginBottom;
    const slices: Array<{ image: string; width: number; height: number }> = [];
    for (let index = 0; index < targets.length; index += 1) {
        // A4 at 2.5x is about 240 dpi. Cap total canvas pixels so a very
        // long register cannot exhaust mobile memory (C-08); A4 sections
        // are far below the cap and keep full quality.
        const targetRect = targets[index].getBoundingClientRect();
        const pixelCapScale = Math.sqrt(24_000_000 / Math.max(1, targetRect.width * targetRect.height));
        const canvas = await html2canvas(targets[index], {
            scale: Math.max(1, Math.min(2.5, pixelCapScale)),
            useCORS: true,
            allowTaint: false,
            backgroundColor: '#ffffff',
            logging: false,
            foreignObjectRendering: false,
            onclone: (clonedDocument: Document) => {
                const cloned = clonedDocument.getElementById(elementId);
                if (cloned) {
                    cloned.style.border = '0';
                    cloned.style.boxShadow = 'none';
                    cloned.style.borderRadius = '0';
                }
                clonedDocument.querySelectorAll<HTMLElement>('.no-print, .print\\:hidden').forEach(node => {
                    node.style.display = 'none';
                });
                if (cloned?.classList.contains('quote-print-document')) {
                    cloned.querySelectorAll<HTMLElement>('.a4-page').forEach(section => {
                        section.style.margin = '0';
                        section.style.boxShadow = 'none';
                        section.style.minHeight = '0';
                        section.style.height = 'auto';
                    });
                    cloned.querySelectorAll<HTMLElement>('.a4-page > .relative').forEach(inner => {
                        inner.style.margin = '0';
                    });
                    cloned.querySelectorAll<HTMLElement>('header').forEach(header => {
                        header.style.minHeight = '0';
                    });
                }
            },
        });

        // A quote section can grow beyond one A4 sheet when editable terms or
        // obligations are long. Slice tall canvases into page-sized images so
        // exporting never squeezes or silently drops their lower content.
        const pageCanvasHeight = Math.floor((canvas.width * contentHeight) / contentWidth);
        // A quoted A4 section may exceed the ideal raster height by a few
        // millimetres because CSS millimetres and canvas pixels round
        // differently. Keep that small tail on its section page instead of
        // exporting an almost empty page containing only the frame edge.
        const tailTolerance = element.classList.contains('quote-print-document')
            ? Math.floor(pageCanvasHeight * 0.12)
            : 3;
        for (let y = 0; y < canvas.height;) {
            const pageEnd = getSafePageEnd(targets[index], canvas, y, pageCanvasHeight, tailTolerance,
                true);
            const sliceHeight = pageEnd - y;
            const pageCanvas = document.createElement('canvas');
            pageCanvas.width = canvas.width;
            pageCanvas.height = sliceHeight;
            const context = pageCanvas.getContext('2d');
            if (!context) throw new Error('تعذر تجهيز صفحة PDF');
            context.drawImage(canvas, 0, y, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);

            // JPEG at 0.92 on a white page: a fraction of the PNG size
            // with no visible loss on text/borders (C-08).
            const image = pageCanvas.toDataURL('image/jpeg', 0.92);
            const naturalHeight = (sliceHeight * contentWidth) / canvas.width;
            const scaleToPage = Math.min(1, contentHeight / naturalHeight);
            slices.push({
                image,
                width: contentWidth * scaleToPage,
                height: naturalHeight * scaleToPage,
            });
            pageCanvas.width = 0; pageCanvas.height = 0;
            y = pageEnd;
        }
    }

    slices.forEach((slice, index) => {
        if (index > 0) pdf.addPage('a4', 'p');
        pdf.addImage(slice.image, 'JPEG', (210 - slice.width) / 2, marginTop, slice.width, slice.height, undefined, 'FAST');
        // Document Border: outer navy + inner teal, clear of header/footer.
        pdf.setDrawColor(27, 43, 91);
        pdf.setLineWidth(0.35);
        pdf.rect(6, 6, 198, 285);
        pdf.setDrawColor(8, 116, 116);
        pdf.setLineWidth(0.55);
        pdf.rect(7.6, 7.6, 194.8, 281.8);
        pdf.setTextColor(100, 116, 139);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8);
        pdf.text('JEELCO Finance', 105, 11.2, { align: 'center' });
        pdf.text(`Page ${index + 1} of ${slices.length}`, 105, 293.5, { align: 'center' });
    });

    return pdf.output('blob');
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
