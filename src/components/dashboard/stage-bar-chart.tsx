"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatDashboardMoney } from "@/components/dashboard/kpi-strip";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { PipelineStageSummaryDto } from "@/modules/dashboard/dto";

type ChartMode = "value" | "count" | "weighted";

const MODE_OPTIONS: ReadonlyArray<{ value: ChartMode; label: string }> = [
  { value: "value", label: "Value" },
  { value: "count", label: "Count" },
  { value: "weighted", label: "Weighted" },
];

const STAGE_BAR_COLORS = [
  "var(--chart-primary)",
  "var(--chart-stage-1)",
  "var(--chart-stage-2)",
  "var(--chart-stage-3)",
] as const;

function getStageMetric(stage: PipelineStageSummaryDto, mode: ChartMode): number {
  if (mode === "count") return stage.dealCount;
  if (mode === "weighted") return stage.weightedAmountCents;
  return stage.totalAmountCents;
}

function formatStageMetric(
  stage: PipelineStageSummaryDto,
  mode: ChartMode,
  currency: string,
): string {
  if (mode === "count") return String(stage.dealCount);
  if (mode === "weighted") {
    return formatDashboardMoney(stage.weightedAmountCents, currency);
  }
  return formatDashboardMoney(stage.totalAmountCents, currency);
}

export interface StageBarChartProps {
  stages: PipelineStageSummaryDto[];
  currency: string;
  avgDealSizeCents: number | null;
  avgSalesCycleDays: number | null;
  totalOpenDeals?: number;
}

