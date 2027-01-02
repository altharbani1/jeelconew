// A4 geometry shared by browser printing (@page rules in index.html) and
// WhatsApp/download PDF generation (lib/pdfShareService.ts). One source of
// truth so the PDF is laid out at exactly the print content width and the
// frame/header/footer land where Chromium print puts them.
//
// @page jf-finance:           margin 14mm 10mm 16mm, padding 3.5mm
// @page jf-quote:             margin 12mm 9mm 14mm,  padding 3mm
// @page jf-finance-landscape: margin 12mm 10mm 14mm, padding 3.5mm
// Frame: teal border 0.9pt on the margin box, navy outline 0.35pt offset 1.6mm.

export const PX_PER_MM = 96 / 25.4;
export const PT_TO_MM = 25.4 / 72;

const PAGES = {
  finance: { orientation: 'p', pageWidth: 210, pageHeight: 297, marginTop: 14, marginRight: 10, marginBottom: 16, marginLeft: 10, framePad: 3.5 },
  quote: { orientation: 'p', pageWidth: 210, pageHeight: 297, marginTop: 12, marginRight: 9, marginBottom: 14, marginLeft: 9, framePad: 3 },
  landscape: { orientation: 'l', pageWidth: 297, pageHeight: 210, marginTop: 12, marginRight: 10, marginBottom: 14, marginLeft: 10, framePad: 3.5 },
};

export function pdfPageKind(classList) {
  const has = name => (typeof classList?.contains === 'function'
    ? classList.contains(name)
    : Array.from(classList || []).includes(name));
  if (has('quote-print-document')) return 'quote';
  if (has('jf-print-doc-landscape')) return 'landscape';
  return 'finance';
}

export function pdfPageLayout(kind) {
  const page = PAGES[kind] || PAGES.finance;
  const contentX = page.marginLeft + page.framePad;
  const contentY = page.marginTop + page.framePad;
  const contentWidth = page.pageWidth - page.marginLeft - page.marginRight - 2 * page.framePad;
  const contentHeight = page.pageHeight - page.marginTop - page.marginBottom - 2 * page.framePad;
  return {
    ...page,
    contentX,
    contentY,
    contentWidth,
    contentHeight,
    // CSS pixels at 96dpi: the width the document must be laid out at so
    // 1 CSS px in the capture equals 1 CSS px in browser print.
    captureWidthPx: Math.round(contentWidth * PX_PER_MM),
    border: {
      x: page.marginLeft,
      y: page.marginTop,
      width: page.pageWidth - page.marginLeft - page.marginRight,
      height: page.pageHeight - page.marginTop - page.marginBottom,
      lineWidth: 0.9 * PT_TO_MM,
    },
    outline: {
      x: page.marginLeft - 1.6,
      y: page.marginTop - 1.6,
      width: page.pageWidth - page.marginLeft - page.marginRight + 3.2,
      height: page.pageHeight - page.marginTop - page.marginBottom + 3.2,
      lineWidth: 0.35 * PT_TO_MM,
    },
    headerY: page.marginTop - 2.5,
    footerY: page.pageHeight - page.marginBottom + 6.5,
  };
}

/** Height in mm of a canvas slice placed at full print content width. */
export function sliceHeightMm(slicePx, canvasWidthPx, layout) {
  return (slicePx * layout.contentWidth) / canvasWidthPx;
}

/** Canvas pixels that fill one printed page at the layout's content width. */
export function pageCanvasHeightPx(canvasWidthPx, layout) {
  return Math.floor((canvasWidthPx * layout.contentHeight) / layout.contentWidth);
}
