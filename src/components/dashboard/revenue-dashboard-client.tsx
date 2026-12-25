"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Building2,
  Calendar,
  Contact,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Sparkles,
  Users,
} from "lucide-react";
import Link from "next/link";
import { parseAsString, parseAsStringLiteral, useQueryState } from "nuqs";
import { useMemo, useState } from "react";
import {
  formatDashboardMoney,
  KpiStrip,
} from "@/components/dashboard/kpi-strip";
import { StageBarChart } from "@/components/dashboard/stage-bar-chart";
import { TriagePanel } from "@/components/dashboard/triage-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActivityType, WorkspaceRole } from "@/db/schema/enums";
import { cn } from "@/lib/utils";
import type { ActivityParentType } from "@/modules/activities/dto";
import {
  dashboardRangeValues,
  type DashboardDto,
  type DashboardRange,
} from "@/modules/dashboard/dto";

const RANGE_OPTIONS: ReadonlyArray<{
  value: DashboardRange;
  label: string;
  description: string;
}> = [
  { value: "7d", label: "7D", description: "last 7 days" },
  { value: "30d", label: "30D", description: "last 30 days" },
  { value: "90d", label: "90D", description: "last 90 days" },
  { value: "qtd", label: "QTD", description: "quarter to date" },
];

type ActivityFilterChip = "all" | "call" | "email" | "meeting" | "note";

const ACTIVITY_FILTER_CHIPS: ReadonlyArray<{
  value: ActivityFilterChip;
  label: string;
}> = [
  { value: "all", label: "All" },
  { value: "call", label: "Call" },
  { value: "email", label: "Email" },
  { value: "meeting", label: "Meeting" },
  { value: "note", label: "Note" },
];

const ACTIVITY_ICONS: Record<ActivityType, typeof Activity> = {
  note: MessageSquare,
  call: Phone,
  email: Mail,
  meeting: Calendar,
  status_change: Activity,
};

function getParentHref(
  parentType: ActivityParentType | null,
  parentId: string | null,
): string | null {
  if (!parentType || !parentId) return null;
  const encoded = encodeURIComponent(parentId);
  if (parentType === "company") return `/companies?id=${encoded}`;
  if (parentType === "contact") return `/contacts?id=${encoded}`;
  if (parentType === "lead") return `/leads?id=${encoded}`;
  if (parentType === "deal") return `/deals?id=${encoded}`;
  return null;
}

function formatActivityTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function SectionHeading({ children }: { children: string }) {
  return (
    <h2 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
      {children}
    </h2>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading dashboard" className="space-y-6">
      <div>
        <div className="mb-2.5 h-3.5 w-24 animate-pulse rounded bg-muted" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex h-[144px] flex-col justify-between rounded-xl border border-border-subtle bg-surface p-4 md:p-5"
            >
              <div className="h-3.5 w-24 animate-pulse rounded bg-muted" />
              <div className="flex items-center justify-between gap-2">
                <div className="h-7 w-28 animate-pulse rounded bg-muted" />
                <div className="h-5 w-16 animate-pulse rounded bg-muted" />
              </div>
              <div className="flex items-end justify-between gap-3">
                <div className="h-3 w-28 animate-pulse rounded bg-muted" />
                <div className="h-7 w-24 animate-pulse rounded bg-muted" />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-2.5 h-3.5 w-32 animate-pulse rounded bg-muted" />
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="h-[340px] animate-pulse rounded-xl border border-border-subtle bg-surface lg:col-span-7 lg:h-[460px]" />
          <div className="h-[340px] animate-pulse rounded-xl border border-border-subtle bg-surface lg:col-span-5 lg:h-[460px]" />
        </div>
      </div>

      <div>
        <div className="mb-2.5 h-3.5 w-36 animate-pulse rounded bg-muted" />
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="h-[260px] animate-pulse rounded-xl border border-border-subtle bg-surface lg:col-span-7 lg:h-[440px]" />
          <div className="h-[260px] animate-pulse rounded-xl border border-border-subtle bg-surface lg:col-span-5 lg:h-[440px]" />
        </div>
      </div>
    </div>
  );
}

