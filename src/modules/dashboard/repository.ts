import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  activities,
  companies,
  contacts,
  deals,
  leads,
  pipelineStages,
  pipelines,
  tasks,
  tenants,
  user,
  type ActivityType,
  type DealStatus,
  type TaskPriority,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";
import {
  buildRecordScopeWhere,
  type RecordActor,
} from "@/modules/auth-rbac/permissions";

const OPEN_LEAD_STATUSES = ["new", "working", "qualified"] as const;

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function dealScope(actor: RecordActor) {
  return and(
    isNull(deals.deletedAt),
    buildRecordScopeWhere(actor, {
      tenantId: deals.tenantId,
      ownerUserId: deals.ownerUserId,
      teamId: deals.teamId,
    }),
  )!;
}

function companyScope(actor: RecordActor) {
  return and(
    isNull(companies.deletedAt),
    buildRecordScopeWhere(actor, {
      tenantId: companies.tenantId,
      ownerUserId: companies.ownerUserId,
      teamId: companies.teamId,
    }),
  )!;
}

function contactScope(actor: RecordActor) {
  return and(
    isNull(contacts.deletedAt),
    buildRecordScopeWhere(actor, {
      tenantId: contacts.tenantId,
      ownerUserId: contacts.ownerUserId,
      teamId: contacts.teamId,
    }),
  )!;
}

function leadScope(actor: RecordActor) {
  return and(
    isNull(leads.deletedAt),
    buildRecordScopeWhere(actor, {
      tenantId: leads.tenantId,
      ownerUserId: leads.ownerUserId,
      teamId: leads.teamId,
    }),
  )!;
}

function taskScope(actor: RecordActor) {
  return buildRecordScopeWhere(actor, {
    tenantId: tasks.tenantId,
    ownerUserId: tasks.ownerUserId,
    teamId: tasks.teamId,
  });
}

function activityScope(actor: RecordActor) {
  return buildRecordScopeWhere(actor, {
    tenantId: activities.tenantId,
    ownerUserId: activities.actorUserId,
    teamId: activities.teamId,
  });
}

export async function getTenantDefaultCurrency(
  executor: DbExecutor,
  tenantId: string,
): Promise<string> {
  const [row] = await executor
    .select({ defaultCurrency: tenants.defaultCurrency })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return row?.defaultCurrency ?? "USD";
}

export async function listScopedDealCurrencies(
  executor: DbExecutor,
  actor: RecordActor,
): Promise<string[]> {
  const rows = await executor
    .selectDistinct({ currency: deals.currency })
    .from(deals)
    .where(dealScope(actor));
  return rows.map((r) => r.currency);
}

export async function getEntityCounts(
  executor: DbExecutor,
  actor: RecordActor,
  now: Date,
  staleCutoff: Date,
): Promise<{
  companiesCount: number;
  contactsCount: number;
  dealsCount: number;
  openLeadsCount: number;
  overdueTasksCount: number;
  staleDealsCount: number;
}> {
  const [
    [companiesAgg],
    [contactsAgg],
    [dealsAgg],
    [openLeadsAgg],
    [overdueTasksAgg],
    [staleDealsAgg],
  ] = await Promise.all([
    executor.select({ total: count() }).from(companies).where(companyScope(actor)),
    executor.select({ total: count() }).from(contacts).where(contactScope(actor)),
    executor.select({ total: count() }).from(deals).where(dealScope(actor)),
    executor
      .select({ total: count() })
      .from(leads)
      .where(and(leadScope(actor), inArray(leads.status, [...OPEN_LEAD_STATUSES]))),
    executor
      .select({ total: count() })
      .from(tasks)
      .where(
        and(
          taskScope(actor),
          eq(tasks.status, "open"),
          isNotNull(tasks.dueAt),
          lt(tasks.dueAt, now),
          or(isNull(tasks.snoozedUntil), lte(tasks.snoozedUntil, now)),
        ),
      ),
    executor
      .select({ total: count() })
      .from(deals)
      .innerJoin(
        pipelineStages,
        and(
          eq(pipelineStages.tenantId, deals.tenantId),
          eq(pipelineStages.pipelineId, deals.pipelineId),
          eq(pipelineStages.id, deals.stageId),
        ),
      )
      .where(
        and(
          dealScope(actor),
          eq(deals.status, "open"),
          eq(pipelineStages.isWon, false),
          eq(pipelineStages.isLost, false),
          lt(deals.stageEnteredAt, staleCutoff),
          or(isNull(deals.snoozedUntil), lte(deals.snoozedUntil, now)),
        ),
      ),
  ]);

  return {
    companiesCount: Number(companiesAgg?.total ?? 0),
    contactsCount: Number(contactsAgg?.total ?? 0),
    dealsCount: Number(dealsAgg?.total ?? 0),
    openLeadsCount: Number(openLeadsAgg?.total ?? 0),
    overdueTasksCount: Number(overdueTasksAgg?.total ?? 0),
    staleDealsCount: Number(staleDealsAgg?.total ?? 0),
  };
}

