// Pure list paging (C-07): search/filter run over the full in-memory data,
// only rendered rows are paged. pageSlice clamps an out-of-range page
// after filtering instead of showing a blank list.
export const LIST_PAGE_SIZE = 25;
export function pageSlice(items, page, pageSize = LIST_PAGE_SIZE) {
  const list = Array.isArray(items) ? items : [];
  const pageCount = Math.max(1, Math.ceil(list.length / pageSize));
  const current = Math.min(Math.max(1, page || 1), pageCount);
  return list.slice((current - 1) * pageSize, current * pageSize);
}
