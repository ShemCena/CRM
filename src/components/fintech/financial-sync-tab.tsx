"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { fetchJson } from "@/components/crm/crm-api";
import {
  FailureRecoveryDialog,
  type SyncFailureInfo,
} from "./failure-recovery-dialog";
import { SyncStatusPill, type FintechSyncState } from "./sync-status-pill";

export interface ExternalAccountSummaryDto {
  externalAccountId: string;
  accountStatus: string;
  kycStatus: string;
  kycTier: string;
  maskedRailLabel?: string | null;
  settledVolumeMinor: string;
  currency: string;
  minorUnitExponent: number;
  milestones: string[];
  syncState: FintechSyncState;
  lastSyncedAt: string | null;
  deepLinkUrl?: string | null;
  activeFailure?: SyncFailureInfo | null;
}

interface SummariesResponse {
  data: {
    configured: boolean;
    items: ExternalAccountSummaryDto[];
  };
}

function formatMinorUnits(
  amountMinor: string,
  currency: string,
  exponent: number,
): string {
  const neg = amountMinor.startsWith("-");
  const digits = neg ? amountMinor.slice(1) : amountMinor;
  if (exponent === 0) {
    return `${neg ? "-" : ""}${digits} ${currency}`;
  }
  const padded = digits.padStart(exponent + 1, "0");
  const idx = padded.length - exponent;
  const whole = padded.slice(0, idx).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = padded.slice(idx);
  return `${neg ? "-" : ""}${whole}.${frac} ${currency}`;
}

export function useFintechConnectionStatus(
  tenantId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["fintech-sync-status", tenantId],
    enabled: Boolean(tenantId) && enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      try {
        const res = await fetchJson<SummariesResponse>(
          `/api/workspaces/${tenantId}/integrations/fintech/summaries`,
        );
        return {
          configured: Boolean(res.data?.configured),
          items: res.data?.items ?? [],
        };
      } catch {
        // Respect D-008 / FD-005: hide all Fintech sync UI on unconfigured workspaces.
        return { configured: false, items: [] as ExternalAccountSummaryDto[] };
      }
    },
  });
}

export interface FinancialSyncTabProps {
  tenantId: string;
  companyId: string;
  canRetry: boolean;
  canManageIntegration: boolean;
}

export function FinancialSyncTab({
  tenantId,
  companyId,
  canRetry,
  canManageIntegration,
}: FinancialSyncTabProps) {
  const queryClient = useQueryClient();
  const [recoveryFailure, setRecoveryFailure] =
    useState<SyncFailureInfo | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: ["fintech-company-summary", tenantId, companyId],
    enabled: Boolean(tenantId && companyId),
    retry: false,
    queryFn: async () => {
      const res = await fetchJson<SummariesResponse>(
        `/api/workspaces/${tenantId}/integrations/fintech/summaries?companyId=${encodeURIComponent(companyId)}`,
      );
      return res.data;
    },
  });

  // Non-optimistic retry: strictly preserves exact original eventId / Idempotency-Key.
  const retryMutation = useMutation({
    mutationFn: async (failure: SyncFailureInfo) => {
      setRetryError(null);
      await fetchJson(
        `/api/workspaces/${tenantId}/integrations/fintech/retry`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": failure.idempotencyKey,
          },
          body: JSON.stringify({
            eventId: failure.eventId,
            idempotencyKey: failure.idempotencyKey,
          }),
        },
      );
    },
    onSuccess: async () => {
      setRecoveryFailure(null);
      await queryClient.invalidateQueries({
        queryKey: ["fintech-company-summary", tenantId, companyId],
      });
    },
    onError: (err) => {
      setRetryError(
        err instanceof Error ? err.message : "Retry failed. Sync remains unacked.",
      );
    },
  });

  if (summaryQuery.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="h-16 animate-pulse rounded-lg bg-muted" />
        <div className="h-24 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }

  const items = summaryQuery.data?.items ?? [];
  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border-subtle p-5 text-center">
        <p className="text-xs font-medium text-text-primary">
          No linked Fintech account yet
        </p>
        <p className="mt-1 text-xs text-text-muted">
          Read-only account telemetry appears here once this company is mapped
          by the Fintech bridge.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5 text-[11px] text-text-muted">
        <ShieldCheck className="h-3.5 w-3.5 text-accent-text" aria-hidden="true" />
        <span>
          Read-only summary from Fintech ledger. Zero bank credentials or PII
          stored in CRM.
        </span>
      </div>

      {items.map((item) => (
        <div
          key={item.externalAccountId}
          className="space-y-3 rounded-lg border border-border-subtle bg-surface p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-mono text-xs font-medium text-text-primary">
                {item.externalAccountId}
              </p>
              <p className="mt-0.5 text-[11px] text-text-secondary">
                Account: <span className="capitalize">{item.accountStatus}</span> ·
                KYC: <span className="capitalize">{item.kycStatus}</span> (
                {item.kycTier})
              </p>
            </div>
            <SyncStatusPill
              state={item.syncState}
              detail={
                item.lastSyncedAt
                  ? new Date(item.lastSyncedAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : undefined
              }
              onClick={
                item.activeFailure
                  ? () => {
                      setRetryError(null);
                      setRecoveryFailure(item.activeFailure ?? null);
                    }
                  : undefined
              }
            />
          </div>

          <div className="grid grid-cols-2 gap-2 border-t border-border-subtle pt-2.5 text-xs">
            <div>
              <span className="block text-[11px] text-text-muted">
                Settled Volume
              </span>
              <span className="font-semibold text-text-primary tabular-nums">
                {formatMinorUnits(
                  item.settledVolumeMinor,
                  item.currency,
                  item.minorUnitExponent,
                )}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-text-muted">Rail</span>
              <span className="font-mono text-text-primary">
                {item.maskedRailLabel ?? "—"}
              </span>
            </div>
          </div>

          {item.milestones.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {item.milestones.map((ms) => (
                <span
                  key={ms}
                  className="rounded-md border border-border-subtle bg-muted px-2 py-0.5 font-mono text-[10px] text-text-secondary"
                >
                  {ms}
                </span>
              ))}
            </div>
          ) : null}

          {item.deepLinkUrl ? (
            <a
              href={item.deepLinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="aa-press inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline"
            >
              Open in Fintech Ledger
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      ))}

      {recoveryFailure ? (
        <FailureRecoveryDialog
          open={Boolean(recoveryFailure)}
          onOpenChange={(open) => {
            if (!open) setRecoveryFailure(null);
          }}
          failure={recoveryFailure}
          canRetry={canRetry}
          canManageIntegration={canManageIntegration}
          retrying={retryMutation.isPending}
          retryError={retryError}
          onRetry={(failure) => retryMutation.mutate(failure)}
        />
      ) : null}
    </div>
  );
}