export interface ScopedDealMetricRow {
  id: string;
  valueCents: number;
  currency: string;
  status: DealStatus;
  isWon: boolean;
  isLost: boolean;
  probability: number;
  stageEnteredAt: Date;
  createdAt: Date;
  closedAt: Date | null;
}

export async function listScopedDealsForCurrencyMetrics(
  executor: DbExecutor,
  actor: RecordActor,
  currency: string,
): Promise<ScopedDealMetricRow[]> {
  const rows = await executor
    .select({
      id: deals.id,
      valueCents: deals.valueCents,
      currency: deals.currency,
      status: deals.status,
      isWon: pipelineStages.isWon,
      isLost: pipelineStages.isLost,
      probability: pipelineStages.probability,
      stageEnteredAt: deals.stageEnteredAt,
      createdAt: deals.createdAt,
      closedAt: deals.closedAt,
    })
    .from(deals)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.tenantId, deals.tenantId),
        eq(pipelineStages.pipelineId, deals.pipelineId),
        eq(pipelineStages.id, deals.stageId),
      ),
    )
    .where(and(dealScope(actor), eq(deals.currency, currency)));

  return rows.map((row) => ({
    ...row,
    isWon: Boolean(row.isWon),
    isLost: Boolean(row.isLost),
  }));
}

export async function listOpenTaskDueDates(
  executor: DbExecutor,
  actor: RecordActor,
): Promise<Array<{ dueAt: Date }>> {
  const rows = await executor
    .select({ dueAt: tasks.dueAt })
    .from(tasks)
    .where(
      and(
        taskScope(actor),
        eq(tasks.status, "open"),
        isNotNull(tasks.dueAt),
      ),
    );
  return rows.filter((r): r is { dueAt: Date } => r.dueAt !== null);
}

export async function countLeadsCreatedInWindow(
  executor: DbExecutor,
  actor: RecordActor,
  start: Date,
  end: Date,
  includeEnd: boolean,
): Promise<number> {
  const upper = includeEnd
    ? lte(leads.createdAt, end)
    : lt(leads.createdAt, end);
  const [row] = await executor
    .select({ total: count() })
    .from(leads)
    .where(and(leadScope(actor), gte(leads.createdAt, start), upper));
  return Number(row?.total ?? 0);
}

export interface PipelineStageRawRow {
  stageId: string;
  stageName: string;
  sortOrder: number;
  probability: number;
  isWon: boolean;
  isLost: boolean;
  dealCount: number;
  totalAmountCents: number;
  weightedAmountCents: number;
  avgDaysInStage: number | null;
  atRiskCount: number;
}

