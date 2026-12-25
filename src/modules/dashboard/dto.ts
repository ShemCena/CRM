import { z } from "zod";
import type { ActivityType, TaskPriority } from "@/db/schema/enums";
import type { ActivityParentType } from "@/modules/activities/dto";

export const dashboardRangeValues = ["7d", "30d", "90d", "qtd"] as const;
export type DashboardRange = (typeof dashboardRangeValues)[number];

export const dashboardQuerySchema = z.strictObject({
  range: z.enum(dashboardRangeValues).default("30d"),
  currency: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO 4217 code"))
    .optional(),
});

export type DashboardQueryInput = z.infer<typeof dashboardQuerySchema>;

export const searchQuerySchema = z.strictObject({
  q: z.string().trim().max(120).default(""),
});

export type SearchQueryInput = z.infer<typeof searchQuerySchema>;

export interface DashboardDeltasDto {
  wonRevenuePct: number | null;
  winRatePts: number | null;
  newLeadsPct: number | null;
  openPipelinePct: number | null;
}

export interface DashboardSparklinesDto {
  openPipeline: number[];
  weightedForecast: number[];
  winRate: Array<number | null>;
  needsAttention: number[];
}

export interface DashboardKpisDto {
  openPipelineCents: number;
  totalOpenDeals: number;
  weightedForecastCents: number;
  wonRevenueCents: number;
  winRatePct: number | null;
  avgDealSizeCents: number | null;
  avgSalesCycleDays: number | null;
  overdueTasksCount: number;
  staleDealsCount: number;
  openLeadsCount: number;
  companiesCount: number;
  contactsCount: number;
  dealsCount: number;
  deltas: DashboardDeltasDto;
  sparklines: DashboardSparklinesDto;
}

export interface PipelineStageSummaryDto {
  stageId: string;
  stageName: string;
  position: number;
  probability: number;
  isWon: boolean;
  isLost: boolean;
  dealCount: number;
  totalAmountCents: number;
  weightedAmountCents: number;
  avgDaysInStage: number | null;
  conversionPct: number | null;
  atRiskCount: number;
}

export interface TriageItemDto {
  id: string;
  kind: "task" | "deal" | "lead";
  title: string;
  subtitle: string | null;
  reason: string;
  priority: "high" | "medium" | "low";
  href: string;
  amountCents?: number;
  currency?: string;
  daysAge?: number;
  ownerName?: string | null;
  snoozedUntil?: string | null;
}

export interface KeyAccountDto {
  dealId: string;
  title: string;
  companyId: string | null;
  companyName: string | null;
  stageName: string;
  stageColorHint: string;
  valueCents: number;
  currency: string;
  expectedCloseDate: string | null;
  health: "healthy" | "at_risk";
}

export interface OverdueTaskTriageDto {
  id: string;
  title: string;
  priority: TaskPriority;
  dueAt: string;
  daysOverdue: number;
  ownerUserId: string | null;
  ownerName: string | null;
  companyId: string | null;
  companyName: string | null;
  dealId: string | null;
  dealTitle: string | null;
}

export interface StaleDealTriageDto {
  id: string;
  title: string;
  valueCents: number;
  currency: string;
  stageId: string;
  stageName: string;
  stageEnteredAt: string;
  daysInStage: number;
  companyId: string | null;
  companyName: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
}

export interface RecentActivityDto {
  id: string;
  activityType: ActivityType;
  subject: string;
  occurredAt: string;
  actorUserId: string | null;
  actorName: string | null;
  parentType: ActivityParentType | null;
  parentId: string | null;
  parentLabel: string | null;
}

export interface DashboardDto {
  range: DashboardRange;
  dateRangeLabel: string;
  currency: string;
  availableCurrencies: string[];
  periodStart: string;
  periodEnd: string;
  kpis: DashboardKpisDto;
  pipelineByStage: PipelineStageSummaryDto[];
  triage: {
    items: TriageItemDto[];
    overdueTasks: OverdueTaskTriageDto[];
    staleDeals: StaleDealTriageDto[];
  };
  keyAccounts: KeyAccountDto[];
  recentActivities: RecentActivityDto[];
}

export interface SearchHitDto {
  id: string;
  label: string;
  subtitle: string | null;
  href: string;
}

export interface GlobalSearchDto {
  query: string;
  companies: SearchHitDto[];
  contacts: SearchHitDto[];
  leads: SearchHitDto[];
  deals: SearchHitDto[];
}
