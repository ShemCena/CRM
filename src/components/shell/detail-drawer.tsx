"use client";

import { parseAsString, useQueryState } from "nuqs";
import { useCallback, type ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export function useDrawerParam(paramName: string) {
  const [value, setValue] = useQueryState(
    paramName,
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );

  const openItem = useCallback(
    (id: string) => {
      void setValue(id);
    },
    [setValue],
  );

  const close = useCallback(() => {
    void setValue(null);
  }, [setValue]);

  return {
    id: value,
    open: Boolean(value),
    openItem,
    close,
    setValue,
  };
}

export interface DetailDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  headerBadge?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}

export function DetailDrawer({
  open,
  onOpenChange,
  title,
  description,
  headerBadge,
  footer,
  children,
  className,
  testId = "detail-drawer",
}: DetailDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        data-testid={testId}
        className={cn("w-full sm:max-w-md md:max-w-lg", className)}
      >
        <div className="shrink-0 border-b border-border-subtle px-5 py-4 pr-12">
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="truncate text-base font-semibold tracking-tight text-text-primary">
              {title}
            </SheetTitle>
            {headerBadge}
          </div>
          {description ? (
            <SheetDescription className="mt-1 text-xs text-text-secondary">
              {description}
            </SheetDescription>
          ) : (
            <SheetDescription className="sr-only">
              Details for {title}
            </SheetDescription>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children}
        </div>

        {footer ? (
          <div className="shrink-0 border-t border-border-subtle bg-muted px-5 py-3">
            {footer}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
