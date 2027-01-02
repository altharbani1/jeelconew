export const PX_PER_MM: number;
export const PT_TO_MM: number;
export type PdfPageKind = 'finance' | 'quote' | 'landscape';
export interface PdfRect { x: number; y: number; width: number; height: number; lineWidth: number }
export interface PdfPageLayout {
  orientation: 'p' | 'l';
  pageWidth: number;
  pageHeight: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  framePad: number;
  contentX: number;
  contentY: number;
  contentWidth: number;
  contentHeight: number;
  captureWidthPx: number;
  border: PdfRect;
  outline: PdfRect;
  headerY: number;
  footerY: number;
}
export function pdfPageKind(classList: DOMTokenList | Iterable<string>): PdfPageKind;
export function pdfPageLayout(kind: PdfPageKind): PdfPageLayout;
export function sliceHeightMm(slicePx: number, canvasWidthPx: number, layout: PdfPageLayout): number;
export function pageCanvasHeightPx(canvasWidthPx: number, layout: PdfPageLayout): number;
