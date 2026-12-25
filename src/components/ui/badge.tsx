import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeVariant =
  | "neutral"
  | "accent"
  | "success"
  | "warning"
  | "danger";

const badgeVariants: Record<BadgeVariant, string> = {
  neutral: "border-border-subtle bg-muted text-text-secondary",
  accent: "border-transparent bg-accent-subtle text-accent-text",
  success: "border-transparent bg-success-bg text-success-text",
  warning: "border-transparent bg-warning-bg text-warning-text",
  danger: "border-transparent bg-danger-bg text-danger-text",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({
  className,
  variant = "neutral",
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4 tracking-wide tabular-nums whitespace-nowrap",
        badgeVariants[variant],
        className,
      )}
      {...props}
    />
  );
}