export async function getActivePipelineStagesWithDeals(
  executor: DbExecutor,
  actor: RecordActor,
  currency: string,
  now: Date,
  staleCutoff: Date,
): Promise<PipelineStageRawRow[]> {
  const [pipeline] = await executor
    .select({ id: pipelines.id })
    .from(pipelines)
    .where(and(eq(pipelines.tenantId, actor.tenantId), isNull(pipelines.archivedAt)))
    .orderBy(desc(pipelines.isDefault), asc(pipelines.createdAt), asc(pipelines.id))
    .limit(1);

  if (!pipeline) {
    return [];
  }

  const nowMs = now.getTime();
  const staleCutoffMs = staleCutoff.getTime();
  const todayStr = now.toISOString().slice(0, 10);

  const rows = await executor
    .select({
      stageId: pipelineStages.id,
      stageName: pipelineStages.name,
      sortOrder: pipelineStages.sortOrder,
      probability: pipelineStages.probability,
      isWon: pipelineStages.isWon,
      isLost: pipelineStages.isLost,
      dealCount: sql<number>`count(${deals.id})`,
      totalAmountCents: sql<number>`coalesce(sum(${deals.valueCents}), 0)`,
      weightedAmountCents: sql<number>`coalesce(sum(case when ${pipelineStages.isWon} = 0 and ${pipelineStages.isLost} = 0 and ${deals.status} = 'open' then round(${deals.valueCents} * ${pipelineStages.probability} / 100.0) else 0 end), 0)`,
      avgDaysInStage: sql<number | null>`avg(case when ${deals.id} is not null then max(0.0, (${nowMs} - ${deals.stageEnteredAt}) / 86400000.0) else null end)`,
      atRiskCount: sql<number>`coalesce(sum(case when ${pipelineStages.isWon} = 0 and ${pipelineStages.isLost} = 0 and ${deals.status} = 'open' and (${deals.stageEnteredAt} < ${staleCutoffMs} or (${deals.expectedCloseDate} is not null and ${deals.expectedCloseDate} < ${todayStr})) then 1 else 0 end), 0)`,
    })
    .from(pipelineStages)
    .leftJoin(
      deals,
      and(
        eq(deals.tenantId, pipelineStages.tenantId),
        eq(deals.pipelineId, pipelineStages.pipelineId),
        eq(deals.stageId, pipelineStages.id),
        eq(deals.currency, currency),
        dealScope(actor),
      ),
    )
    .where(
      and(
        eq(pipelineStages.tenantId, actor.tenantId),
        eq(pipelineStages.pipelineId, pipeline.id),
      ),
    )
    .groupBy(
      pipelineStages.id,
      pipelineStages.name,
      pipelineStages.sortOrder,
      pipelineStages.probability,
      pipelineStages.isWon,
      pipelineStages.isLost,
    )
    .orderBy(asc(pipelineStages.sortOrder), asc(pipelineStages.id));

  return rows.map((row) => ({
    stageId: row.stageId,
    stageName: row.stageName,
    sortOrder: row.sortOrder,
    probability: row.probability,
    isWon: Boolean(row.isWon),
    isLost: Boolean(row.isLost),
    dealCount: Number(row.dealCount ?? 0),
    totalAmountCents: Number(row.totalAmountCents ?? 0),
    weightedAmountCents: Number(row.weightedAmountCents ?? 0),
    avgDaysInStage:
      row.avgDaysInStage === null || row.avgDaysInStage === undefined
        ? null
        : Math.round(Number(row.avgDaysInStage) * 10) / 10,
    atRiskCount: Number(row.atRiskCount ?? 0),
  }));
}

export interface OverdueTaskRawRow {
  id: string;
  title: string;
  priority: TaskPriority;
  dueAt: Date;
  ownerUserId: string | null;
  ownerName: string | null;
  companyId: string | null;
  companyName: string | null;
  dealId: string | null;
  dealTitle: string | null;
}

