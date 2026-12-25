"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, Clock } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatDashboardMoney } from "@/components/dashboard/kpi-strip";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { TriageItemDto } from "@/modules/dashboard/dto";

type TriageFilter = "all" | "task" | "deal" | "lead";

const PRIORITY_VARIANT: Record<TriageItemDto["priority"], BadgeVariant> = {
  high: "danger",
  medium: "warning",
  low: "neutral",
};

const PRIORITY_LABEL: Record<TriageItemDto["priority"], string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

function getItemHref(item: TriageItemDto): string {
  if (item.kind === "task") {
    return `/activities?filter=overdue&id=${encodeURIComponent(item.id)}`;
  }
  if (item.kind === "deal") {
    return `/deals?id=${encodeURIComponent(item.id)}`;
  }
  return `/leads?id=${encodeURIComponent(item.id)}`;
}

async function patchJson(url: string, payload: Record<string, unknown>) {
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
  }
}

export interface TriagePanelProps {
  tenantId: string;
  items: TriageItemDto[];
  canWrite: boolean;
}

export function TriagePanel({ tenantId, items, canWrite }: TriagePanelProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [filter, setFilter] = useState<TriageFilter>("all");
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);

  const counts = useMemo(() => {
    let tasks = 0;
    let deals = 0;
    let leads = 0;
    for (const item of items) {
      if (item.kind === "task") tasks += 1;
      else if (item.kind === "deal") deals += 1;
      else leads += 1;
    }
    return { all: items.length, task: tasks, deal: deals, lead: leads };
  }, [items]);

  const visibleItems = useMemo(
    () =>
      filter === "all" ? items : items.filter((item) => item.kind === filter),
    [items, filter],
  );

  const invalidateTriage = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["workspace-dashboard", tenantId],
      }),
      queryClient.invalidateQueries({
        queryKey: ["workspace-dashboard-counts", tenantId],
      }),
      queryClient.invalidateQueries({
        queryKey: ["tasks", tenantId],
      }),
      queryClient.invalidateQueries({
        queryKey: ["deals", tenantId],
      }),
    ]);
  };

  const completeTaskMutation = useMutation({
    mutationFn: async (item: TriageItemDto) => {
      await patchJson(`/api/workspaces/${tenantId}/tasks/${item.id}`, {
        status: "completed",
      });
      return item;
    },
    onMutate: (item) => {
      setMutationError(null);
      setPendingKey(`complete:${item.id}`);
    },
    onSuccess: async (item) => {
      await invalidateTriage();
      toast({
        title: "Task completed",
        description: item.title,
        variant: "success",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              await patchJson(`/api/workspaces/${tenantId}/tasks/${item.id}`, {
                status: "open",
              });
              await invalidateTriage();
            } catch (err) {
              toast({
                title: "Could not undo task completion",
                description:
                  err instanceof Error ? err.message : "Unexpected error.",
                variant: "error",
              });
            }
          },
        },
      });
    },
    onError: (err) => {
      setMutationError(
        err instanceof Error ? err.message : "Could not complete task.",
      );
    },
    onSettled: () => {
      setPendingKey(null);
    },
  });

  const snoozeMutation = useMutation({
    mutationFn: async ({
      item,
      snoozedUntil,
    }: {
      item: TriageItemDto;
      snoozedUntil: string;
    }) => {
      const resource = item.kind === "task" ? "tasks" : "deals";
      await patchJson(`/api/workspaces/${tenantId}/${resource}/${item.id}`, {
        snoozedUntil,
      });
      return { item, previousSnoozedUntil: item.snoozedUntil ?? null };
    },
    onMutate: ({ item }) => {
      setMutationError(null);
      setPendingKey(`snooze:${item.id}`);
    },
    onSuccess: async ({ item, previousSnoozedUntil }) => {
      await invalidateTriage();
      const label = item.kind === "task" ? "Task" : "Deal";
      const resource = item.kind === "task" ? "tasks" : "deals";
      toast({
        title: `${label} snoozed for 3 days`,
        description: item.title,
        variant: "info",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              await patchJson(
                `/api/workspaces/${tenantId}/${resource}/${item.id}`,
                { snoozedUntil: previousSnoozedUntil },
              );
              await invalidateTriage();
            } catch (err) {
              toast({
                title: `Could not undo ${label.toLowerCase()} snooze`,
                description:
                  err instanceof Error ? err.message : "Unexpected error.",
                variant: "error",
              });
            }
          },
        },
      });
    },
    onError: (err) => {
      setMutationError(
        err instanceof Error ? err.message : "Could not snooze item.",
      );
    },
    onSettled: () => {
      setPendingKey(null);
    },
  });

  const filterTabs: ReadonlyArray<{ key: TriageFilter; label: string }> = [
    { key: "all", label: `All (${counts.all})` },
    { key: "task", label: `Tasks (${counts.task})` },
    { key: "deal", label: `Deals (${counts.deal})` },
    { key: "lead", label: `Leads (${counts.lead})` },
  ];

  return (
    <section
      data-testid="dashboard-triage-panel"
      className="flex h-full min-h-0 flex-col rounded-xl border border-border-subtle bg-surface"
    >
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-border-subtle px-4 py-3.5 md:px-5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-text-primary">
            Needs Attention Today
          </h2>
          <p className="mt-0.5 text-[11px] text-text-muted">
            Priority-ranked tasks, stalled deals, and unassigned leads
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Attention categories"
          className="inline-flex w-fit flex-wrap rounded-lg border border-border-subtle bg-muted p-0.5"
        >
          {filterTabs.map((tab) => {
            const isActive = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setFilter(tab.key)}
                className={cn(
                  "aa-tab min-h-8 cursor-pointer rounded-md px-2 text-[11px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:min-h-0 md:py-1",
                  isActive
                    ? "bg-surface text-text-primary"
                    : "text-text-secondary hover:text-text-primary",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {mutationError ? (
        <div
          role="alert"
          className="mx-4 mt-3 shrink-0 rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text md:mx-5"
        >
          {mutationError}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visibleItems.length === 0 ? (
          <div
            key={`empty-${filter}`}
            className="aa-panel-enter flex min-h-48 flex-col items-center justify-center px-4 py-10 text-center"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-success-bg text-success-text">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <p className="mt-3 text-xs font-semibold text-text-primary">
              All clear in this queue
            </p>
            <p className="mt-1 text-[11px] text-text-muted">
              No prioritized items need attention right now.
            </p>
            <Link
              href="/activities"
              className="mt-3 text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Open Activities Inbox
            </Link>
          </div>
        ) : (
          <ul
            key={filter}
            className="aa-panel-enter divide-y divide-border-subtle"
          >
            {visibleItems.map((item) => {
              const isCompleting = pendingKey === `complete:${item.id}`;
              const isSnoozing = pendingKey === `snooze:${item.id}`;
              const isRowPending = isCompleting || isSnoozing;
              const href = getItemHref(item);
              const detailParts: string[] = [];
              if (item.subtitle) detailParts.push(item.subtitle);
              if (
                typeof item.amountCents === "number" &&
                typeof item.currency === "string"
              ) {
                detailParts.push(
                  formatDashboardMoney(item.amountCents, item.currency),
                );
              }
              detailParts.push(item.reason);

              return (
                <li
                  key={`${item.kind}-${item.id}`}
                  className="flex flex-col gap-2 px-4 py-2.5 transition-colors hover:bg-surface-hover md:px-5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant={PRIORITY_VARIANT[item.priority]}
                          className="px-1.5 py-0 text-[10px]"
                        >
                          {PRIORITY_LABEL[item.priority]}
                        </Badge>
                        <Link
                          href={href}
                          className="truncate text-xs font-medium text-text-primary hover:text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          {item.title}
                        </Link>
                      </div>
                      <p className="mt-1 text-[11px] text-text-muted tabular-nums">
                        {detailParts.join(" · ")}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {item.kind === "task" ? (
                      <>
                        {canWrite ? (
                          <>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={isRowPending}
                              onClick={() => completeTaskMutation.mutate(item)}
                              className="h-8 px-2.5 text-[11px] md:h-7"
                            >
                              <Check className="h-3 w-3" aria-hidden="true" />
                              {isCompleting ? "Saving..." : "Complete"}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={isRowPending}
                              onClick={() =>
                                snoozeMutation.mutate({
                                  item,
                                  snoozedUntil: addDaysIso(3),
                                })
                              }
                              className="h-8 px-2 text-[11px] md:h-7"
                            >
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              {isSnoozing ? "Snoozing..." : "Snooze 3d"}
                            </Button>
                          </>
                        ) : null}
                      </>
                    ) : item.kind === "deal" ? (
                      <>
                        <Link
                          href={href}
                          className="aa-press inline-flex h-8 items-center rounded-lg border border-border-subtle bg-surface px-2.5 text-[11px] font-medium text-accent-text transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-7"
                        >
                          Open Deal
                        </Link>
                        {canWrite ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isRowPending}
                            onClick={() =>
                              snoozeMutation.mutate({
                                item,
                                snoozedUntil: addDaysIso(3),
                              })
                            }
                            className="h-8 px-2 text-[11px] md:h-7"
                          >
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {isSnoozing ? "Snoozing..." : "Snooze 3d"}
                          </Button>
                        ) : null}
                      </>
                    ) : (
                      <Link
                        href={href}
                        className="aa-press inline-flex h-8 items-center rounded-lg border border-border-subtle bg-surface px-2.5 text-[11px] font-medium text-accent-text transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-7"
                      >
                        Open Lead
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
