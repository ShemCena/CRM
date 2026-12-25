import {
  and,
  desc,
  eq,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  companies,
  contacts,
  deals,
  memberships,
  pipelines,
  pipelineStages,
  teams,
  user,
  type DealRow,
  type DealStatus,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";
import {
  buildRecordScopeWhere,
  type RecordActor,
} from "@/modules/auth-rbac/permissions";

export const STALE_DEAL_DAYS = 14;
export const STALE_DEAL_MS = STALE_DEAL_DAYS * 24 * 60 * 60 * 1000;

export interface DealWithDetailsRow {
  deal: DealRow;
  pipelineName: string | null;
  stageName: string | null;
  stageProbability: number | null;
  companyName: string | null;
  primaryContactFirstName: string | null;
  primaryContactLastName: string | null;
  ownerName: string | null;
  teamName: string | null;
  lastActivityAt: number | Date | null;
}

export interface DealFilterParams {
  actor: RecordActor;
  pipelineId?: string;
  stageId?: string;
  status?: DealStatus;
  companyId?: string;
  ownerUserId?: string;
  teamId?: string;
  staleOnly?: boolean;
  includeDeleted?: boolean;
  externalSource?: string;
  q?: string;
  nowMs: number;
}

export interface ListDealsParams extends DealFilterParams {
  limit: number;
  cursor?: { createdAt: Date; id: string };
}

export interface CurrencyAggregateRow {
  currency: string;
  dealCount: number;
  openCount: number;
  wonCount: number;
  lostCount: number;
  staleOpenCount: number;
  openValueCents: number;
  weightedOpenValueCents: number;
  wonValueCents: number;
  lostValueCents: number;
  totalValueCents: number;
}

export function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, "\\$&");
}

function buildDealConditions(params: DealFilterParams): SQL[] {
  const conditions: SQL[] = [
    buildRecordScopeWhere(params.actor, {
      tenantId: deals.tenantId,
      ownerUserId: deals.ownerUserId,
      teamId: deals.teamId,
    }),
  ];

  if (!params.includeDeleted) {
    conditions.push(isNull(deals.deletedAt));
  }
  if (params.pipelineId) {
    conditions.push(eq(deals.pipelineId, params.pipelineId));
  }
  if (params.stageId) {
    conditions.push(eq(deals.stageId, params.stageId));
  }
  if (params.status) {
    conditions.push(eq(deals.status, params.status));
  }
  if (params.companyId) {
    conditions.push(eq(deals.companyId, params.companyId));
  }
  if (params.ownerUserId) {
    conditions.push(eq(deals.ownerUserId, params.ownerUserId));
  }
  if (params.teamId) {
    conditions.push(eq(deals.teamId, params.teamId));
  }
  if (params.externalSource) {
    conditions.push(eq(deals.externalSource, params.externalSource));
  }
  if (params.staleOnly) {
    const staleCutoff = new Date(params.nowMs - STALE_DEAL_MS);
    conditions.push(eq(deals.status, "open"));
    conditions.push(lt(deals.stageEnteredAt, staleCutoff));
  }
  if (params.q) {
    const pattern = `%${escapeLikePattern(params.q.toLowerCase())}%`;
    conditions.push(
      sql`(lower(${deals.title}) LIKE ${pattern} ESCAPE '\\' OR lower(coalesce(${companies.name}, '')) LIKE ${pattern} ESCAPE '\\')`,
    );
  }
  return conditions;
}

function baseDealSelect(executor: DbExecutor) {
  return executor
    .select({
      deal: deals,
      pipelineName: pipelines.name,
      stageName: pipelineStages.name,
      stageProbability: pipelineStages.probability,
      companyName: companies.name,
      primaryContactFirstName: contacts.firstName,
      primaryContactLastName: contacts.lastName,
      ownerName: user.name,
      teamName: teams.name,
      lastActivityAt: sql<number | null>`(
        SELECT max(a.occurred_at)
        FROM activities a
        WHERE a.tenant_id = ${deals.tenantId}
          AND a.deal_id = ${deals.id}
      )`,
    })
    .from(deals)
    .leftJoin(
      pipelines,
      and(
        eq(deals.tenantId, pipelines.tenantId),
        eq(deals.pipelineId, pipelines.id),
      ),
    )
    .leftJoin(
      pipelineStages,
      and(
        eq(deals.tenantId, pipelineStages.tenantId),
        eq(deals.pipelineId, pipelineStages.pipelineId),
        eq(deals.stageId, pipelineStages.id),
      ),
    )
    .leftJoin(
      companies,
      and(
        eq(deals.tenantId, companies.tenantId),
        eq(deals.companyId, companies.id),
        isNull(companies.deletedAt),
      ),
    )
    .leftJoin(
      contacts,
      and(
        eq(deals.tenantId, contacts.tenantId),
        eq(deals.primaryContactId, contacts.id),
        isNull(contacts.deletedAt),
      ),
    )
    .leftJoin(user, eq(deals.ownerUserId, user.id))
    .leftJoin(
      teams,
      and(eq(deals.tenantId, teams.tenantId), eq(deals.teamId, teams.id)),
    );
}

