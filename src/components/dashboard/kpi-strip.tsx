"use client";

import { ArrowUpRight, Info } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  SparklineSvg,
  type SparklineTone,
} from "@/components/dashboard/sparkline-svg";
import { getCurrencyDecimals, isValidMinorUnits } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { DashboardKpisDto } from "@/modules/dashboard/dto";

export function formatDashboardMoney(cents: number, currency: string): string {
  if (!isValidMinorUnits(cents)) {
    return "—";
  }
  try {
    const code = currency.trim().toUpperCase();
    const decimals = getCurrencyDecimals(code);
    const major = cents / 10 ** decimals;
    const displayDecimals =
      major >= 1000 && cents % 10 ** decimals === 0 ? 0 : decimals;
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: displayDecimals,
      maximumFractionDigits: displayDecimals,
    }).format(major);
  } catch {
    return `${cents} ${currency}`;
  }
}

interface DeltaPillProps {
  value: number | null;
  unit: "%" | "pts";
  prefixLabel?: string;
}

function DeltaPill({ value, unit, prefixLabel }: DeltaPillProps) {
  if (value === null) {
    return (
      <span className="inline-flex items-center rounded-md border border-border-subtle bg-muted px-1.5 py-0.5 text-[11px] font-medium leading-none text-text-muted tabular-nums whitespace-nowrap">
        No prior data
      </span>
    );
  }

  const isPositive = value > 0;
  const isNegative = value < 0;
  const prefix = isPositive ? "+" : "";
  const formatted =
    unit === "%"
      ? `${prefixLabel ? `${prefixLabel} ` : ""}${prefix}${value.toFixed(1)}%`
      : `${prefixLabel ? `${prefixLabel} ` : ""}${prefix}${value.toFixed(1)} pts`;

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums whitespace-nowrap",
        isPositive && "bg-success-bg text-success-text",
        isNegative && "bg-danger-bg text-danger-text",
        !isPositive &&
          !isNegative &&
          "border border-border-subtle bg-muted text-text-secondary",
      )}
    >
      {formatted}
    </span>
  );
}

interface KpiInfoTooltipProps {
  label: string;
  formula: string;
  dateRangeLabel: string;
}