export function StageBarChart({
  stages,
  currency,
  avgDealSizeCents,
  avgSalesCycleDays,
  totalOpenDeals: totalOpenDealsProp,
}: StageBarChartProps) {
  const [mode, setMode] = useState<ChartMode>("value");

  const { openStages, closedStages } = useMemo(() => {
    const sorted = [...stages].sort((a, b) => a.position - b.position);
    return {
      openStages: sorted.filter((stage) => !stage.isWon && !stage.isLost),
      closedStages: sorted.filter((stage) => stage.isWon || stage.isLost),
    };
  }, [stages]);

  const { maxOpenMetric, computedOpenDeals, hasAnyOpenData } = useMemo(() => {
    let maxVal = 0;
    let openCount = 0;
    let anyData = false;

    for (const stage of openStages) {
      const metric = getStageMetric(stage, mode);
      if (metric > maxVal) maxVal = metric;
      if (stage.dealCount > 0 || stage.totalAmountCents > 0) anyData = true;
      openCount += stage.dealCount;
    }

    return {
      maxOpenMetric: maxVal,
      computedOpenDeals: openCount,
      hasAnyOpenData: anyData,
    };
  }, [openStages, mode]);

  const totalOpenDeals = totalOpenDealsProp ?? computedOpenDeals;

  const heading =
    mode === "value"
      ? "Pipeline value by stage"
      : mode === "weighted"
        ? "Weighted forecast by stage"
        : "Pipeline deals by stage";

  const subheading =
    mode === "value"
      ? `Open deal totals in ${currency}`
      : mode === "weighted"
        ? `Probability-weighted open value in ${currency}`
        : "Active deal count across open pipeline stages";

  const ariaSummary = useMemo(() => {
    if (openStages.length === 0) {
      return "Pipeline stage distribution chart: no active stages.";
    }
    const parts = openStages.map(
      (stage) =>
        `${stage.stageName}: ${formatStageMetric(stage, mode, currency)}`,
    );
    return `${heading}. ${parts.join(", ")}.`;
  }, [openStages, mode, currency, heading]);

  return (
    <section
      data-testid="dashboard-stage-chart"
      className="flex h-full min-h-0 flex-col rounded-xl border border-border-subtle bg-surface"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3.5 md:px-5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-text-primary">
            {heading}
          </h2>
          <p className="mt-0.5 text-[11px] text-text-muted tabular-nums">
            {subheading}
          </p>
        </div>

        <div
          role="group"
          aria-label="Chart metric"
          className="inline-flex shrink-0 rounded-lg border border-border-subtle bg-muted p-0.5"
        >
          {MODE_OPTIONS.map((opt) => {
            const isActive = mode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => setMode(opt.value)}
                className={cn(
                  "aa-chip min-h-8 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:min-h-0 md:py-1",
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
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5">
        {openStages.length === 0 && closedStages.length === 0 ? (
          <div className="flex min-h-48 flex-col items-center justify-center rounded-lg border border-dashed border-border-subtle px-4 py-8 text-center">
            <p className="text-xs font-medium text-text-primary">
              No pipeline stages configured yet
            </p>
            <p className="mt-1 text-[11px] text-text-muted">
              Open Deals to initialize your pipeline and start tracking stage
              conversion.
            </p>
            <Link
              href="/deals"
              className="mt-3 text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Go to Deals
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Open Pipeline Stages */}
            <div>
              <div className="mb-1.5 flex items-center justify-between px-2">
                <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                  Open Pipeline
                </span>
                <span className="text-[10px] text-text-muted tabular-nums">
                  {totalOpenDeals} open {totalOpenDeals === 1 ? "deal" : "deals"}
                </span>
              </div>

              <div role="img" aria-label={ariaSummary} className="space-y-1">
                {openStages.map((stage, index) => {
                  const metric = getStageMetric(stage, mode);
                  const ratio =
                    maxOpenMetric > 0 ? Math.max(metric / maxOpenMetric, 0) : 0;
                  const barColor =
                    STAGE_BAR_COLORS[index % STAGE_BAR_COLORS.length]!;
                  const metricLabel = formatStageMetric(stage, mode, currency);

                  return (
                    <Link
                      key={stage.stageId}
                      href={`/deals?stageId=${encodeURIComponent(stage.stageId)}`}
                      className="group grid min-h-11 grid-cols-[minmax(108px,190px)_minmax(48px,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-text-primary group-hover:text-accent-text">
                            {stage.stageName}
                          </span>
                          {stage.atRiskCount > 0 ? (
                            <span
                              title={`${stage.atRiskCount} at-risk deal${stage.atRiskCount === 1 ? "" : "s"} in ${stage.stageName}`}
                              className="inline-flex shrink-0 items-center rounded-md bg-warning-bg px-1.5 py-0.5 text-[10px] font-medium leading-none text-warning-text tabular-nums"
                            >
                              {stage.atRiskCount} risk
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-text-muted tabular-nums">
                          <span>{stage.probability}% prob</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {stage.avgDaysInStage !== null
                              ? `${stage.avgDaysInStage.toFixed(1)}d avg`
                              : "— avg"}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {stage.conversionPct !== null
                              ? `${stage.conversionPct.toFixed(0)}% conv`
                              : "— conv"}
                          </span>
                        </div>
                      </div>

                      <div
                        className="h-3 min-w-0 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: "var(--chart-track)" }}
                      >
                        <div
                          className="aa-bar-fill h-full w-full origin-left rounded-full"
                          style={{
                            backgroundColor: barColor,
                            transform: `scaleX(${ratio})`,
                          }}
                        />
                      </div>

                      <div className="min-w-16 text-right">
                        <div className="text-xs font-semibold text-text-primary tabular-nums">
                          {metricLabel}
                        </div>
                        <div className="text-[10px] text-text-muted tabular-nums">
                          {stage.dealCount}{" "}
                          {stage.dealCount === 1 ? "deal" : "deals"}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>

              {!hasAnyOpenData ? (
                <p className="pt-2 text-center text-[11px] text-text-muted">
                  No open deals in {currency} yet.{" "}
                  <Link
                    href="/deals?new=1"
                    className="font-medium text-accent-text hover:underline"
                  >
                    Create a deal
                  </Link>
                </p>
              ) : null}
            </div>

            {/* Closed Won / Lost — visually separated from Open Pipeline */}
            {closedStages.length > 0 ? (
              <div className="border-t border-border-subtle pt-3">
                <div className="mb-1.5 px-2">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                    Closed Outcomes
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {closedStages.map((stage) => {
                    const href = stage.isWon
                      ? "/deals?status=won"
                      : "/deals?status=lost";
                    const metricLabel = formatStageMetric(stage, mode, currency);
                    return (
                      <Link
                        key={stage.stageId}
                        href={href}
                        className="aa-card-interactive flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-muted px-3 py-2 transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Badge
                            variant={stage.isWon ? "success" : "danger"}
                            className="shrink-0"
                          >
                            {stage.isWon ? "Won" : "Lost"}
                          </Badge>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-text-primary">
                              {stage.stageName}
                            </div>
                            <div className="text-[10px] text-text-muted tabular-nums">
                              {stage.dealCount}{" "}
                              {stage.dealCount === 1 ? "deal" : "deals"}
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-semibold text-text-primary tabular-nums">
                          {metricLabel}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        )}

        <div className="sr-only">
          <table className="w-full">
            <caption>Pipeline stage summary ({currency})</caption>
            <thead>
              <tr>
                <th scope="col">Stage</th>
                <th scope="col">Group</th>
                <th scope="col">Deals</th>
                <th scope="col">Total Value</th>
                <th scope="col">Weighted Value</th>
                <th scope="col">Avg Days</th>
                <th scope="col">Conversion</th>
              </tr>
            </thead>
            <tbody>
              {[...openStages, ...closedStages].map((stage) => (
                <tr key={stage.stageId}>
                  <td>{stage.stageName}</td>
                  <td>{stage.isWon ? "Won" : stage.isLost ? "Lost" : "Open"}</td>
                  <td>{stage.dealCount}</td>
                  <td>{formatDashboardMoney(stage.totalAmountCents, currency)}</td>
                  <td>
                    {formatDashboardMoney(stage.weightedAmountCents, currency)}
                  </td>
                  <td>
                    {stage.avgDaysInStage !== null
                      ? `${stage.avgDaysInStage.toFixed(1)}d`
                      : "—"}
                  </td>
                  <td>
                    {stage.conversionPct !== null
                      ? `${stage.conversionPct.toFixed(0)}%`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <dl className="grid shrink-0 grid-cols-3 divide-x divide-border-subtle border-t border-border-subtle">
        <div className="px-3 py-3 md:px-5">
          <dt className="text-[11px] font-medium text-text-muted">
            Avg Deal Size
          </dt>
          <dd className="mt-0.5 text-sm font-semibold text-text-primary tabular-nums">
            {avgDealSizeCents !== null
              ? formatDashboardMoney(avgDealSizeCents, currency)
              : "—"}
          </dd>
        </div>
        <div className="px-3 py-3 md:px-5">
          <dt className="text-[11px] font-medium text-text-muted">
            Avg Sales Cycle
          </dt>
          <dd className="mt-0.5 text-sm font-semibold text-text-primary tabular-nums">
            {avgSalesCycleDays !== null
              ? `${avgSalesCycleDays.toFixed(1)}d`
              : "—"}
          </dd>
        </div>
        <div className="px-3 py-3 md:px-5">
          <dt className="text-[11px] font-medium text-text-muted">
            Total Open Deals
          </dt>
          <dd className="mt-0.5 text-sm font-semibold text-text-primary tabular-nums">
            {totalOpenDeals}
          </dd>
        </div>
      </dl>
    </section>
  );
}
