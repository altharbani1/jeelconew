/** Pure pagination geometry for print/PDF (ISO 216 A4).
 *  Rows are never split; a page holds whole rows only, the table
 *  header repeats on every page and is charged to each page. */
export const A4 = { widthMm: 210, heightMm: 297 };
export const PRINT_GEOMETRY = {
  finance: { contentWidthMm: 183, contentHeightMm: 260 },
  quote: { contentWidthMm: 186, contentHeightMm: 262 },
  landscape: { contentWidthMm: 270, contentHeightMm: 183 },
};
export function paginateRows(rowHeightsMm, { contentHeightMm = 260, headerMm = 0, firstPageReservedMm = 0, lastPageReservedMm = 0 } = {}) {
  const pages = []; let page = []; let used = headerMm + firstPageReservedMm;
  rowHeightsMm.forEach((h, i) => {
    const reserve = i === rowHeightsMm.length - 1 ? lastPageReservedMm : 0;
    if (page.length && used + h + reserve > contentHeightMm) {
      pages.push(page); page = []; used = headerMm;
    }
    page.push(i); used += h;
  });
  if (page.length || !pages.length) pages.push(page);
  return pages;
}
export function overflowMm(contentMm, limitMm) { return Math.max(0, contentMm - limitMm); }
