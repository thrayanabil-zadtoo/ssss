import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

export const DEFAULT_PAGE_SIZE_OPTIONS = [15, 25, 50, 100] as const;

export function buildPageNumbers(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [];
  if (currentPage <= 4) {
    for (let i = 1; i <= 5; i++) pages.push(i);
    pages.push('ellipsis');
    pages.push(totalPages);
  } else if (currentPage >= totalPages - 3) {
    pages.push(1);
    pages.push('ellipsis');
    for (let i = totalPages - 4; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    pages.push('ellipsis');
    for (let i = currentPage - 1; i <= currentPage + 1; i++) pages.push(i);
    pages.push('ellipsis');
    pages.push(totalPages);
  }
  return pages;
}

export interface PaginationBarProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
  itemLabel?: string;
  compact?: boolean;
  className?: string;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  itemLabel = 'عملية',
  compact = false,
  className = '',
}) => {
  const effectivePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalItems / effectivePageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  if (totalItems === 0) return null;
  if (totalPages <= 1 && !onPageSizeChange) return null;

  const startIdx = (safePage - 1) * effectivePageSize + 1;
  const endIdx = Math.min(totalItems, safePage * effectivePageSize);
  const pageTokens = buildPageNumbers(safePage, totalPages);

  const goTo = (next: number) => {
    const clamped = Math.min(Math.max(1, next), totalPages);
    if (clamped !== safePage) onPageChange(clamped);
  };

  return (
    <div
      dir="rtl"
      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 ${
        compact ? 'px-3 py-2.5 text-[11px]' : 'px-4 py-3 text-xs'
      } text-slate-600 dark:text-slate-300 ${className}`}
    >
      {/* Info + Page size selector */}
      <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2.5">
        <span className="font-mono-num">
          عرض <strong className="text-slate-900 dark:text-white">{startIdx}</strong>–
          <strong className="text-slate-900 dark:text-white">{endIdx}</strong> من{' '}
          <strong className="text-slate-900 dark:text-white">{totalItems}</strong> {itemLabel}
          {totalPages > 1 && (
            <span className="text-slate-400 dark:text-slate-500 mr-1.5">
              (صفحة {safePage} من {totalPages})
            </span>
          )}
        </span>

        {onPageSizeChange && totalItems > Math.min(...pageSizeOptions) && (
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span>لكل صفحة:</span>
            <select
              value={effectivePageSize}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (Number.isFinite(next) && next > 0) {
                  onPageSizeChange(next);
                }
              }}
              className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-mono-num text-[11px] font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/40 cursor-pointer"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Sequential page controls */}
      {totalPages > 1 && (
        <nav aria-label="التنقل بين الصفحات" className="flex items-center justify-center sm:justify-end gap-1 flex-wrap">
          {totalPages > 5 && (
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => goTo(1)}
              title="الصفحة الأولى"
              aria-label="الصفحة الأولى"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer"
            >
              <ChevronsRight className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => goTo(safePage - 1)}
            aria-label="الصفحة السابقة"
            className="h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center gap-1 font-semibold transition cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
            <span className="hidden xs:inline sm:inline">السابق</span>
          </button>

          <div className="flex items-center gap-1">
            {pageTokens.map((token, idx) =>
              token === 'ellipsis' ? (
                <span
                  key={`el-${idx}`}
                  className="px-1 text-slate-400 dark:text-slate-500 select-none font-bold"
                  aria-hidden="true"
                >
                  …
                </span>
              ) : (
                <button
                  key={token}
                  type="button"
                  onClick={() => goTo(token)}
                  aria-current={token === safePage ? 'page' : undefined}
                  className={`min-w-7 h-7 sm:min-w-8 sm:h-8 px-2 rounded-lg border font-mono-num font-bold transition cursor-pointer ${
                    token === safePage
                      ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:border-indigo-300 dark:hover:border-indigo-700 hover:text-indigo-700 dark:hover:text-indigo-300'
                  }`}
                >
                  {token}
                </button>
              )
            )}
          </div>

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => goTo(safePage + 1)}
            aria-label="الصفحة التالية"
            className="h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center gap-1 font-semibold transition cursor-pointer"
          >
            <span className="hidden xs:inline sm:inline">التالي</span>
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          {totalPages > 5 && (
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => goTo(totalPages)}
              title="الصفحة الأخيرة"
              aria-label="الصفحة الأخيرة"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer"
            >
              <ChevronsLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </nav>
      )}
    </div>
  );
};

export function usePagination<T>(items: readonly T[], initialPageSize = 25) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);

  const totalPages = Math.max(1, Math.ceil(items.length / Math.max(1, pageSize)));
  const safePage = Math.min(Math.max(1, page), totalPages);

  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, safePage, pageSize]);

  const setPageSize = (nextSize: number) => {
    setPageSizeState(Math.max(1, nextSize));
    setPage(1);
  };

  return {
    page: safePage,
    setPage,
    pageSize,
    setPageSize,
    totalPages,
    pagedItems,
    totalItems: items.length,
    resetPage: () => setPage(1),
  };
}
