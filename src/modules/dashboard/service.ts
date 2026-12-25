import { getDb, type Database } from "@/db";
import type { ActivityParentType } from "@/modules/activities/dto";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import type {
  DashboardDto,
  DashboardQueryInput,
  DashboardRange,
  GlobalSearchDto,
  RecentActivityDto,
  TriageItemDto,
} from "./dto";
import {
  countLeadsCreatedInWindow,
  getActivePipelineStagesWithDeals,
  getEntityCounts,
  getTenantDefaultCurrency,
  listClosingSoonInactiveDealsTriage,
  listKeyAccountDeals,
  listOpenTaskDueDates,
  listOverdueTasksTriage,
  listRecentActivitiesForDashboard,
  listScopedDealCurrencies,
  listScopedDealsForCurrencyMetrics,
  listStaleDealsTriage,
  listUnassignedOpenLeadsTriage,
  searchScopedEntities,
  type RecentActivityRawRow,
  type ScopedDealMetricRow,
} from "./repository";

const DAY_MS = 86_400_000;
const STALE_DEAL_DAYS = 14;

const DATE_RANGE_LABELS: Record<DashboardRange, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  qtd: "Quarter to date",
};

const TRIAGE_PRIORITY_RANK: Record<TriageItemDto["priority"], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function resolveRangeWindow(range: DashboardRange, now: Date): {
  periodStart: Date;
  previousStart: Date;
  bucketCount: number;
} {
  let periodStart: Date;
  let bucketCount: number;

  if (range === "7d") {
    periodStart = new Date(now.getTime() - 7 * DAY_MS);
    bucketCount = 7;
  } else if (range === "30d") {
    periodStart = new Date(now.getTime() - 30 * DAY_MS);
    bucketCount = 10;
  } else if (range === "90d") {
    periodStart = new Date(now.getTime() - 90 * DAY_MS);
    bucketCount = 12;
  } else {
    const quarterStartMonth = Math.floor(now.getUTCMonth() / 3) * 3;
    periodStart = new Date(
      Date.UTC(now.getUTCFullYear(), quarterStartMonth, 1, 0, 0, 0, 0),
    );
    bucketCount = 12;
  }

  const durationMs = Math.max(now.getTime() - periodStart.getTime(), DAY_MS);
  const previousStart = new Date(periodStart.getTime() - durationMs);
  return { periodStart, previousStart, bucketCount };
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function pctDelta(current: number, previous: number): number | null {
  if (previous <= 0) {
    return null;
  }
  return roundOneDecimal(((current - previous) / previous) * 100);
}

function summarizeClosedWindow(
  dealRows: readonly ScopedDealMetricRow[],
  startMs: number,
  endMs: number,
  includeEnd: boolean,
): {
  wonRevenueCents: number;
  wonCount: number;
  lostCount: number;
  winRatePct: number | null;
  avgDealSizeCents: number | null;
  avgSalesCycleDays: number | null;
} {
  let wonRevenueCents = 0;
  let wonCount = 0;
  let lostCount = 0;
  let salesCycleMsTotal = 0;

  for (const deal of dealRows) {
    if (!deal.closedAt) continue;
    const closedMs = deal.closedAt.getTime();
    const inUpper = includeEnd ? closedMs <= endMs : closedMs < endMs;
    if (closedMs < startMs || !inUpper) continue;

    if (deal.status === "won") {
      wonCount += 1;
      wonRevenueCents += deal.valueCents;
      salesCycleMsTotal += Math.max(0, closedMs - deal.createdAt.getTime());
    } else if (deal.status === "lost") {
      lostCount += 1;
    }
  }

  const closedTotal = wonCount + lostCount;
  return {
    wonRevenueCents,
    wonCount,
    lostCount,
    winRatePct:
      closedTotal > 0 ? roundOneDecimal((wonCount / closedTotal) * 100) : null,
    avgDealSizeCents:
      wonCount > 0 ? Math.round(wonRevenueCents / wonCount) : null,
    avgSalesCycleDays:
      wonCount > 0
        ? roundOneDecimal(salesCycleMsTotal / wonCount / DAY_MS)
        : null,
  };
}

function buildSparklines(
  dealRows: readonly ScopedDealMetricRow[],
  openTaskDueDates: ReadonlyArray<{ dueAt: Date }>,
  periodStart: Date,
  now: Date,
  bucketCount: number,
) {
  const startMs = periodStart.getTime();
  const endMs = now.getTime();
  const spanMs = Math.max(endMs - startMs, DAY_MS);
  const stepMs = spanMs / bucketCount;

  const openPipeline: number[] = [];
  const weightedForecast: number[] = [];
  const winRate: Array<number | null> = [];
  const needsAttention: number[] = [];

  for (let i = 0; i < bucketCount; i++) {
    const bucketStart = startMs + i * stepMs;
    const bucketEnd = i === bucketCount - 1 ? endMs : startMs + (i + 1) * stepMs;

    let openTotal = 0;
    let weightedTotal = 0;
    let wonInBucket = 0;
    let closedInBucket = 0;
    let staleAtBucket = 0;

    const bucketStaleCutoff = bucketEnd - STALE_DEAL_DAYS * DAY_MS;

    for (const deal of dealRows) {
      const createdMs = deal.createdAt.getTime();
      const closedMs = deal.closedAt ? deal.closedAt.getTime() : null;

      const wasOpenAtBucketEnd =
        createdMs <= bucketEnd && (closedMs === null || closedMs > bucketEnd);

      if (wasOpenAtBucketEnd) {
        openTotal += deal.valueCents;
        weightedTotal += Math.round((deal.valueCents * deal.probability) / 100);
        if (deal.stageEnteredAt.getTime() < bucketStaleCutoff) {
          staleAtBucket += 1;
        }
      }

      if (
        closedMs !== null &&
        closedMs >= bucketStart &&
        (i === bucketCount - 1 ? closedMs <= bucketEnd : closedMs < bucketEnd)
      ) {
        if (deal.status === "won") {
          wonInBucket += 1;
          closedInBucket += 1;
        } else if (deal.status === "lost") {
          closedInBucket += 1;
        }
      }
    }

    let overdueAtBucket = 0;
    for (const task of openTaskDueDates) {
      if (task.dueAt.getTime() < bucketEnd) {
        overdueAtBucket += 1;
      }
    }

    openPipeline.push(openTotal);
    weightedForecast.push(weightedTotal);
    winRate.push(
      closedInBucket > 0
        ? roundOneDecimal((wonInBucket / closedInBucket) * 100)
        : null,
    );
    needsAttention.push(overdueAtBucket + staleAtBucket);
  }

  return {
    openPipeline,
    weightedForecast,
    winRate,
    needsAttention,
  };
}

function formatFullName(first: string | null, last: string | null): string | null {
  if (!first) return null;
  const full = `${first} ${last ?? ""}`.trim();
  return full || null;
}

function toRecentActivityDto(row: RecentActivityRawRow): RecentActivityDto {
  let parentType: ActivityParentType | null = null;
  let parentId: string | null = null;
  let parentLabel: string | null = null;

  if (row.companyId) {
    parentType = "company";
    parentId = row.companyId;
    parentLabel = row.companyName;
  } else if (row.contactId) {
    parentType = "contact";
    parentId = row.contactId;
    parentLabel = formatFullName(row.contactFirstName, row.contactLastName);
  } else if (row.leadId) {
    parentType = "lead";
    parentId = row.leadId;
    parentLabel = formatFullName(row.leadFirstName, row.leadLastName);
  } else if (row.dealId) {
    parentType = "deal";
    parentId = row.dealId;
    parentLabel = row.dealTitle;
  }

  return {
    id: row.id,
    activityType: row.activityType,
    subject: row.subject,
    occurredAt: row.occurredAt.toISOString(),
    actorUserId: row.actorUserId,
    actorName: row.actorName,
    parentType,
    parentId,
    parentLabel,
  };
}

export async function getDashboardForActor(
  actor: TenantActor,
  query: DashboardQueryInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<DashboardDto> {
  const { periodStart, previousStart, bucketCount } = resolveRangeWindow(
    query.range,
    now,
  );
  const staleCutoff = new Date(now.getTime() - STALE_DEAL_DAYS * DAY_MS);

  const [defaultCurrency, scopedCurrencies] = await Promise.all([
    getTenantDefaultCurrency(db, actor.tenantId),
    listScopedDealCurrencies(db, actor),
  ]);

  const currencySet = new Set<string>([defaultCurrency, ...scopedCurrencies]);
  const availableCurrencies = [...currencySet].sort((a, b) => {
    if (a === defaultCurrency) return -1;
    if (b === defaultCurrency) return 1;
    return a.localeCompare(b);
  });

  const activeCurrency = query.currency ?? defaultCurrency;

  const [
    entityCounts,
    currencyDeals,
    openTaskDueDates,
    currentLeadsCount,
    previousLeadsCount,
    stageRows,
    overdueTaskRows,
    staleDealRows,
    closingSoonDealRows,
    unassignedLeadRows,
    keyAccountRows,
    recentActivityRows,
  ] = await Promise.all([
    getEntityCounts(db, actor, now, staleCutoff),
    listScopedDealsForCurrencyMetrics(db, actor, activeCurrency),
    listOpenTaskDueDates(db, actor),
    countLeadsCreatedInWindow(db, actor, periodStart, now, true),
    countLeadsCreatedInWindow(db, actor, previousStart, periodStart, false),
    getActivePipelineStagesWithDeals(db, actor, activeCurrency, now, staleCutoff),
    listOverdueTasksTriage(db, actor, now, 8),
    listStaleDealsTriage(db, actor, now, staleCutoff, 8),
    listClosingSoonInactiveDealsTriage(db, actor, now, 6),
    listUnassignedOpenLeadsTriage(db, actor, 6),
    listKeyAccountDeals(db, actor, activeCurrency, 6),
    listRecentActivitiesForDashboard(db, actor, 8),
  ]);

  let openPipelineCents = 0;
  let totalOpenDeals = 0;
  let weightedForecastCents = 0;
  for (const deal of currencyDeals) {
    if (deal.status === "open" && !deal.isWon && !deal.isLost) {
      openPipelineCents += deal.valueCents;
      totalOpenDeals += 1;
      weightedForecastCents += Math.round(
        (deal.valueCents * deal.probability) / 100,
      );
    }
  }

  const todayStr = now.toISOString().slice(0, 10);
  const nonLostStages = stageRows.filter((s) => !s.isLost);
  const totalNonLostDeals = nonLostStages.reduce((sum, s) => sum + s.dealCount, 0);
  const conversionByStageId = new Map<string, number | null>();
  let remainingDeals = totalNonLostDeals;
  for (const stage of nonLostStages) {
    conversionByStageId.set(
      stage.stageId,
      totalNonLostDeals > 0
        ? roundOneDecimal((remainingDeals / totalNonLostDeals) * 100)
        : null,
    );
    remainingDeals -= stage.dealCount;
  }

  const overdueTasksDto = overdueTaskRows.map((row) => ({
    id: row.id,
    title: row.title,
    priority: row.priority,
    dueAt: row.dueAt.toISOString(),
    daysOverdue: Math.max(
      0,
      Math.floor((now.getTime() - row.dueAt.getTime()) / DAY_MS),
    ),
    ownerUserId: row.ownerUserId,
    ownerName: row.ownerName,
    companyId: row.companyId,
    companyName: row.companyName,
    dealId: row.dealId,
    dealTitle: row.dealTitle,
  }));

  const staleDealsDto = staleDealRows.map((row) => ({
    id: row.id,
    title: row.title,
    valueCents: row.valueCents,
    currency: row.currency,
    stageId: row.stageId,
    stageName: row.stageName,
    stageEnteredAt: row.stageEnteredAt.toISOString(),
    daysInStage: Math.max(
      0,
      Math.floor((now.getTime() - row.stageEnteredAt.getTime()) / DAY_MS),
    ),
    companyId: row.companyId,
    companyName: row.companyName,
    ownerUserId: row.ownerUserId,
    ownerName: row.ownerName,
  }));

  const triageItems: TriageItemDto[] = [];
  const seenDealIds = new Set<string>();

  for (const task of overdueTasksDto) {
    const priority: TriageItemDto["priority"] =
      task.priority === "urgent" || task.priority === "high" || task.daysOverdue >= 7
        ? "high"
        : task.priority === "medium"
          ? "medium"
          : "low";
    triageItems.push({
      id: task.id,
      kind: "task",
      title: task.title,
      subtitle: task.dealTitle ?? task.companyName ?? null,
      reason:
        task.daysOverdue > 0
          ? `Overdue by ${task.daysOverdue}d`
          : "Past due today",
      priority,
      href: `/tasks?id=${task.id}`,
      daysAge: task.daysOverdue,
      ownerName: task.ownerName,
    });
  }

  for (const deal of closingSoonDealRows) {
    seenDealIds.add(deal.id);
    const closeMs = Date.parse(`${deal.expectedCloseDate}T00:00:00.000Z`);
    const daysUntilClose = Math.max(
      0,
      Math.ceil((closeMs - now.getTime()) / DAY_MS),
    );
    triageItems.push({
      id: deal.id,
      kind: "deal",
      title: deal.title,
      subtitle: deal.companyName ?? deal.stageName,
      reason:
        daysUntilClose === 0
          ? "Closing today · no activity in 7d"
          : `Closing in ${daysUntilClose}d · no activity in 7d`,
      priority: "high",
      href: `/deals?id=${deal.id}`,
      amountCents: deal.valueCents,
      currency: deal.currency,
      daysAge: daysUntilClose,
      ownerName: deal.ownerName,
      snoozedUntil: deal.snoozedUntil ? deal.snoozedUntil.toISOString() : null,
    });
  }

  for (const deal of staleDealsDto) {
    if (seenDealIds.has(deal.id)) continue;
    seenDealIds.add(deal.id);
    triageItems.push({
      id: deal.id,
      kind: "deal",
      title: deal.title,
      subtitle: deal.companyName ?? deal.stageName,
      reason: `Stale ${deal.daysInStage}d in ${deal.stageName}`,
      priority: deal.daysInStage >= 30 ? "high" : "medium",
      href: `/deals?id=${deal.id}`,
      amountCents: deal.valueCents,
      currency: deal.currency,
      daysAge: deal.daysInStage,
      ownerName: deal.ownerName,
    });
  }

  for (const lead of unassignedLeadRows) {
    const daysAge = Math.max(
      0,
      Math.floor((now.getTime() - lead.createdAt.getTime()) / DAY_MS),
    );
    const fullName = formatFullName(lead.firstName, lead.lastName) ?? "Lead";
    triageItems.push({
      id: lead.id,
      kind: "lead",
      title: fullName,
      subtitle: lead.companyName ?? lead.email ?? null,
      reason:
        daysAge > 0
          ? `Unassigned open lead (${daysAge}d old)`
          : "Unassigned open lead",
      priority: "medium",
      href: `/leads?id=${lead.id}`,
      daysAge,
      ownerName: null,
    });
  }

  triageItems.sort((a, b) => {
    const rankDiff =
      TRIAGE_PRIORITY_RANK[a.priority] - TRIAGE_PRIORITY_RANK[b.priority];
    if (rankDiff !== 0) return rankDiff;
    return (b.daysAge ?? 0) - (a.daysAge ?? 0);
  });

  const keyAccounts = keyAccountRows.map((row) => {
    const isStale = row.stageEnteredAt.getTime() < staleCutoff.getTime();
    const isPastClose =
      row.expectedCloseDate !== null && row.expectedCloseDate < todayStr;
    return {
      dealId: row.dealId,
      title: row.title,
      companyId: row.companyId,
      companyName: row.companyName,
      stageName: row.stageName,
      stageColorHint: row.stageColorHint,
      valueCents: row.valueCents,
      currency: row.currency,
      expectedCloseDate: row.expectedCloseDate,
      health: (isStale || isPastClose ? "at_risk" : "healthy") as
        | "healthy"
        | "at_risk",
    };
  });

  const currentClosed = summarizeClosedWindow(
    currencyDeals,
    periodStart.getTime(),
    now.getTime(),
    true,
  );
  const previousClosed = summarizeClosedWindow(
    currencyDeals,
    previousStart.getTime(),
    periodStart.getTime(),
    false,
  );

  const winRatePts =
    currentClosed.winRatePct !== null && previousClosed.winRatePct !== null
      ? roundOneDecimal(currentClosed.winRatePct - previousClosed.winRatePct)
      : null;

  const sparklines = buildSparklines(
    currencyDeals,
    openTaskDueDates,
    periodStart,
    now,
    bucketCount,
  );

  return {
    range: query.range,
    dateRangeLabel: DATE_RANGE_LABELS[query.range],
    currency: activeCurrency,
    availableCurrencies,
    periodStart: periodStart.toISOString(),
    periodEnd: now.toISOString(),
    kpis: {
      openPipelineCents,
      totalOpenDeals,
      weightedForecastCents,
      wonRevenueCents: currentClosed.wonRevenueCents,
      winRatePct: currentClosed.winRatePct,
      avgDealSizeCents: currentClosed.avgDealSizeCents,
      avgSalesCycleDays: currentClosed.avgSalesCycleDays,
      overdueTasksCount: entityCounts.overdueTasksCount,
      staleDealsCount: entityCounts.staleDealsCount,
      openLeadsCount: entityCounts.openLeadsCount,
      companiesCount: entityCounts.companiesCount,
      contactsCount: entityCounts.contactsCount,
      dealsCount: entityCounts.dealsCount,
      deltas: {
        wonRevenuePct: pctDelta(
          currentClosed.wonRevenueCents,
          previousClosed.wonRevenueCents,
        ),
        winRatePts,
        newLeadsPct: pctDelta(currentLeadsCount, previousLeadsCount),
        openPipelinePct: null,
      },
      sparklines,
    },
    pipelineByStage: stageRows.map((row) => ({
      stageId: row.stageId,
      stageName: row.stageName,
      position: row.sortOrder,
      probability: row.probability,
      isWon: row.isWon,
      isLost: row.isLost,
      dealCount: row.dealCount,
      totalAmountCents: row.totalAmountCents,
      weightedAmountCents: row.weightedAmountCents,
      avgDaysInStage: row.avgDaysInStage,
      conversionPct: row.isLost
        ? null
        : (conversionByStageId.get(row.stageId) ?? null),
      atRiskCount: row.atRiskCount,
    })),
    triage: {
      items: triageItems,
      overdueTasks: overdueTasksDto,
      staleDeals: staleDealsDto,
    },
    keyAccounts,
    recentActivities: recentActivityRows.map(toRecentActivityDto),
  };
}

export async function runGlobalSearchForActor(
  actor: TenantActor,
  rawQuery: string,
  db: Database = getDb(),
): Promise<GlobalSearchDto> {
  const query = rawQuery.trim();
  if (!query) {
    return {
      query: "",
      companies: [],
      contacts: [],
      leads: [],
      deals: [],
    };
  }

  const { companyRows, contactRows, leadRows, dealRows } =
    await searchScopedEntities(db, actor, query, 5);

  return {
    query,
    companies: companyRows.map((row) => ({
      id: row.id,
      label: row.name,
      subtitle: row.domain,
      href: `/companies?id=${row.id}`,
    })),
    contacts: contactRows.map((row) => ({
      id: row.id,
      label: `${row.firstName} ${row.lastName}`.trim(),
      subtitle: row.email,
      href: `/contacts?id=${row.id}`,
    })),
    leads: leadRows.map((row) => ({
      id: row.id,
      label: `${row.firstName} ${row.lastName}`.trim(),
      subtitle: row.companyName ?? row.email,
      href: `/leads?id=${row.id}`,
    })),
    deals: dealRows.map((row) => ({
      id: row.id,
      label: row.title,
      subtitle: row.status,
      href: `/deals?id=${row.id}`,
    })),
  };
}
