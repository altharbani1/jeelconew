import React, { useEffect, useState } from 'react';
import { voucherBtnClass } from './VoucherPrint.tsx';
import { LIST_PAGE_SIZE, pageSlice } from '../lib/paging.mjs';

export { LIST_PAGE_SIZE, pageSlice };

/**
 * Client-side paging for large lists (25/page, like quotes). Search and
 * filters keep running over the full in-memory data; only the rendered
 * rows are paged, so mobile DOM stays small however large the archive gets.
 * Print views must render the full filtered list, never a page slice.
 */
export function useListPage(resetDeps: unknown[] = []) {
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, resetDeps); // eslint-disable-line react-hooks/exhaustive-deps
  return { page, setPage };
}

export const ListPager: React.FC<{
  total: number;
  page: number;
  onPage: (page: number) => void;
  pageSize?: number;
}> = React.memo(({ total, page, onPage, pageSize = LIST_PAGE_SIZE }) => {
  if (total <= pageSize) return null;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);
  return (
    <nav aria-label="تصفح القائمة" className="no-print flex items-center justify-between gap-2 border-t border-slate-200 p-3 text-[13px] font-bold">
      <button type="button" disabled={current === 1} onClick={() => onPage(current - 1)} className={voucherBtnClass}>السابق</button>
      <span className="tabular-nums" aria-live="polite">صفحة {current} من {pageCount} · {total} سجل</span>
      <button type="button" disabled={current === pageCount} onClick={() => onPage(current + 1)} className={voucherBtnClass}>التالي</button>
    </nav>
  );
});