export async function listOverdueTasksTriage(
  executor: DbExecutor,
  actor: RecordActor,
  now: Date,
  limit = 8,
): Promise<OverdueTaskRawRow[]> {
  const rows = await executor
    .select({
      id: tasks.id,
      title: tasks.title,
      priority: tasks.priority,
      dueAt: tasks.dueAt,
      ownerUserId: tasks.ownerUserId,
      ownerName: user.name,
      companyId: tasks.companyId,
      companyName: companies.name,
      dealId: tasks.dealId,
      dealTitle: deals.title,
    })
    .from(tasks)
    .leftJoin(user, eq(tasks.ownerUserId, user.id))
    .leftJoin(
      companies,
      and(
        eq(companies.tenantId, tasks.tenantId),
        eq(companies.id, tasks.companyId),
        isNull(companies.deletedAt),
      ),
    )
    .leftJoin(
      deals,
      and(
        eq(deals.tenantId, tasks.tenantId),
        eq(deals.id, tasks.dealId),
        isNull(deals.deletedAt),
      ),
    )
    .where(
      and(
        taskScope(actor),
        eq(tasks.status, "open"),
        isNotNull(tasks.dueAt),
        lt(tasks.dueAt, now),
        or(isNull(tasks.snoozedUntil), lte(tasks.snoozedUntil, now)),
      ),
    )
    .orderBy(asc(tasks.dueAt), asc(tasks.id))
    .limit(limit);

  return rows.filter(
    (row): row is OverdueTaskRawRow => row.dueAt !== null,
  );
}

export interface StaleDealRawRow {
  id: string;
  title: string;
  valueCents: number;
  currency: string;
  stageId: string;
  stageName: string;
  stageEnteredAt: Date;
  companyId: string | null;
  companyName: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
}

export async function listStaleDealsTriage(
  executor: DbExecutor,
  actor: RecordActor,
  now: Date,
  staleCutoff: Date,
  limit = 8,
): Promise<StaleDealRawRow[]> {
  return executor
    .select({
      id: deals.id,
      title: deals.title,
      valueCents: deals.valueCents,
      currency: deals.currency,
      stageId: deals.stageId,
      stageName: pipelineStages.name,
      stageEnteredAt: deals.stageEnteredAt,
      companyId: deals.companyId,
      companyName: companies.name,
      ownerUserId: deals.ownerUserId,
      ownerName: user.name,
    })
    .from(deals)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.tenantId, deals.tenantId),
        eq(pipelineStages.pipelineId, deals.pipelineId),
        eq(pipelineStages.id, deals.stageId),
      ),
    )
    .leftJoin(
      companies,
      and(
        eq(companies.tenantId, deals.tenantId),
        eq(companies.id, deals.companyId),
        isNull(companies.deletedAt),
      ),
    )
    .leftJoin(user, eq(deals.ownerUserId, user.id))
    .where(
      and(
        dealScope(actor),
        eq(deals.status, "open"),
        eq(pipelineStages.isWon, false),
        eq(pipelineStages.isLost, false),
        lt(deals.stageEnteredAt, staleCutoff),
        or(isNull(deals.snoozedUntil), lte(deals.snoozedUntil, now)),
      ),
    )
    .orderBy(asc(deals.stageEnteredAt), asc(deals.id))
    .limit(limit);
}

export interface ClosingSoonInactiveDealRawRow {
  id: string;
  title: string;
  valueCents: number;
  currency: string;
  stageName: string;
  expectedCloseDate: string;
  companyName: string | null;
  ownerName: string | null;
  snoozedUntil: Date | null;
}

export async function listClosingSoonInactiveDealsTriage(
  executor: DbExecutor,
  actor: RecordActor,
  now: Date,
  limit = 6,
): Promise<ClosingSoonInactiveDealRawRow[]> {
  const todayStr = now.toISOString().slice(0, 10);
  const plus14dStr = new Date(now.getTime() + 14 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const sevenDaysAgoMs = now.getTime() - 7 * 86_400_000;

  const rows = await executor
    .select({
      id: deals.id,
      title: deals.title,
      valueCents: deals.valueCents,
      currency: deals.currency,
      stageName: pipelineStages.name,
      expectedCloseDate: deals.expectedCloseDate,
      companyName: companies.name,
      ownerName: user.name,
      snoozedUntil: deals.snoozedUntil,
    })
    .from(deals)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.tenantId, deals.tenantId),
        eq(pipelineStages.pipelineId, deals.pipelineId),
        eq(pipelineStages.id, deals.stageId),
      ),
    )
    .leftJoin(
      companies,
      and(
        eq(companies.tenantId, deals.tenantId),
        eq(companies.id, deals.companyId),
        isNull(companies.deletedAt),
      ),
    )
    .leftJoin(user, eq(deals.ownerUserId, user.id))
    .where(
      and(
        dealScope(actor),
        eq(deals.status, "open"),
        eq(pipelineStages.isWon, false),
        eq(pipelineStages.isLost, false),
        isNotNull(deals.expectedCloseDate),
        gte(deals.expectedCloseDate, todayStr),
        lte(deals.expectedCloseDate, plus14dStr),
        or(isNull(deals.snoozedUntil), lte(deals.snoozedUntil, now)),
        sql`NOT EXISTS (
          SELECT 1
          FROM activities a
          WHERE a.tenant_id = ${deals.tenantId}
            AND a.deal_id = ${deals.id}
            AND a.occurred_at >= ${sevenDaysAgoMs}
        )`,
      ),
    )
    .orderBy(asc(deals.expectedCloseDate), desc(deals.valueCents), asc(deals.id))
    .limit(limit);

  return rows.filter(
    (row): row is ClosingSoonInactiveDealRawRow => row.expectedCloseDate !== null,
  );
}

