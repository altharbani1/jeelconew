import React from 'react';
import { voucherBtnClass } from './VoucherPrint.tsx';

export const LIST_PAGE_SIZE = 25;

/**
 * Client-side paging for large lists (25/page, like quotes). Search and
 * filters keep running over the full in-memory data; only the rendered
 * rows are paged, so mobile DOM stays small however large the archive gets.
 * Page state lives in the owning module (top-level useState); pageSlice
 * clamps an out-of-range page after filtering instead of showing a blank.
 */
export function pageSlice<T>(items: T[], page: number, pageSize = LIST_PAGE_SIZE): T[] {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);
  return items.slice((current - 1) * pageSize, current * pageSize);
}

export const ListPager: React.FC<{
  total: number;
  page: number;
  onPage: (page: number) => void;
  pageSize?: number;
}> = ({ total, page, onPage, pageSize = LIST_PAGE_SIZE }) => {
  if (total <= pageSize) return null;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pageCount);
  return (
    <nav aria-label="تصفح القائمة" className="no-print flex items-center justify-between gap-2 border-t border-slate-200 p-3 text-[13px] font-bold">
      <button type="button" disabled={current === 1} onClick={() => onPage(current - 1)} className={voucherBtnClass}>السابق</button>
      <span className="tabular-nums">صفحة {current} من {pageCount} · {total} سجل</span>
      <button type="button" disabled={current === pageCount} onClick={() => onPage(current + 1)} className={voucherBtnClass}>التالي</button>
    </nav>
  );
};