export interface RevenueDashboardClientProps {
  tenantId: string;
  workspaceName: string;
  role: WorkspaceRole;
  defaultCurrency: string;
  teamName: string | null;
}

export function RevenueDashboardClient({
  tenantId,
  workspaceName,
  role,
  defaultCurrency,
  teamName,
}: RevenueDashboardClientProps) {
  const [range, setRange] = useQueryState(
    "range",
    parseAsStringLiteral(dashboardRangeValues)
      .withDefault("30d")
      .withOptions({ history: "replace", shallow: true }),
  );
  const [currencyParam, setCurrencyParam] = useQueryState(
    "currency",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const [activityFilter, setActivityFilter] =
    useState<ActivityFilterChip>("all");

  const normalizedDefault = defaultCurrency.trim().toUpperCase() || "USD";
  const requestedCurrency = currencyParam?.trim().toUpperCase() || null;
  const activeQueryCurrency = requestedCurrency ?? normalizedDefault;

  const canWrite =
    role === "OWNER" ||
    role === "ADMIN" ||
    role === "MANAGER" ||
    role === "REP";

  const dashboardQuery = useQuery({
    queryKey: ["workspace-dashboard", tenantId, range, activeQueryCurrency],
    queryFn: async (): Promise<DashboardDto> => {
      const params = new URLSearchParams({ range });
      if (requestedCurrency) {
        params.set("currency", requestedCurrency);
      }
      const res = await fetch(
        `/api/workspaces/${tenantId}/dashboard?${params.toString()}`,
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          body?.error?.message ?? `Failed to load dashboard (${res.status})`,
        );
      }
      const json = (await res.json()) as { data: DashboardDto };
      return json.data;
    },
  });

  const membersQuery = useQuery({
    queryKey: ["workspace-members-count", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<number> => {
      const res = await fetch(`/api/workspaces/${tenantId}/members`);
      if (!res.ok) return 0;
      const json = (await res.json()) as { data?: Array<unknown> };
      return Array.isArray(json.data) ? json.data.length : 0;
    },
  });

  const data = dashboardQuery.data;
  const displayCurrency = data?.currency ?? activeQueryCurrency;
  const availableCurrencies = data?.availableCurrencies ?? [normalizedDefault];
  const rangeMeta =
    RANGE_OPTIONS.find((opt) => opt.value === range) ?? RANGE_OPTIONS[1]!;

  const filteredActivities = useMemo(() => {
    const all = data?.recentActivities ?? [];
    if (activityFilter === "all") return all;
    return all.filter((item) => item.activityType === activityFilter);
  }, [data?.recentActivities, activityFilter]);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-semibold tracking-tight text-text-primary">
              {workspaceName}
            </h1>
            <Badge variant="accent">{role}</Badge>
          </div>
          <p className="mt-1 text-xs text-text-secondary tabular-nums">
            {teamName ?? "All teams"} · Reporting in{" "}
            <span className="font-medium text-text-primary">
              {displayCurrency}
            </span>{" "}
            · {data?.dateRangeLabel ?? rangeMeta.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Date range"
            className="inline-flex rounded-lg border border-border-subtle bg-muted p-0.5"
          >
            {RANGE_OPTIONS.map((opt) => {
              const isActive = opt.value === range;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => void setRange(opt.value)}
                  className={cn(
                    "aa-chip min-h-8 cursor-pointer rounded-md px-2.5 text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:min-h-0 md:py-1",
                    isActive
                      ? "bg-surface text-text-primary"
                      : "text-text-secondary hover:text-text-primary",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {availableCurrencies.length > 1 ? (
            <label className="inline-flex items-center">
              <span className="sr-only">Display currency</span>
              <select
                aria-label="Display currency"
                value={displayCurrency}
                onChange={(event) => {
                  const next = event.target.value;
                  void setCurrencyParam(
                    next === normalizedDefault ? null : next,
                  );
                }}
                className="h-9 cursor-pointer rounded-lg border border-border-subtle bg-surface px-2.5 text-xs font-medium text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8"
              >
                {availableCurrencies.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {canWrite ? (
            <>
              <Link
                href="/leads?new=1"
                className="aa-press inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Lead
              </Link>
              <Link
                href="/deals?new=1"
                className="aa-press inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-transparent bg-accent-primary px-3 text-xs font-medium text-accent-foreground transition-colors hover:bg-accent-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Deal
              </Link>
            </>
          ) : null}
        </div>
      </header>

      {dashboardQuery.isLoading ? (
        <DashboardSkeleton />
      ) : dashboardQuery.error || !data ? (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-xl border border-border-subtle bg-danger-bg p-5 text-xs text-danger-text sm:flex-row sm:items-center"
        >
          <div>
            <p className="font-semibold">Unable to load revenue dashboard</p>
            <p className="mt-1">
              {dashboardQuery.error instanceof Error
                ? dashboardQuery.error.message
                : "An unexpected error occurred."}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void dashboardQuery.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : (
        <div
          className={cn(
            "space-y-6 transition-opacity",
            dashboardQuery.isFetching && "opacity-75",
          )}
        >
          <section aria-label="Key metrics">
            <SectionHeading>KEY METRICS</SectionHeading>
            <KpiStrip
              kpis={data.kpis}
              currency={data.currency}
              rangeLabel={rangeMeta.label}
              dateRangeLabel={data.dateRangeLabel}
            />
          </section>

          <section aria-label="Pipeline and triage">
            <SectionHeading>PIPELINE &amp; TRIAGE</SectionHeading>
            <div className="grid gap-4 lg:grid-cols-12 lg:grid-rows-[460px]">
              <div className="min-h-0 min-w-0 lg:col-span-7">
                <StageBarChart
                  stages={data.pipelineByStage}
                  currency={data.currency}
                  avgDealSizeCents={data.kpis.avgDealSizeCents}
                  avgSalesCycleDays={data.kpis.avgSalesCycleDays}
                  totalOpenDeals={data.kpis.totalOpenDeals}
                />
              </div>
              <div className="min-h-0 min-w-0 lg:col-span-5">
                <TriagePanel
                  tenantId={tenantId}
                  items={data.triage.items}
                  canWrite={canWrite}
                />
              </div>
            </div>
          </section>

          <section aria-label="Activity and workspace">
            <SectionHeading>ACTIVITY &amp; WORKSPACE</SectionHeading>
            <div className="grid gap-4 lg:grid-cols-12 lg:grid-rows-[440px]">
              <div className="min-h-0 min-w-0 lg:col-span-7">
                <div className="flex h-full min-h-0 flex-col rounded-xl border border-border-subtle bg-surface">
                  <div className="flex shrink-0 flex-col gap-2.5 border-b border-border-subtle px-4 py-3.5 md:px-5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold tracking-tight text-text-primary">
                          Recent Pipeline Activity
                        </h3>
                        <p className="mt-0.5 text-[11px] text-text-muted">
                          Latest logged calls, emails, meetings, and notes
                        </p>
                      </div>
                      <Link
                        href="/activities?filter=activities"
                        className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        View all
                        <ArrowUpRight
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </Link>
                    </div>

                    <div
                      role="group"
                      aria-label="Filter recent activity by type"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {ACTIVITY_FILTER_CHIPS.map((chip) => {
                        const isActive = activityFilter === chip.value;
                        return (
                          <button
                            key={chip.value}
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => setActivityFilter(chip.value)}
                            className={cn(
                              "aa-chip min-h-7 cursor-pointer rounded-md border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:min-h-0 md:py-1",
                              isActive
                                ? "border-border-strong bg-accent-subtle text-accent-text"
                                : "border-border-subtle bg-muted text-text-secondary hover:text-text-primary",
                            )}
                          >
                            {chip.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {filteredActivities.length === 0 ? (
                    <div
                      key={`empty-${activityFilter}`}
                      className="aa-panel-enter flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-10 text-center"
                    >
                      <p className="text-xs font-medium text-text-primary">
                        {activityFilter === "all"
                          ? "No recent activity recorded"
                          : `No recent ${activityFilter} activity`}
                      </p>
                      <p className="mt-1 text-[11px] text-text-muted">
                        Log calls, emails, or notes to keep your team aligned.
                      </p>
                      <Link
                        href="/activities?filter=activities"
                        className="mt-3 text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        Open Activities
                      </Link>
                    </div>
                  ) : (
                    <div className="min-h-0 flex-1 overflow-y-auto">
                      <ul
                        key={activityFilter}
                        className="aa-panel-enter divide-y divide-border-subtle"
                      >
                        {filteredActivities.map((item) => {
                          const Icon =
                            ACTIVITY_ICONS[item.activityType] ?? Activity;
                          const parentHref = getParentHref(
                            item.parentType,
                            item.parentId,
                          );
                          const rowHref =
                            parentHref ??
                            `/activities?filter=activities&id=${encodeURIComponent(item.id)}`;

                          return (
                            <li key={item.id}>
                              <Link
                                href={rowHref}
                                className="group flex min-h-11 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring md:px-5"
                              >
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-muted text-text-secondary group-hover:bg-surface">
                                  <Icon
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </span>

                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-xs font-medium text-text-primary group-hover:text-accent-text">
                                    {item.subject}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                                    <span>{item.actorName ?? "System"}</span>
                                    {item.parentLabel ? (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="truncate font-medium text-text-secondary">
                                          {item.parentLabel}
                                        </span>
                                      </>
                                    ) : null}
                                  </div>
                                </div>

                                <span className="shrink-0 text-[11px] text-text-muted tabular-nums whitespace-nowrap">
                                  {formatActivityTime(item.occurredAt)}
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex h-full min-h-0 min-w-0 flex-col gap-4 lg:col-span-5">
                {/* Compact Workspace Summary */}
                <div className="shrink-0 rounded-xl border border-border-subtle bg-surface">
                  <div className="border-b border-border-subtle px-4 py-3 md:px-5">
                    <h3 className="text-sm font-semibold tracking-tight text-text-primary">
                      Workspace Summary
                    </h3>
                  </div>

                  <div className="grid grid-cols-2 gap-px bg-border-subtle sm:grid-cols-4 lg:grid-cols-2">
                    <Link
                      href="/companies"
                      className="group flex items-center justify-between gap-2 bg-surface px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                    >
                      <div className="min-w-0">
                        <div className="text-lg font-semibold leading-tight text-text-primary tabular-nums">
                          {data.kpis.companiesCount}
                        </div>
                        <div className="text-[11px] text-text-secondary">
                          Companies
                        </div>
                      </div>
                      <Building2
                        className="h-4 w-4 shrink-0 text-text-muted group-hover:text-accent-text"
                        aria-hidden="true"
                      />
                    </Link>

                    <Link
                      href="/contacts"
                      className="group flex items-center justify-between gap-2 bg-surface px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                    >
                      <div className="min-w-0">
                        <div className="text-lg font-semibold leading-tight text-text-primary tabular-nums">
                          {data.kpis.contactsCount}
                        </div>
                        <div className="text-[11px] text-text-secondary">
                          Contacts
                        </div>
                      </div>
                      <Contact
                        className="h-4 w-4 shrink-0 text-text-muted group-hover:text-accent-text"
                        aria-hidden="true"
                      />
                    </Link>

                    <Link
                      href="/leads"
                      className="group flex items-center justify-between gap-2 rounded-bl-xl bg-surface px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                    >
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-lg font-semibold leading-tight text-text-primary tabular-nums">
                            {data.kpis.openLeadsCount}
                          </span>
                          {data.kpis.deltas.newLeadsPct !== null ? (
                            <span
                              className={cn(
                                "rounded px-1 py-0.5 text-[10px] font-medium leading-none tabular-nums",
                                data.kpis.deltas.newLeadsPct > 0
                                  ? "bg-success-bg text-success-text"
                                  : data.kpis.deltas.newLeadsPct < 0
                                    ? "bg-danger-bg text-danger-text"
                                    : "bg-muted text-text-secondary",
                              )}
                            >
                              {data.kpis.deltas.newLeadsPct > 0 ? "+" : ""}
                              {data.kpis.deltas.newLeadsPct.toFixed(1)}%
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-text-secondary">
                          Open Leads
                        </div>
                      </div>
                      <Sparkles
                        className="h-4 w-4 shrink-0 text-text-muted group-hover:text-accent-text"
                        aria-hidden="true"
                      />
                    </Link>

                    <Link
                      href="/settings/members"
                      className="group flex items-center justify-between gap-2 rounded-br-xl bg-surface px-4 py-3 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                    >
                      <div className="min-w-0">
                        <div className="text-lg font-semibold leading-tight text-text-primary tabular-nums">
                          {typeof membersQuery.data === "number" &&
                          membersQuery.data > 0
                            ? membersQuery.data
                            : "—"}
                        </div>
                        <div className="text-[11px] text-text-secondary">
                          Team Members
                        </div>
                      </div>
                      <Users
                        className="h-4 w-4 shrink-0 text-text-muted group-hover:text-accent-text"
                        aria-hidden="true"
                      />
                    </Link>
                  </div>
                </div>

                {/* Compact Key Accounts / Active Deals Table */}
                <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-border-subtle bg-surface">
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4 py-3 md:px-5">
                    <div>
                      <h3 className="text-sm font-semibold tracking-tight text-text-primary">
                        Key Accounts / Active Deals
                      </h3>
                      <p className="mt-0.5 text-[11px] text-text-muted">
                        Highest-value open opportunities in {displayCurrency}
                      </p>
                    </div>
                    <Link
                      href="/deals"
                      className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      View all
                      <ArrowUpRight
                        className="h-3.5 w-3.5"
                        aria-hidden="true"
                      />
                    </Link>
                  </div>

                  {data.keyAccounts.length === 0 ? (
                    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4 py-8 text-center">
                      <p className="text-xs font-medium text-text-primary">
                        No open deals in {displayCurrency}
                      </p>
                      <Link
                        href="/deals?new=1"
                        className="mt-2 inline-block text-xs font-medium text-accent-text hover:underline"
                      >
                        Create a deal
                      </Link>
                    </div>
                  ) : (
                    <div className="min-h-0 flex-1 overflow-auto">
                      <table
                        data-testid="dashboard-key-accounts-table"
                        className="w-full border-collapse text-left text-xs"
                      >
                        <thead className="sticky top-0 z-10 bg-muted">
                          <tr className="border-b border-border-subtle text-[10px] font-semibold uppercase tracking-[0.05em] text-text-muted">
                            <th scope="col" className="px-4 py-2">
                              Company / Deal
                            </th>
                            <th scope="col" className="px-2.5 py-2">
                              Stage
                            </th>
                            <th scope="col" className="px-2.5 py-2 text-right">
                              Amount
                            </th>
                            <th scope="col" className="px-4 py-2 text-right">
                              Health
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-subtle">
                          {data.keyAccounts.map((acct) => (
                            <tr
                              key={acct.dealId}
                              className="transition-colors hover:bg-muted"
                            >
                              <td className="w-full max-w-0 px-4 py-2.5">
                                <div className="flex min-w-0 flex-col">
                                  {acct.companyId && acct.companyName ? (
                                    <Link
                                      href={`/companies?id=${encodeURIComponent(acct.companyId)}`}
                                      className="truncate text-[11px] font-medium text-text-primary hover:text-accent-text hover:underline"
                                    >
                                      {acct.companyName}
                                    </Link>
                                  ) : (
                                    <span className="truncate text-[11px] text-text-muted">
                                      {acct.companyName ?? "—"}
                                    </span>
                                  )}
                                  <Link
                                    href={`/deals?id=${encodeURIComponent(acct.dealId)}`}
                                    className="truncate font-medium text-accent-text hover:underline"
                                  >
                                    {acct.title}
                                  </Link>
                                </div>
                              </td>
                              <td className="max-w-[96px] truncate px-2.5 py-2.5 text-text-secondary whitespace-nowrap">
                                {acct.stageName}
                              </td>
                              <td className="px-2.5 py-2.5 text-right font-semibold text-text-primary tabular-nums whitespace-nowrap">
                                {formatDashboardMoney(
                                  acct.valueCents,
                                  acct.currency,
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                <Badge
                                  variant={
                                    acct.health === "at_risk"
                                      ? "warning"
                                      : "success"
                                  }
                                >
                                  {acct.health === "at_risk"
                                    ? "At Risk"
                                    : "Healthy"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