function KpiInfoTooltip({
  label,
  formula,
  dateRangeLabel,
}: KpiInfoTooltipProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = pinned || hovered || focused;
  const tooltipId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const fullText = `${formula} Period: ${dateRangeLabel}.`;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        setPinned(false);
        setHovered(false);
        setFocused(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinned(false);
        setHovered(false);
        setFocused(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={wrapperRef}
      className="relative"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        title={fullText}
        aria-label={`How ${label} is calculated`}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onClick={(event) => {
          event.stopPropagation();
          if (pinned) {
            setPinned(false);
            setHovered(false);
            setFocused(false);
          } else {
            setPinned(true);
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-text-muted transition-colors hover:bg-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open ? (
        <div
          id={tooltipId}
          role="tooltip"
          className="absolute top-full right-0 z-20 mt-1.5 w-60 rounded-lg border border-border-subtle bg-elevated p-2.5 text-left text-[11px] leading-4 text-text-secondary"
        >
          <p className="font-semibold text-text-primary">{label}</p>
          <p className="mt-1">{formula}</p>
          <p className="mt-1.5 text-[10px] font-medium text-text-muted">
            Window: {dateRangeLabel}
          </p>
        </div>
      ) : null}
    </div>
  );
}

interface KpiCardConfig {
  id: string;
  label: string;
  value: string;
  subline: string;
  href: string;
  formula: string;
  sparkline: ReadonlyArray<number | null>;
  tone: SparklineTone;
  badge: React.ReactNode;
}

export interface KpiStripProps {
  kpis: DashboardKpisDto;
  currency: string;
  rangeLabel: string;
  dateRangeLabel?: string;
}

export function KpiStrip({
  kpis,
  currency,
  rangeLabel,
  dateRangeLabel,
}: KpiStripProps) {
  const effectiveRangeLabel = dateRangeLabel ?? rangeLabel;
  const needsAttentionCount = kpis.overdueTasksCount + kpis.staleDealsCount;
  const attentionTone: SparklineTone =
    kpis.overdueTasksCount > 0
      ? "danger"
      : kpis.staleDealsCount > 0
        ? "warning"
        : "success";

  const cards: KpiCardConfig[] = [
    {
      id: "open-pipeline",
      label: "Open Pipeline",
      value: formatDashboardMoney(kpis.openPipelineCents, currency),
      subline: `${kpis.totalOpenDeals} open deal${kpis.totalOpenDeals === 1 ? "" : "s"}`,
      href: "/deals",
      formula: `Sum of all open (non-won, non-lost) deal values in ${currency}.`,
      sparkline: kpis.sparklines.openPipeline,
      tone: "accent",
      badge: <DeltaPill value={kpis.deltas.openPipelinePct} unit="%" />,
    },
    {
      id: "weighted-forecast",
      label: "Weighted Forecast",
      value: formatDashboardMoney(kpis.weightedForecastCents, currency),
      subline: `Won (${rangeLabel}): ${formatDashboardMoney(kpis.wonRevenueCents, currency)}`,
      href: "/deals?view=board",
      formula: `Sum of (open deal value × stage probability %) across active pipeline stages in ${currency}.`,
      sparkline: kpis.sparklines.weightedForecast,
      tone: "accent",
      badge: (
        <DeltaPill
          value={kpis.deltas.wonRevenuePct}
          unit="%"
          prefixLabel="Won"
        />
      ),
    },
    {
      id: "win-rate",
      label: "Win Rate",
      value: kpis.winRatePct !== null ? `${kpis.winRatePct.toFixed(1)}%` : "—",
      subline: `Closed deals · ${effectiveRangeLabel}`,
      href: "/deals?status=won",
      formula: `Won deals divided by total closed deals (Won + Lost) in ${currency} during the selected window.`,
      sparkline: kpis.sparklines.winRate,
      tone:
        kpis.deltas.winRatePts !== null && kpis.deltas.winRatePts < 0
          ? "danger"
          : "success",
      badge: <DeltaPill value={kpis.deltas.winRatePts} unit="pts" />,
    },
    {
      id: "needs-attention",
      label: "Needs Attention",
      value: String(needsAttentionCount),
      subline: "Overdue tasks & stale deals >14d",
      href: "/activities?filter=overdue",
      formula:
        "Count of open overdue tasks plus open deals idle for more than 14 days in their current stage.",
      sparkline: kpis.sparklines.needsAttention,
      tone: attentionTone,
      badge:
        needsAttentionCount === 0 ? (
          <span className="inline-flex items-center rounded-md bg-success-bg px-1.5 py-0.5 text-[11px] font-medium leading-none text-success-text whitespace-nowrap">
            All clear
          </span>
        ) : (
          <span
            className={cn(
              "inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums whitespace-nowrap",
              kpis.overdueTasksCount > 0
                ? "bg-danger-bg text-danger-text"
                : "bg-warning-bg text-warning-text",
            )}
          >
            {kpis.overdueTasksCount} overdue · {kpis.staleDealsCount} stale
          </span>
        ),
    },
  ];

  return (
    <div
      data-testid="dashboard-kpi-strip"
      className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      {cards.map((card, index) => (
        <div
          key={card.id}
          style={{ "--aa-stagger-idx": index } as CSSProperties}
          className="aa-card-interactive aa-kpi-stagger group relative flex h-full flex-col justify-between rounded-xl border border-border-subtle bg-surface p-4 transition-colors hover:border-border-strong md:p-5 lg:h-[144px]"
        >
          <div className="flex items-center justify-between gap-2">
            <Link
              href={card.href}
              className="min-w-0 flex-1 text-xs font-medium text-text-secondary after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {card.label}
            </Link>
            <div className="relative z-10 flex shrink-0 items-center gap-0.5">
              <KpiInfoTooltip
                label={card.label}
                formula={card.formula}
                dateRangeLabel={effectiveRangeLabel}
              />
              <ArrowUpRight
                className="pointer-events-none h-3.5 w-3.5 shrink-0 text-text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                aria-hidden="true"
              />
            </div>
          </div>

          <div className="mt-2 flex flex-nowrap items-baseline justify-between gap-x-2">
            <span className="min-w-0 truncate text-2xl font-semibold tracking-tight text-text-primary tabular-nums">
              {card.value}
            </span>
            <div className="flex shrink-0 flex-col items-end gap-0.5">
              {card.badge}
              <span className="whitespace-nowrap text-[10px] leading-none text-text-muted">
                {effectiveRangeLabel}
              </span>
            </div>
          </div>

          <div className="mt-2.5 flex items-end justify-between gap-3">
            <span className="min-w-0 truncate text-[11px] text-text-muted tabular-nums">
              {card.subline}
            </span>
            <SparklineSvg
              data={card.sparkline}
              tone={card.tone}
              className="h-7 w-20 sm:w-24"
            />
          </div>
        </div>
      ))}
    </div>
  );
}
