import {
  and,
  asc,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  companies,
  idempotencyKeys,
  leads,
  pipelines,
  teams,
  user,
  type CompanyRow,
  type IdempotencyKeyRow,
  type LeadRow,
  type LeadStatus,
  type PipelineRow,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";
import {
  buildRecordScopeWhere,
  type RecordActor,
} from "@/modules/auth-rbac/permissions";
import {
  escapeLikePattern,
  type ResolvedCustomFieldFilter,
} from "@/modules/companies/repository";
import type { LeadWithRelationsRow } from "./dto";

export interface ListLeadsParams {
  actor: RecordActor;
  limit: number;
  cursor?: { createdAt: Date; id: string };
  q?: string;
  status?: LeadStatus;
  source?: string;
  ownerUserId?: string;
  teamId?: string;
  includeDeleted?: boolean;
  externalSource?: string;
  cfFilters?: ResolvedCustomFieldFilter[];
}

function buildLeadSelectFields() {
  return {
    id: leads.id,
    tenantId: leads.tenantId,
    status: leads.status,
    firstName: leads.firstName,
    lastName: leads.lastName,
    email: leads.email,
    phone: leads.phone,
    companyName: leads.companyName,
    companyDomain: leads.companyDomain,
    jobTitle: leads.jobTitle,
    source: leads.source,
    estimatedValueCents: leads.estimatedValueCents,
    currency: leads.currency,
    disqualifiedReason: leads.disqualifiedReason,
    ownerUserId: leads.ownerUserId,
    ownerName: user.name,
    teamId: leads.teamId,
    teamName: teams.name,
    customFields: leads.customFields,
    externalSource: leads.externalSource,
    externalId: leads.externalId,
    convertedAt: leads.convertedAt,
    convertedByUserId: leads.convertedByUserId,
    convertedCompanyId: leads.convertedCompanyId,
    convertedContactId: leads.convertedContactId,
    convertedDealId: leads.convertedDealId,
    deletedAt: leads.deletedAt,
    createdAt: leads.createdAt,
    updatedAt: leads.updatedAt,
  };
}

function buildCustomFieldFilterConditions(
  filters: readonly ResolvedCustomFieldFilter[],
): SQL[] {
  const conditions: SQL[] = [];
  for (const filter of filters) {
    const jsonPath = `$.${filter.key}`;
    switch (filter.kind) {
      case "eq":
        conditions.push(
          sql`json_extract(${leads.customFields}, ${jsonPath}) = ${filter.value}`,
        );
        break;
      case "array_contains":
        conditions.push(
          sql`EXISTS (
            SELECT 1
            FROM json_each(${leads.customFields}, ${jsonPath})
            WHERE value = ${filter.value}
          )`,
        );
        break;
      case "currency_eq": {
        const currencyPath = `$.${filter.key}.currency`;
        conditions.push(
          sql`json_extract(${leads.customFields}, ${currencyPath}) = ${filter.currency}`,
        );
        break;
      }
      case "currency_cents_eq": {
        const centsPath = `$.${filter.key}.amountCents`;
        conditions.push(
          sql`json_extract(${leads.customFields}, ${centsPath}) = ${filter.amountCents}`,
        );
        break;
      }
    }
  }
  return conditions;
}

export function buildLeadsWhere(
  actor: RecordActor,
  options?: {
    includeDeleted?: boolean;
    q?: string;
    status?: LeadStatus;
    source?: string;
    ownerUserId?: string;
    teamId?: string;
    externalSource?: string;
    cfFilters?: ResolvedCustomFieldFilter[];
    cursor?: { createdAt: Date; id: string };
  },
): SQL {
  const conditions: SQL[] = [
    buildRecordScopeWhere(actor, {
      tenantId: leads.tenantId,
      ownerUserId: leads.ownerUserId,
      teamId: leads.teamId,
    }),
  ];

  if (!options?.includeDeleted) {
    conditions.push(isNull(leads.deletedAt));
  }
  if (options?.status) {
    conditions.push(eq(leads.status, options.status));
  }
  if (options?.source) {
    conditions.push(eq(leads.source, options.source));
  }
  if (options?.ownerUserId) {
    conditions.push(eq(leads.ownerUserId, options.ownerUserId));
  }
  if (options?.teamId) {
    conditions.push(eq(leads.teamId, options.teamId));
  }
  if (options?.externalSource) {
    conditions.push(eq(leads.externalSource, options.externalSource));
  }
  if (options?.q) {
    const escaped = escapeLikePattern(options.q.toLowerCase());
    const pattern = `%${escaped}%`;
    conditions.push(
      or(
        sql`lower(${leads.firstName}) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(${leads.lastName}) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${leads.email}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${leads.companyName}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${leads.companyDomain}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${leads.source}, '')) LIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  if (options?.cfFilters && options.cfFilters.length > 0) {
    conditions.push(...buildCustomFieldFilterConditions(options.cfFilters));
  }
  if (options?.cursor) {
    conditions.push(
      or(
        lt(leads.createdAt, options.cursor.createdAt),
        and(
          eq(leads.createdAt, options.cursor.createdAt),
          lt(leads.id, options.cursor.id),
        ),
      )!,
    );
  }

  return and(...conditions)!;
}

export async function listLeadsRows(
  executor: DbExecutor,
  params: ListLeadsParams,
): Promise<LeadWithRelationsRow[]> {
  const whereClause = buildLeadsWhere(params.actor, {
    includeDeleted: params.includeDeleted,
    q: params.q,
    status: params.status,
    source: params.source,
    ownerUserId: params.ownerUserId,
    teamId: params.teamId,
    externalSource: params.externalSource,
    cfFilters: params.cfFilters,
    cursor: params.cursor,
  });

  return executor
    .select(buildLeadSelectFields())
    .from(leads)
    .leftJoin(user, eq(leads.ownerUserId, user.id))
    .leftJoin(
      teams,
      and(eq(leads.tenantId, teams.tenantId), eq(leads.teamId, teams.id)),
    )
    .where(whereClause)
    .orderBy(desc(leads.createdAt), desc(leads.id))
    .limit(params.limit + 1);
}

export async function findLeadByIdWithRelations(
  executor: DbExecutor,
  actor: RecordActor,
  leadId: string,
  options?: { includeDeleted?: boolean },
): Promise<LeadWithRelationsRow | null> {
  const scopeWhere = buildLeadsWhere(actor, {
    includeDeleted: options?.includeDeleted,
  });
  const [row] = await executor
    .select(buildLeadSelectFields())
    .from(leads)
    .leftJoin(user, eq(leads.ownerUserId, user.id))
    .leftJoin(
      teams,
      and(eq(leads.tenantId, teams.tenantId), eq(leads.teamId, teams.id)),
    )
    .where(and(scopeWhere, eq(leads.id, leadId)))
    .limit(1);

  return row ?? null;
}

export async function findLeadRawById(
  executor: DbExecutor,
  tenantId: string,
  leadId: string,
): Promise<LeadRow | null> {
  const [row] = await executor
    .select()
    .from(leads)
    .where(and(eq(leads.tenantId, tenantId), eq(leads.id, leadId)))
    .limit(1);
  return row ?? null;
}

export async function insertLeadRow(
  executor: DbExecutor,
  values: {
    tenantId: string;
    status: LeadStatus;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    companyName: string | null;
    companyDomain: string | null;
    jobTitle: string | null;
    source: string | null;
    estimatedValueCents: number | null;
    currency: string;
    disqualifiedReason: string | null;
    ownerUserId: string | null;
    teamId: string | null;
    customFields: Record<string, unknown>;
    externalSource: string | null;
    externalId: string | null;
    createdByUserId: string;
  },
): Promise<LeadRow> {
  const [row] = await executor
    .insert(leads)
    .values({
      tenantId: values.tenantId,
      status: values.status,
      firstName: values.firstName,
      lastName: values.lastName,
      email: values.email,
      phone: values.phone,
      companyName: values.companyName,
      companyDomain: values.companyDomain,
      jobTitle: values.jobTitle,
      source: values.source,
      estimatedValueCents: values.estimatedValueCents,
      currency: values.currency,
      disqualifiedReason: values.disqualifiedReason,
      ownerUserId: values.ownerUserId,
      teamId: values.teamId,
      customFields: values.customFields,
      externalSource: values.externalSource,
      externalId: values.externalId,
      createdByUserId: values.createdByUserId,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert lead");
  }
  return row;
}

export async function updateLeadRow(
  executor: DbExecutor,
  tenantId: string,
  leadId: string,
  patch: Partial<{
    status: LeadStatus;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    companyName: string | null;
    companyDomain: string | null;
    jobTitle: string | null;
    source: string | null;
    estimatedValueCents: number | null;
    currency: string;
    disqualifiedReason: string | null;
    ownerUserId: string | null;
    teamId: string | null;
    customFields: Record<string, unknown>;
    externalSource: string | null;
    externalId: string | null;
  }>,
): Promise<LeadRow | null> {
  const [row] = await executor
    .update(leads)
    .set({
      ...patch,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(leads.tenantId, tenantId),
        eq(leads.id, leadId),
        isNull(leads.deletedAt),
        sql`${leads.status} <> 'converted'`,
      ),
    )
    .returning();
  return row ?? null;
}

export async function markLeadConvertedAtomic(
  executor: DbExecutor,
  actor: RecordActor,
  leadId: string,
  values: {
    convertedAt: Date;
    convertedByUserId: string;
    convertedCompanyId: string | null;
    convertedContactId: string;
    convertedDealId: string | null;
  },
): Promise<LeadRow | null> {
  const scopeWhere = buildRecordScopeWhere(actor, {
    tenantId: leads.tenantId,
    ownerUserId: leads.ownerUserId,
    teamId: leads.teamId,
  });

  const [row] = await executor
    .update(leads)
    .set({
      status: "converted",
      convertedAt: values.convertedAt,
      convertedByUserId: values.convertedByUserId,
      convertedCompanyId: values.convertedCompanyId,
      convertedContactId: values.convertedContactId,
      convertedDealId: values.convertedDealId,
      disqualifiedReason: null,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        scopeWhere,
        eq(leads.id, leadId),
        isNull(leads.deletedAt),
        notInArray(leads.status, ["converted", "disqualified"]),
      ),
    )
    .returning();
  return row ?? null;
}

export async function softDeleteLeadRow(
  executor: DbExecutor,
  tenantId: string,
  leadId: string,
  deletedByUserId: string,
): Promise<LeadRow | null> {
  const [row] = await executor
    .update(leads)
    .set({
      deletedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
      deletedByUserId,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(leads.tenantId, tenantId),
        eq(leads.id, leadId),
        isNull(leads.deletedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function restoreLeadRow(
  executor: DbExecutor,
  tenantId: string,
  leadId: string,
): Promise<LeadRow | null> {
  const [row] = await executor
    .update(leads)
    .set({
      deletedAt: null,
      deletedByUserId: null,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(leads.tenantId, tenantId),
        eq(leads.id, leadId),
        isNotNull(leads.deletedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function findActiveCompanyByDomain(
  executor: DbExecutor,
  tenantId: string,
  domain: string,
): Promise<CompanyRow | null> {
  const [row] = await executor
    .select()
    .from(companies)
    .where(
      and(
        eq(companies.tenantId, tenantId),
        sql`lower(${companies.domain}) = ${domain.toLowerCase()}`,
        isNull(companies.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findDefaultOrFirstActivePipeline(
  executor: DbExecutor,
  tenantId: string,
): Promise<PipelineRow | null> {
  const [row] = await executor
    .select()
    .from(pipelines)
    .where(and(eq(pipelines.tenantId, tenantId), isNull(pipelines.archivedAt)))
    .orderBy(sql`${pipelines.isDefault} DESC`, asc(pipelines.createdAt), asc(pipelines.id))
    .limit(1);
  return row ?? null;
}

export async function findIdempotencyKey(
  executor: DbExecutor,
  tenantId: string,
  operation: string,
  idempotencyKey: string,
): Promise<IdempotencyKeyRow | null> {
  const [row] = await executor
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.tenantId, tenantId),
        eq(idempotencyKeys.operation, operation),
        eq(idempotencyKeys.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function insertIdempotencyKey(
  executor: DbExecutor,
  values: {
    tenantId: string;
    operation: string;
    idempotencyKey: string;
    requestHash: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
    expiresAt: Date;
  },
): Promise<IdempotencyKeyRow> {
  const [row] = await executor
    .insert(idempotencyKeys)
    .values({
      tenantId: values.tenantId,
      operation: values.operation,
      idempotencyKey: values.idempotencyKey,
      requestHash: values.requestHash,
      responseStatus: values.responseStatus,
      responseBody: values.responseBody,
      expiresAt: values.expiresAt,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert idempotency key");
  }
  return row;
}

export async function getLeadsSummaryStats(
  executor: DbExecutor,
  actor: RecordActor,
): Promise<{
  total: number;
  openLeads: number;
  qualified: number;
  converted: number;
  valueByCurrency: Array<{
    currency: string;
    totalCents: number;
    leadCount: number;
  }>;
}> {
  const scopeWhere = buildLeadsWhere(actor, { includeDeleted: false });

  const [counts] = await executor
    .select({
      total: sql<number>`count(*)`,
      openLeads: sql<number>`sum(case when ${leads.status} in ('new', 'working', 'qualified') then 1 else 0 end)`,
      qualified: sql<number>`sum(case when ${leads.status} = 'qualified' then 1 else 0 end)`,
      converted: sql<number>`sum(case when ${leads.status} = 'converted' then 1 else 0 end)`,
    })
    .from(leads)
    .where(scopeWhere);

  const valueRows = await executor
    .select({
      currency: leads.currency,
      totalCents: sql<number>`coalesce(sum(${leads.estimatedValueCents}), 0)`,
      leadCount: sql<number>`count(*)`,
    })
    .from(leads)
    .where(
      and(
        scopeWhere,
        sql`${leads.status} in ('new', 'working', 'qualified')`,
        isNotNull(leads.estimatedValueCents),
      ),
    )
    .groupBy(leads.currency)
    .orderBy(desc(sql`coalesce(sum(${leads.estimatedValueCents}), 0)`));

  return {
    total: Number(counts?.total ?? 0),
    openLeads: Number(counts?.openLeads ?? 0),
    qualified: Number(counts?.qualified ?? 0),
    converted: Number(counts?.converted ?? 0),
    valueByCurrency: valueRows.map((row) => ({
      currency: row.currency,
      totalCents: Number(row.totalCents ?? 0),
      leadCount: Number(row.leadCount ?? 0),
    })),
  };
}
