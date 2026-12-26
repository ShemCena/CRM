"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Link2,
  RefreshCw,
  Unplug,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type FintechSyncState =
  | "Connected"
  | "Syncing"
  | "Synced"
  | "Delayed"
  | "Failed"
  | "Disconnected";

const STATE_LOOKUP: Record<string, FintechSyncState> = {
  connected: "Connected",
  syncing: "Syncing",
  synced: "Synced",
  delayed: "Delayed",
  failed: "Failed",
  disconnected: "Disconnected",
};

export function normalizeSyncState(
  raw: string | null | undefined,
): FintechSyncState {
  if (!raw) return "Disconnected";
  return STATE_LOOKUP[raw.trim().toLowerCase()] ?? "Disconnected";
}

const STATE_CONFIG: Record<
  FintechSyncState,
  {
    className: string;
    icon: typeof Link2;
    pulse?: boolean;
  }
> = {
  Connected: {
    className: "border-accent-primary/25 bg-accent-subtle text-accent-text",
    icon: Link2,
  },
  Syncing: {
    className: "border-accent-primary/30 bg-accent-subtle text-accent-text",
    icon: RefreshCw,
    pulse: true,
  },
  Synced: {
    className: "border-success-text/20 bg-success-bg text-success-text",
    icon: CheckCircle2,
  },
  Delayed: {
    className: "border-warning-text/25 bg-warning-bg text-warning-text",
    icon: Clock,
  },
  Failed: {
    className: "border-danger-text/25 bg-danger-bg text-danger-text",
    icon: AlertTriangle,
  },
  Disconnected: {
    className: "border-border-strong bg-muted text-text-muted",
    icon: Unplug,
  },
};

export interface SyncStatusPillProps {
  state: FintechSyncState | string;
  detail?: string;
  onClick?: () => void;
  className?: string;
}

export function SyncStatusPill({
  state,
  detail,
  onClick,
  className,
}: SyncStatusPillProps) {
  const normalized = normalizeSyncState(state);
  const cfg = STATE_CONFIG[normalized];
  const Icon = cfg.icon;
  const interactive =
    Boolean(onClick) && (normalized === "Failed" || normalized === "Delayed");

  const content = (
    <>
      <Icon
        className={cn(
          "h-3 w-3 shrink-0",
          cfg.pulse && "motion-safe:animate-pulse",
        )}
        aria-hidden="true"
      />
      <span>{normalized}</span>
      {detail ? (
        <span className="text-[10px] opacity-80 tabular-nums">· {detail}</span>
      ) : null}
    </>
  );

  const baseClass = cn(
    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap transition-opacity",
    cfg.className,
    interactive &&
      "aa-press cursor-pointer hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
    className,
  );

  if (interactive && onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={baseClass}
        data-testid={`sync-status-pill-${normalized.toLowerCase()}`}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      className={baseClass}
      data-testid={`sync-status-pill-${normalized.toLowerCase()}`}
    >
      {content}
    </span>
  );
}
