"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft } from "lucide-react";
import { parseAsInteger, useQueryState } from "nuqs";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

export function clampPageSize(
  value: number | null | undefined,
  fallback: PageSize = 25,
): PageSize {
  if (value !== null && value !== undefined && Number.isFinite(value)) {
    for (const option of PAGE_SIZE_OPTIONS) {
      if (option === value) {
        return option;
      }
    }
  }
  return fallback;
}

export function computePageRange(
  page: number,
  pageSize: number,
  itemCount: number,
): { start: number; end: number } {
  const safeCount = Math.floor(itemCount);
  if (safeCount <= 0) {
    return { start: 0, end: 0 };
  }
  const safePage = Math.max(1, Math.floor(page));
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const start = (safePage - 1) * safePageSize + 1;
  const end = start + safeCount - 1;
  return { start, end };
}

export function computeTotalPages(
  totalCount: number | null | undefined,
  pageSize: number,
): number | null {
  if (
    totalCount === null ||
    totalCount === undefined ||
    !Number.isFinite(totalCount) ||
    totalCount < 0 ||
    !Number.isFinite(pageSize) ||
    pageSize <= 0
  ) {
    return null;
  }
  if (totalCount === 0) {
    return 0;
  }
  return Math.ceil(totalCount / pageSize);
}

export interface CursorStackState {
  key: string;
  stack: (string | null)[];
  index: number;
}

export function createCursorStack(key: string): CursorStackState {
  return { key, stack: [null], index: 0 };
}

export function resolveCursorStack(
  state: CursorStackState,
  resetKey: string,
): CursorStackState {
  return state.key === resetKey ? state : createCursorStack(resetKey);
}

export function advanceCursorStack(
  state: CursorStackState,
  resetKey: string,
  nextCursor: string | null | undefined,
): CursorStackState {
  const current = resolveCursorStack(state, resetKey);
  if (!nextCursor) {
    return current;
  }
  const nextStack = current.stack.slice(0, current.index + 1);
  nextStack.push(nextCursor);
  return {
    key: resetKey,
    stack: nextStack,
    index: current.index + 1,
  };
}

export function retreatCursorStack(
  state: CursorStackState,
  resetKey: string,
): CursorStackState {
  const current = resolveCursorStack(state, resetKey);
  if (current.index <= 0) {
    return current;
  }
  return {
    key: resetKey,
    stack: current.stack,
    index: current.index - 1,
  };
}

export interface UseCursorPaginationOptions {
  defaultLimit?: PageSize;
  limitParam?: string;
  resetKey: string;
}

export interface UseCursorPaginationResult {
  limit: PageSize;
  setLimit: (nextLimit: PageSize) => void;
  page: number;
  cursor: string | null;
  canPrevious: boolean;
  rangeStart: number;
  rangeEnd: number;
  goNext: (nextCursor: string | null | undefined) => void;
  goPrevious: () => void;
  goFirst: () => void;
  reset: () => void;
}

export function useCursorPagination({
  defaultLimit = 25,
  limitParam = "limit",
  resetKey,
}: UseCursorPaginationOptions): UseCursorPaginationResult {
  const [rawLimit, setRawLimit] = useQueryState(
    limitParam,
    parseAsInteger.withDefault(defaultLimit).withOptions({
      history: "replace",
      shallow: true,
    }),
  );

  const limit = clampPageSize(rawLimit, defaultLimit);
  const [state, setState] = useState<CursorStackState>(() =>
    createCursorStack(resetKey),
  );

  const active = resolveCursorStack(state, resetKey);
  const page = active.index + 1;
  const cursor = active.stack[active.index] ?? null;
  const canPrevious = active.index > 0;
  const rangeStart = (page - 1) * limit + 1;
  const rangeEnd = page * limit;

  const setLimit = useCallback(
    (nextLimit: PageSize) => {
      const clamped = clampPageSize(nextLimit, defaultLimit);
      setState(createCursorStack(resetKey));
      void setRawLimit(clamped);
    },
    [defaultLimit, resetKey, setRawLimit],
  );

  const goNext = useCallback(
    (nextCursor: string | null | undefined) => {
      setState((prev) => advanceCursorStack(prev, resetKey, nextCursor));
    },
    [resetKey],
  );

  const goPrevious = useCallback(() => {
    setState((prev) => retreatCursorStack(prev, resetKey));
  }, [resetKey]);

  const reset = useCallback(() => {
    setState(createCursorStack(resetKey));
  }, [resetKey]);

  return {
    limit,
    setLimit,
    page,
    cursor,
    canPrevious,
    rangeStart,
    rangeEnd,
    goNext,
    goPrevious,
    goFirst: reset,
    reset,
  };
}