export interface UnassignedLeadRawRow {
  id: string;
  firstName: string;
  lastName: string;
  companyName: string | null;
  email: string | null;
  createdAt: Date;
}

export async function listUnassignedOpenLeadsTriage(
  executor: DbExecutor,
  actor: RecordActor,
  limit = 6,
): Promise<UnassignedLeadRawRow[]> {
  return executor
    .select({
      id: leads.id,
      firstName: leads.firstName,
      lastName: leads.lastName,
      companyName: leads.companyName,
      email: leads.email,
      createdAt: leads.createdAt,
    })
    .from(leads)
    .where(
      and(
        leadScope(actor),
        inArray(leads.status, [...OPEN_LEAD_STATUSES]),
        isNull(leads.ownerUserId),
      ),
    )
    .orderBy(asc(leads.createdAt), asc(leads.id))
    .limit(limit);
}

export interface KeyAccountRawRow {
  dealId: string;
  title: string;
  companyId: string | null;
  companyName: string | null;
  stageName: string;
  stageColorHint: string;
  valueCents: number;
  currency: string;
  expectedCloseDate: string | null;
  stageEnteredAt: Date;
}

export async function listKeyAccountDeals(
  executor: DbExecutor,
  actor: RecordActor,
  currency: string,
  limit = 6,
): Promise<KeyAccountRawRow[]> {
  return executor
    .select({
      dealId: deals.id,
      title: deals.title,
      companyId: deals.companyId,
      companyName: companies.name,
      stageName: pipelineStages.name,
      stageColorHint: pipelineStages.color,
      valueCents: deals.valueCents,
      currency: deals.currency,
      expectedCloseDate: deals.expectedCloseDate,
      stageEnteredAt: deals.stageEnteredAt,
    })
    .from(deals)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.tenantId, deals.tenantId),
        eq(pipelineStages.pipelineId, deals.pipelineId),
        eq(pipelineStages.id, deals.stageId),
      ),
    )
    .leftJoin(
      companies,
      and(
        eq(companies.tenantId, deals.tenantId),
        eq(companies.id, deals.companyId),
        isNull(companies.deletedAt),
      ),
    )
    .where(
      and(
        dealScope(actor),
        eq(deals.currency, currency),
        eq(deals.status, "open"),
        eq(pipelineStages.isWon, false),
        eq(pipelineStages.isLost, false),
      ),
    )
    .orderBy(desc(deals.valueCents), desc(deals.createdAt), desc(deals.id))
    .limit(limit);
}

export interface RecentActivityRawRow {
  id: string;
  activityType: ActivityType;
  subject: string;
  occurredAt: Date;
  actorUserId: string | null;
  actorName: string | null;
  companyId: string | null;
  companyName: string | null;
  contactId: string | null;
  contactFirstName: string | null;
  contactLastName: string | null;
  leadId: string | null;
  leadFirstName: string | null;
  leadLastName: string | null;
  dealId: string | null;
  dealTitle: string | null;
}

