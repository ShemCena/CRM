"use client";

import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface ResponsiveDataViewProps<TData> {
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  getRowId: (row: TData) => string;
  renderCard: (row: TData) => ReactNode;
  ariaLabel: string;
  selectedId?: string | null;
  onRowSelect?: (row: TData) => void;
  virtualized?: boolean;
  estimatedRowHeight?: number;
  maxHeightClassName?: string;
  loading?: boolean;
  fetching?: boolean;
  skeletonCount?: number;
  emptyState?: ReactNode;
  tableTestId?: string;
  cardStackTestId?: string;
}

function handleInteractiveKeyDown<TData>(
  event: KeyboardEvent<HTMLElement>,
  row: TData,
  onRowSelect?: (row: TData) => void,
) {
  if (!onRowSelect) {
    return;
  }
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    onRowSelect(row);
  }
}

export function ResponsiveDataView<TData>({
  data,
  columns,
  getRowId,
  renderCard,
  ariaLabel,
  selectedId,
  onRowSelect,
  virtualized = false,
  estimatedRowHeight = 52,
  maxHeightClassName = "max-h-[600px]",
  loading = false,
  fetching = false,
  skeletonCount = 5,
  emptyState,
  tableTestId = "data-table",
  cardStackTestId = "data-card-stack",
}: ResponsiveDataViewProps<TData>) {
  // TanStack Table v8 returns non-memoizable helper functions; safe to skip React Compiler memoization here.
  "use no memo";
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
  });

  const rows = table.getRowModel().rows;
  const virtualizer = useVirtualizer({
    count: virtualized ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 8,
  });

  if (loading) {
    return (
      <div
        aria-label={`Loading ${ariaLabel}`}
        className="space-y-2.5"
      >
        <div className="hidden overflow-hidden rounded-xl border border-border-subtle bg-surface md:block">
          <div className="h-9 border-b border-border-subtle bg-muted" />
          <div className="divide-y divide-border-subtle">
            {Array.from({ length: skeletonCount }).map((_, idx) => (
              <div key={idx} className="flex items-center gap-4 px-4 py-3.5">
                <div className="h-3.5 w-1/4 animate-pulse rounded bg-muted" />
                <div className="h-3.5 w-1/6 animate-pulse rounded bg-muted" />
                <div className="h-3.5 w-1/5 animate-pulse rounded bg-muted" />
                <div className="ml-auto h-3.5 w-16 animate-pulse rounded bg-muted" />
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-2.5 md:hidden">
          {Array.from({ length: Math.min(skeletonCount, 4) }).map((_, idx) => (
            <div
              key={idx}
              className="space-y-2 rounded-xl border border-border-subtle bg-surface p-4"
            >
              <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
              <div className="flex gap-2 pt-1">
                <div className="h-5 w-16 animate-pulse rounded bg-muted" />
                <div className="h-5 w-20 animate-pulse rounded bg-muted" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="rounded-xl border border-border-subtle bg-surface px-6 py-10 text-center">
        {emptyState ?? (
          <p className="text-sm text-text-secondary">No records found.</p>
        )}
      </div>
    );
  }

  const headerGroups = table.getHeaderGroups();
  const virtualItems = virtualized ? virtualizer.getVirtualItems() : [];
  const totalVirtualHeight = virtualized ? virtualizer.getTotalSize() : 0;
  const paddingTop =
    virtualized && virtualItems.length > 0 ? (virtualItems[0]?.start ?? 0) : 0;
  const lastVirtualItem =
    virtualized && virtualItems.length > 0
      ? virtualItems[virtualItems.length - 1]
      : undefined;
  const paddingBottom =
    virtualized && lastVirtualItem
      ? Math.max(0, totalVirtualHeight - lastVirtualItem.end)
      : 0;
  const colSpan = table.getVisibleLeafColumns().length;

  return (
    <div
      aria-busy={fetching || undefined}
      className={cn(
        "min-w-0 transition-opacity",
        fetching && "pointer-events-none opacity-65",
      )}
    >
      {/* Desktop: TanStack Table v8 */}
      <div
        ref={scrollRef}
        data-testid={tableTestId}
        className={cn(
          "hidden w-full overflow-x-auto rounded-xl border border-border-subtle bg-surface md:block",
          virtualized && cn(maxHeightClassName, "overflow-y-auto"),
        )}
      >
        <table
          aria-label={ariaLabel}
          className="w-full border-collapse text-left text-sm"
        >
          <thead
            className={cn(
              "border-b border-border-subtle bg-muted",
              virtualized && "sticky top-0 z-10",
            )}
          >
            {headerGroups.map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <th
                    key={header.id}
                    scope="col"
                    className="px-4 py-2.5 text-[11px] font-medium tracking-wide text-text-muted uppercase whitespace-nowrap"
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(
                          header.column.columnDef.header,
                          header.getContext(),
                        )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {virtualized ? (
              <>
                {paddingTop > 0 ? (
                  <tr aria-hidden="true">
                    <td colSpan={colSpan} style={{ height: `${paddingTop}px` }} />
                  </tr>
                ) : null}
                {virtualItems.map((virtualRow) => {
                  const row = rows[virtualRow.index];
                  if (!row) {
                    return null;
                  }
                  const isSelected = selectedId === row.id;
                  return (
                    <tr
                      key={row.id}
                      data-index={virtualRow.index}
                      ref={virtualizer.measureElement}
                      tabIndex={onRowSelect ? 0 : undefined}
                      data-state={isSelected ? "selected" : undefined}
                      onClick={
                        onRowSelect ? () => onRowSelect(row.original) : undefined
                      }
                      onKeyDown={
                        onRowSelect
                          ? (e) =>
                              handleInteractiveKeyDown(
                                e,
                                row.original,
                                onRowSelect,
                              )
                          : undefined
                      }
                      className={cn(
                        "transition-colors",
                        onRowSelect &&
                          "cursor-pointer hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring",
                        isSelected && "bg-accent-subtle",
                      )}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className="px-4 py-3 align-middle text-xs text-text-primary"
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {paddingBottom > 0 ? (
                  <tr aria-hidden="true">
                    <td
                      colSpan={colSpan}
                      style={{ height: `${paddingBottom}px` }}
                    />
                  </tr>
                ) : null}
              </>
            ) : (
              rows.map((row) => {
                const isSelected = selectedId === row.id;
                return (
                  <tr
                    key={row.id}
                    tabIndex={onRowSelect ? 0 : undefined}
                    data-state={isSelected ? "selected" : undefined}
                    onClick={
                      onRowSelect ? () => onRowSelect(row.original) : undefined
                    }
                    onKeyDown={
                      onRowSelect
                        ? (e) =>
                            handleInteractiveKeyDown(
                              e,
                              row.original,
                              onRowSelect,
                            )
                        : undefined
                    }
                    className={cn(
                      "transition-colors",
                      onRowSelect &&
                        "cursor-pointer hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring",
                      isSelected && "bg-accent-subtle",
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className="px-4 py-3 align-middle text-xs text-text-primary"
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile (<768px): Card-stack default, zero horizontal overflow */}
      <div
        data-testid={cardStackTestId}
        role="region"
        aria-label={ariaLabel}
        className="space-y-2.5 md:hidden"
      >
        {data.map((item) => {
          const id = getRowId(item);
          const isSelected = selectedId === id;
          return (
            <div
              key={id}
              role={onRowSelect ? "button" : undefined}
              tabIndex={onRowSelect ? 0 : undefined}
              aria-pressed={onRowSelect ? isSelected : undefined}
              onClick={onRowSelect ? () => onRowSelect(item) : undefined}
              onKeyDown={
                onRowSelect
                  ? (e) => handleInteractiveKeyDown(e, item, onRowSelect)
                  : undefined
              }
              className={cn(
                "aa-card-interactive min-w-0 overflow-hidden rounded-xl border border-border-subtle bg-surface p-4 break-words transition-colors",
                onRowSelect &&
                  "cursor-pointer hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                isSelected && "border-accent-primary bg-accent-subtle",
              )}
            >
              {renderCard(item)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