export async function listDeals(
  executor: DbExecutor,
  params: ListDealsParams,
): Promise<DealWithDetailsRow[]> {
  const conditions = buildDealConditions(params);
  if (params.cursor) {
    const cursorClause = or(
      lt(deals.createdAt, params.cursor.createdAt),
      and(
        eq(deals.createdAt, params.cursor.createdAt),
        lt(deals.id, params.cursor.id),
      ),
    );
    if (cursorClause) {
      conditions.push(cursorClause);
    }
  }

  return baseDealSelect(executor)
    .where(and(...conditions))
    .orderBy(desc(deals.createdAt), desc(deals.id))
    .limit(params.limit + 1);
}

export async function findDealWithDetailsById(
  executor: DbExecutor,
  actor: RecordActor,
  dealId: string,
  options?: { includeDeleted?: boolean },
): Promise<DealWithDetailsRow | null> {
  const conditions: SQL[] = [
    buildRecordScopeWhere(actor, {
      tenantId: deals.tenantId,
      ownerUserId: deals.ownerUserId,
      teamId: deals.teamId,
    }),
    eq(deals.id, dealId),
  ];
  if (!options?.includeDeleted) {
    conditions.push(isNull(deals.deletedAt));
  }

  const [row] = await baseDealSelect(executor)
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function findRawDealById(
  executor: DbExecutor,
  actor: RecordActor,
  dealId: string,
  options?: { includeDeleted?: boolean },
): Promise<DealRow | null> {
  const conditions: SQL[] = [
    buildRecordScopeWhere(actor, {
      tenantId: deals.tenantId,
      ownerUserId: deals.ownerUserId,
      teamId: deals.teamId,
    }),
    eq(deals.id, dealId),
  ];
  if (!options?.includeDeleted) {
    conditions.push(isNull(deals.deletedAt));
  }

  const [row] = await executor
    .select()
    .from(deals)
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function findActiveMemberInTenant(
  executor: DbExecutor,
  tenantId: string,
  userId: string,
): Promise<{ userId: string; teamId: string | null } | null> {
  const [row] = await executor
    .select({ userId: memberships.userId, teamId: memberships.teamId })
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.userId, userId),
        eq(memberships.status, "ACTIVE"),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findTeamInTenant(
  executor: DbExecutor,
  tenantId: string,
  teamId: string,
): Promise<{ id: string } | null> {
  const [row] = await executor
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.tenantId, tenantId), eq(teams.id, teamId)))
    .limit(1);
  return row ?? null;
}