export async function listRecentActivitiesForDashboard(
  executor: DbExecutor,
  actor: RecordActor,
  limit = 8,
): Promise<RecentActivityRawRow[]> {
  return executor
    .select({
      id: activities.id,
      activityType: activities.activityType,
      subject: activities.subject,
      occurredAt: activities.occurredAt,
      actorUserId: activities.actorUserId,
      actorName: user.name,
      companyId: activities.companyId,
      companyName: companies.name,
      contactId: activities.contactId,
      contactFirstName: contacts.firstName,
      contactLastName: contacts.lastName,
      leadId: activities.leadId,
      leadFirstName: leads.firstName,
      leadLastName: leads.lastName,
      dealId: activities.dealId,
      dealTitle: deals.title,
    })
    .from(activities)
    .leftJoin(user, eq(activities.actorUserId, user.id))
    .leftJoin(
      companies,
      and(
        eq(companies.tenantId, activities.tenantId),
        eq(companies.id, activities.companyId),
      ),
    )
    .leftJoin(
      contacts,
      and(
        eq(contacts.tenantId, activities.tenantId),
        eq(contacts.id, activities.contactId),
      ),
    )
    .leftJoin(
      leads,
      and(
        eq(leads.tenantId, activities.tenantId),
        eq(leads.id, activities.leadId),
      ),
    )
    .leftJoin(
      deals,
      and(
        eq(deals.tenantId, activities.tenantId),
        eq(deals.id, activities.dealId),
      ),
    )
    .where(activityScope(actor))
    .orderBy(desc(activities.occurredAt), desc(activities.id))
    .limit(limit);
}

export async function searchScopedEntities(
  executor: DbExecutor,
  actor: RecordActor,
  rawQuery: string,
  limitPerGroup = 5,
) {
  const escaped = escapeLikePattern(rawQuery.toLowerCase());
  const pattern = `%${escaped}%`;

  const [companyRows, contactRows, leadRows, dealRows] = await Promise.all([
    executor
      .select({
        id: companies.id,
        name: companies.name,
        domain: companies.domain,
      })
      .from(companies)
      .where(
        and(
          companyScope(actor),
          or(
            sql`lower(${companies.name}) LIKE ${pattern} ESCAPE '\\'`,
            sql`lower(coalesce(${companies.domain}, '')) LIKE ${pattern} ESCAPE '\\'`,
          ),
        ),
      )
      .orderBy(desc(companies.updatedAt), desc(companies.id))
      .limit(limitPerGroup),
    executor
      .select({
        id: contacts.id,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
      })
      .from(contacts)
      .where(
        and(
          contactScope(actor),
          or(
            sql`lower(${contacts.firstName} || ' ' || ${contacts.lastName}) LIKE ${pattern} ESCAPE '\\'`,
            sql`lower(coalesce(${contacts.email}, '')) LIKE ${pattern} ESCAPE '\\'`,
          ),
        ),
      )
      .orderBy(desc(contacts.updatedAt), desc(contacts.id))
      .limit(limitPerGroup),
    executor
      .select({
        id: leads.id,
        firstName: leads.firstName,
        lastName: leads.lastName,
        companyName: leads.companyName,
        email: leads.email,
      })
      .from(leads)
      .where(
        and(
          leadScope(actor),
          or(
            sql`lower(${leads.firstName} || ' ' || ${leads.lastName}) LIKE ${pattern} ESCAPE '\\'`,
            sql`lower(coalesce(${leads.companyName}, '')) LIKE ${pattern} ESCAPE '\\'`,
            sql`lower(coalesce(${leads.email}, '')) LIKE ${pattern} ESCAPE '\\'`,
          ),
        ),
      )
      .orderBy(desc(leads.updatedAt), desc(leads.id))
      .limit(limitPerGroup),
    executor
      .select({
        id: deals.id,
        title: deals.title,
        status: deals.status,
      })
      .from(deals)
      .where(
        and(
          dealScope(actor),
          sql`lower(${deals.title}) LIKE ${pattern} ESCAPE '\\'`,
        ),
      )
      .orderBy(desc(deals.updatedAt), desc(deals.id))
      .limit(limitPerGroup),
  ]);

  return { companyRows, contactRows, leadRows, dealRows };
}