export interface PaginationBarProps {
  page: number;
  itemCount: number;
  pageSize: PageSize;
  pageSizeOptions?: readonly PageSize[];
  onPageSizeChange: (nextSize: PageSize) => void;
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onFirst?: () => void;
  loading?: boolean;
  totalCount?: number | null;
  filteredNote?: string;
  testId?: string;
  className?: string;
}

export function PaginationBar({
  page,
  itemCount,
  pageSize,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  onPageSizeChange,
  canPrevious,
  canNext,
  onPrevious,
  onNext,
  onFirst,
  loading = false,
  totalCount,
  filteredNote,
  testId = "pagination-bar",
  className,
}: PaginationBarProps) {
  const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
  const safeTotalCount =
    typeof totalCount === "number" &&
    Number.isFinite(totalCount) &&
    totalCount >= 0
      ? Math.trunc(totalCount)
      : null;
  const { start, end } = computePageRange(safePage, pageSize, itemCount);
  const totalPages = computeTotalPages(safeTotalCount, pageSize);
  const displayPage =
    totalPages !== null && totalPages > 0
      ? Math.min(safePage, totalPages)
      : safePage;
  const pageLabel =
    totalPages !== null && totalPages > 0
      ? `Page ${displayPage} of ${totalPages}`
      : `Page ${displayPage}`;

  const rangeText =
    itemCount <= 0
      ? "No items"
      : safeTotalCount !== null
        ? `Showing ${start}–${end} of ${safeTotalCount}`
        : `Showing ${start}–${end}`;

  return (
    <nav
      aria-label="Pagination"
      aria-busy={loading || undefined}
      data-testid={testId}
      className={cn(
        "flex min-w-0 max-w-full flex-col gap-2.5 border-t border-border-subtle pt-3 transition-opacity sm:flex-row sm:items-center sm:justify-between",
        loading && "opacity-75",
        className,
      )}
    >
      <span
        aria-live="polite"
        className={cn(
          "min-w-0 text-xs text-text-secondary tabular-nums",
          loading && "animate-pulse",
        )}
      >
        {rangeText}
        {filteredNote ? ` · ${filteredNote}` : null}
      </span>

      <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
        <select
          aria-label="Rows per page"
          value={pageSize}
          disabled={loading}
          onChange={(event) => {
            onPageSizeChange(
              clampPageSize(Number(event.target.value), pageSize),
            );
          }}
          className={cn(
            "aa-press h-10 shrink-0 rounded-lg border border-border-subtle bg-surface px-2.5 text-sm text-text-primary transition-colors sm:h-8 sm:text-xs",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          {pageSizeOptions.map((option) => (
            <option key={option} value={option}>
              {option} / page
            </option>
          ))}
        </select>

        {onFirst ? (
          <Button
            variant="secondary"
            size="sm"
            aria-label="First page"
            onClick={onFirst}
            disabled={loading || !canPrevious}
            className="h-10 px-2.5 sm:h-8 sm:px-2.5"
          >
            <ChevronsLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>First</span>
          </Button>
        ) : null}

        <Button
          variant="secondary"
          size="sm"
          onClick={onPrevious}
          disabled={loading || !canPrevious}
          className="h-10 px-2.5 sm:h-8 sm:px-3"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Previous</span>
        </Button>

        <span className="px-1 text-xs font-medium whitespace-nowrap text-text-secondary tabular-nums">
          {pageLabel}
        </span>

        <Button
          variant="secondary"
          size="sm"
          onClick={onNext}
          disabled={loading || !canNext}
          className="h-10 px-2.5 sm:h-8 sm:px-3"
        >
          <span>Next</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
