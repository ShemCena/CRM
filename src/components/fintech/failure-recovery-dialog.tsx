"use client";

import { AlertTriangle, Check, Copy, Loader2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FintechSyncState } from "./sync-status-pill";

export interface SyncFailureInfo {
  eventId: string;
  idempotencyKey: string;
  eventType: string;
  aggregateVersion: number;
  correlationId: string;
  errorCode: string;
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  state: Extract<FintechSyncState, "Failed" | "Delayed">;
}

export interface FailureRecoveryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  failure: SyncFailureInfo;
  canRetry: boolean;
  canManageIntegration: boolean;
  retrying: boolean;
  retryError: string | null;
  onRetry: (event: SyncFailureInfo) => void;
}

export function FailureRecoveryDialog({
  open,
  onOpenChange,
  failure,
  canRetry,
  canManageIntegration,
  retrying,
  retryError,
  onRetry,
}: FailureRecoveryDialogProps) {
  const [copiedKey, setCopiedKey] = useState(false);

  const handleCopyCorrelation = async () => {
    try {
      await navigator.clipboard.writeText(failure.correlationId);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 1600);
    } catch {
      // Clipboard blocked in restricted browser contexts.
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="failure-recovery-dialog">
        <div className="space-y-1 pr-6">
          <div className="flex items-center gap-2 text-danger-text">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <DialogTitle className="text-sm font-semibold text-text-primary">
              Financial Sync {failure.state}
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs text-text-secondary">
            Retrying preserves the exact original{" "}
            <span className="font-mono text-text-primary">Idempotency-Key</span>{" "}
            and{" "}
            <span className="font-mono text-text-primary">X-Webhook-Id</span> so
            duplicate ledger effects cannot occur.
          </DialogDescription>
        </div>

        <div className="mt-4 space-y-3 rounded-lg border border-border-subtle bg-muted p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-text-secondary">Event</span>
            <span className="font-mono text-text-primary">
              {failure.eventType} · v{failure.aggregateVersion}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-text-secondary">Error Code</span>
            <span className="rounded bg-danger-bg px-1.5 py-0.5 font-mono text-[11px] font-medium text-danger-text">
              {failure.errorCode}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-text-secondary">Attempts</span>
            <span className="font-mono text-text-primary tabular-nums">
              {failure.attempts} / {failure.maxAttempts}
            </span>
          </div>
          <div className="space-y-1 border-t border-border-subtle pt-2">
            <span className="block text-[11px] text-text-secondary">
              Idempotency-Key (preserved on retry)
            </span>
            <code className="block truncate rounded border border-border-subtle bg-canvas px-2 py-1 font-mono text-[11px] text-text-primary">
              {failure.idempotencyKey}
            </code>
          </div>
          <div className="space-y-1">
            <span className="block text-[11px] text-text-secondary">
              Correlation ID
            </span>
            <div className="flex items-center gap-1.5">
              <code className="min-w-0 flex-1 truncate rounded border border-border-subtle bg-canvas px-2 py-1 font-mono text-[11px] text-text-primary">
                {failure.correlationId}
              </code>
              <button
                type="button"
                onClick={handleCopyCorrelation}
                aria-label="Copy correlation ID"
                className="aa-press inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
              >
                {copiedKey ? (
                  <Check className="h-3.5 w-3.5 text-success-text" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
          {failure.lastAttemptAt ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-text-secondary">Last Attempt</span>
              <span className="text-text-muted tabular-nums">
                {new Date(failure.lastAttemptAt).toLocaleString()}
              </span>
            </div>
          ) : null}
          {failure.nextRetryAt ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-text-secondary">Next Retry ETA</span>
              <span className="text-text-muted tabular-nums">
                {new Date(failure.nextRetryAt).toLocaleString()}
              </span>
            </div>
          ) : null}
        </div>

        {retryError ? (
          <p role="alert" className="text-xs text-danger-text">
            {retryError}
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          {canManageIntegration ? (
            <Link
              href="/settings/integrations"
              className="text-xs font-medium text-accent-text hover:underline"
            >
              Rotate key / settings
            </Link>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
            {canRetry ? (
              <Button
                type="button"
                size="sm"
                disabled={retrying}
                onClick={() => onRetry(failure)}
              >
                {retrying ? (
                  <>
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    Retrying…
                  </>
                ) : (
                  <>
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                    Retry failed event
                  </>
                )}
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