export async function findScopedCompanyById(
  executor: DbExecutor,
  actor: RecordActor,
  companyId: string,
): Promise<{ id: string } | null> {
  const [row] = await executor
    .select({ id: companies.id })
    .from(companies)
    .where(
      and(
        buildRecordScopeWhere(actor, {
          tenantId: companies.tenantId,
          ownerUserId: companies.ownerUserId,
          teamId: companies.teamId,
        }),
        eq(companies.id, companyId),
        isNull(companies.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findScopedContactById(
  executor: DbExecutor,
  actor: RecordActor,
  contactId: string,
): Promise<{ id: string } | null> {
  const [row] = await executor
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        buildRecordScopeWhere(actor, {
          tenantId: contacts.tenantId,
          ownerUserId: contacts.ownerUserId,
          teamId: contacts.teamId,
        }),
        eq(contacts.id, contactId),
        isNull(contacts.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function getNextStagePosition(
  executor: DbExecutor,
  tenantId: string,
  pipelineId: string,
  stageId: string,
): Promise<number> {
  const [row] = await executor
    .select({ maxPos: sql<number | null>`max(${deals.position})` })
    .from(deals)
    .where(
      and(
        eq(deals.tenantId, tenantId),
        eq(deals.pipelineId, pipelineId),
        eq(deals.stageId, stageId),
        isNull(deals.deletedAt),
      ),
    );
  return row?.maxPos == null ? 0 : Number(row.maxPos) + 1;
}

export async function insertDeal(
  executor: DbExecutor,
  input: {
    tenantId: string;
    pipelineId: string;
    stageId: string;
    companyId: string | null;
    primaryContactId: string | null;
    title: string;
    valueCents: number;
    currency: string;
    status: DealStatus;
    position: number;
    expectedCloseDate: string | null;
    stageEnteredAt: Date;
    closedAt: Date | null;
    lostReason: string | null;
    ownerUserId: string | null;
    teamId: string | null;
    customFields: Record<string, unknown>;
    externalSource: string | null;
    externalId: string | null;
    createdByUserId: string;
  },
): Promise<DealRow> {
  const [row] = await executor.insert(deals).values(input).returning();
  if (!row) {
    throw new Error("Failed to insert deal");
  }
  return row;
}

export async function updateDealRow(
  executor: DbExecutor,
  tenantId: string,
  dealId: string,
  patch: Partial<{
    stageId: string;
    companyId: string | null;
    primaryContactId: string | null;
    title: string;
    valueCents: number;
    currency: string;
    status: DealStatus;
    position: number;
    expectedCloseDate: string | null;
    snoozedUntil: Date | null;
    stageEnteredAt: Date;
    closedAt: Date | null;
    lostReason: string | null;
    ownerUserId: string | null;
    teamId: string | null;
    customFields: Record<string, unknown>;
    externalSource: string | null;
    externalId: string | null;
    deletedAt: Date | null;
    deletedByUserId: string | null;
  }>,
): Promise<DealRow | null> {
  const [row] = await executor
    .update(deals)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(deals.tenantId, tenantId), eq(deals.id, dealId)))
    .returning();
  return row ?? null;
}

export async function summarizeDealsByCurrency(
  executor: DbExecutor,
  params: DealFilterParams,
): Promise<CurrencyAggregateRow[]> {
  const conditions = buildDealConditions({ ...params, includeDeleted: false });
  const staleCutoffMs = params.nowMs - STALE_DEAL_MS;

  const rows = await executor
    .select({
      currency: deals.currency,
      dealCount: sql<number>`count(*)`,
      openCount: sql<number>`sum(case when ${deals.status} = 'open' then 1 else 0 end)`,
      wonCount: sql<number>`sum(case when ${deals.status} = 'won' then 1 else 0 end)`,
      lostCount: sql<number>`sum(case when ${deals.status} = 'lost' then 1 else 0 end)`,
      staleOpenCount: sql<number>`sum(case when ${deals.status} = 'open' and ${deals.stageEnteredAt} < ${staleCutoffMs} then 1 else 0 end)`,
      openValueCents: sql<number>`sum(case when ${deals.status} = 'open' then ${deals.valueCents} else 0 end)`,
      weightedOpenValueCents: sql<number>`round(sum(case when ${deals.status} = 'open' then (${deals.valueCents} * coalesce(${pipelineStages.probability}, 0)) / 100.0 else 0 end))`,
      wonValueCents: sql<number>`sum(case when ${deals.status} = 'won' then ${deals.valueCents} else 0 end)`,
      lostValueCents: sql<number>`sum(case when ${deals.status} = 'lost' then ${deals.valueCents} else 0 end)`,
      totalValueCents: sql<number>`sum(${deals.valueCents})`,
    })
    .from(deals)
    .leftJoin(
      pipelineStages,
      and(
        eq(deals.tenantId, pipelineStages.tenantId),
        eq(deals.pipelineId, pipelineStages.pipelineId),
        eq(deals.stageId, pipelineStages.id),
      ),
    )
    .where(and(...conditions))
    .groupBy(deals.currency)
    .orderBy(sql`${deals.currency} ASC`);

  return rows.map((r) => ({
    currency: r.currency.trim(),
    dealCount: Number(r.dealCount ?? 0),
    openCount: Number(r.openCount ?? 0),
    wonCount: Number(r.wonCount ?? 0),
    lostCount: Number(r.lostCount ?? 0),
    staleOpenCount: Number(r.staleOpenCount ?? 0),
    openValueCents: Number(r.openValueCents ?? 0),
    weightedOpenValueCents: Number(r.weightedOpenValueCents ?? 0),
    wonValueCents: Number(r.wonValueCents ?? 0),
    lostValueCents: Number(r.lostValueCents ?? 0),
    totalValueCents: Number(r.totalValueCents ?? 0),
  }));
}
