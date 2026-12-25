import {
  and,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  companies,
  memberships,
  teams,
  tenants,
  user,
  type CompanyRow,
  type CustomFieldDefinitionRow,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";
import {
  buildRecordScopeWhere,
  type RecordActor,
} from "@/modules/auth-rbac/permissions";
import type { CompanyWithRelationsRow } from "./dto";

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export type ResolvedCustomFieldFilter =
  | { kind: "eq"; key: string; value: string | number }
  | { kind: "array_contains"; key: string; value: string }
  | { kind: "currency_eq"; key: string; currency: string }
  | { kind: "currency_cents_eq"; key: string; amountCents: number };

export interface ListCompaniesParams {
  actor: RecordActor;
  limit: number;
  cursor?: { createdAt: Date; id: string };
  q?: string;
  domain?: string;
  ownerUserId?: string;
  teamId?: string;
  includeDeleted?: boolean;
  externalSource?: string;
  cfFilters?: ResolvedCustomFieldFilter[];
}

function buildCompanySelectFields() {
  return {
    id: companies.id,
    tenantId: companies.tenantId,
    name: companies.name,
    domain: companies.domain,
    industry: companies.industry,
    employeeCount: companies.employeeCount,
    annualRevenueCents: companies.annualRevenueCents,
    currency: companies.currency,
    websiteUrl: companies.websiteUrl,
    ownerUserId: companies.ownerUserId,
    ownerName: user.name,
    teamId: companies.teamId,
    teamName: teams.name,
    contactCount: sql<number>`(
      SELECT count(*)
      FROM contacts c
      WHERE c.tenant_id = ${companies.tenantId}
        AND c.company_id = ${companies.id}
        AND c.deleted_at IS NULL
    )`,
    dealCount: sql<number>`(
      SELECT count(*)
      FROM deals d
      WHERE d.tenant_id = ${companies.tenantId}
        AND d.company_id = ${companies.id}
        AND d.deleted_at IS NULL
    )`,
    activityCount: sql<number>`(
      SELECT count(*)
      FROM activities a
      WHERE a.tenant_id = ${companies.tenantId}
        AND a.company_id = ${companies.id}
    )`,
    customFields: companies.customFields,
    externalSource: companies.externalSource,
    externalId: companies.externalId,
    deletedAt: companies.deletedAt,
    createdAt: companies.createdAt,
    updatedAt: companies.updatedAt,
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
          sql`json_extract(${companies.customFields}, ${jsonPath}) = ${filter.value}`,
        );
        break;
      case "array_contains":
        conditions.push(
          sql`EXISTS (
            SELECT 1
            FROM json_each(${companies.customFields}, ${jsonPath})
            WHERE value = ${filter.value}
          )`,
        );
        break;
      case "currency_eq": {
        const currencyPath = `$.${filter.key}.currency`;
        conditions.push(
          sql`json_extract(${companies.customFields}, ${currencyPath}) = ${filter.currency}`,
        );
        break;
      }
      case "currency_cents_eq": {
        const centsPath = `$.${filter.key}.amountCents`;
        conditions.push(
          sql`json_extract(${companies.customFields}, ${centsPath}) = ${filter.amountCents}`,
        );
        break;
      }
    }
  }
  return conditions;
}

export function buildCompaniesWhere(
  actor: RecordActor,
  options?: {
    includeDeleted?: boolean;
    q?: string;
    domain?: string;
    ownerUserId?: string;
    teamId?: string;
    externalSource?: string;
    cfFilters?: ResolvedCustomFieldFilter[];
    cursor?: { createdAt: Date; id: string };
  },
): SQL {
  const conditions: SQL[] = [
    buildRecordScopeWhere(actor, {
      tenantId: companies.tenantId,
      ownerUserId: companies.ownerUserId,
      teamId: companies.teamId,
    }),
  ];

  if (!options?.includeDeleted) {
    conditions.push(isNull(companies.deletedAt));
  }
  if (options?.domain) {
    conditions.push(sql`lower(${companies.domain}) = ${options.domain.toLowerCase()}`);
  }
  if (options?.ownerUserId) {
    conditions.push(eq(companies.ownerUserId, options.ownerUserId));
  }
  if (options?.teamId) {
    conditions.push(eq(companies.teamId, options.teamId));
  }
  if (options?.externalSource) {
    conditions.push(eq(companies.externalSource, options.externalSource));
  }
  if (options?.q) {
    const escaped = escapeLikePattern(options.q.toLowerCase());
    const pattern = `%${escaped}%`;
    conditions.push(
      or(
        sql`lower(${companies.name}) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${companies.domain}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${companies.industry}, '')) LIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  if (options?.cfFilters && options.cfFilters.length > 0) {
    conditions.push(...buildCustomFieldFilterConditions(options.cfFilters));
  }
  if (options?.cursor) {
    conditions.push(
      or(
        lt(companies.createdAt, options.cursor.createdAt),
        and(
          eq(companies.createdAt, options.cursor.createdAt),
          lt(companies.id, options.cursor.id),
        ),
      )!,
    );
  }

  return and(...conditions)!;
}

export async function listCompaniesRows(
  executor: DbExecutor,
  params: ListCompaniesParams,
): Promise<CompanyWithRelationsRow[]> {
  const whereClause = buildCompaniesWhere(params.actor, {
    includeDeleted: params.includeDeleted,
    q: params.q,
    domain: params.domain,
    ownerUserId: params.ownerUserId,
    teamId: params.teamId,
    externalSource: params.externalSource,
    cfFilters: params.cfFilters,
    cursor: params.cursor,
  });

  return executor
    .select(buildCompanySelectFields())
    .from(companies)
    .leftJoin(user, eq(companies.ownerUserId, user.id))
    .leftJoin(
      teams,
      and(eq(companies.tenantId, teams.tenantId), eq(companies.teamId, teams.id)),
    )
    .where(whereClause)
    .orderBy(desc(companies.createdAt), desc(companies.id))
    .limit(params.limit + 1);
}

export async function findCompanyByIdWithRelations(
  executor: DbExecutor,
  actor: RecordActor,
  companyId: string,
  options?: { includeDeleted?: boolean },
): Promise<CompanyWithRelationsRow | null> {
  const scopeWhere = buildCompaniesWhere(actor, {
    includeDeleted: options?.includeDeleted,
  });
  const [row] = await executor
    .select(buildCompanySelectFields())
    .from(companies)
    .leftJoin(user, eq(companies.ownerUserId, user.id))
    .leftJoin(
      teams,
      and(eq(companies.tenantId, teams.tenantId), eq(companies.teamId, teams.id)),
    )
    .where(and(scopeWhere, eq(companies.id, companyId)))
    .limit(1);

  return row ?? null;
}

export async function findCompanyRawById(
  executor: DbExecutor,
  tenantId: string,
  companyId: string,
): Promise<CompanyRow | null> {
  const [row] = await executor
    .select()
    .from(companies)
    .where(and(eq(companies.tenantId, tenantId), eq(companies.id, companyId)))
    .limit(1);
  return row ?? null;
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

export async function insertCompanyRow(
  executor: DbExecutor,
  values: {
    tenantId: string;
    name: string;
    domain: string | null;
    industry: string | null;
    employeeCount: number | null;
    annualRevenueCents: number | null;
    currency: string;
    websiteUrl: string | null;
    ownerUserId: string | null;
    teamId: string | null;
    customFields: Record<string, unknown>;
    externalSource: string | null;
    externalId: string | null;
    createdByUserId: string;
  },
): Promise<CompanyRow> {
  const [row] = await executor
    .insert(companies)
    .values({
      tenantId: values.tenantId,
      name: values.name,
      domain: values.domain,
      industry: values.industry,
      employeeCount: values.employeeCount,
      annualRevenueCents: values.annualRevenueCents,
      currency: values.currency,
      websiteUrl: values.websiteUrl,
      ownerUserId: values.ownerUserId,
      teamId: values.teamId,
      customFields: values.customFields,
      externalSource: values.externalSource,
      externalId: values.externalId,
      createdByUserId: values.createdByUserId,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert company");
  }
  return row;
}

export async function updateCompanyRow(
  executor: DbExecutor,
  tenantId: string,
  companyId: string,
  patch: Partial<{
    name: string;
    domain: string | null;
    industry: string | null;
    employeeCount: number | null;
    annualRevenueCents: number | null;
    currency: string;
    websiteUrl: string | null;
    ownerUserId: string | null;
    teamId: string | null;
    customFields: Record<string, unknown>;
    externalSource: string | null;
    externalId: string | null;
  }>,
): Promise<CompanyRow | null> {
  const [row] = await executor
    .update(companies)
    .set({
      ...patch,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(companies.tenantId, tenantId),
        eq(companies.id, companyId),
        isNull(companies.deletedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function softDeleteCompanyRow(
  executor: DbExecutor,
  tenantId: string,
  companyId: string,
  deletedByUserId: string,
): Promise<CompanyRow | null> {
  const [row] = await executor
    .update(companies)
    .set({
      deletedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
      deletedByUserId,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(companies.tenantId, tenantId),
        eq(companies.id, companyId),
        isNull(companies.deletedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function restoreCompanyRow(
  executor: DbExecutor,
  tenantId: string,
  companyId: string,
): Promise<CompanyRow | null> {
  const [row] = await executor
    .update(companies)
    .set({
      deletedAt: null,
      deletedByUserId: null,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(companies.tenantId, tenantId),
        eq(companies.id, companyId),
        isNotNull(companies.deletedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function getCompaniesSummaryStats(
  executor: DbExecutor,
  actor: RecordActor,
): Promise<{
  total: number;
  withDomain: number;
  unassigned: number;
  revenueByCurrency: Array<{
    currency: string;
    totalCents: number;
    companyCount: number;
  }>;
}> {
  const scopeWhere = buildCompaniesWhere(actor, { includeDeleted: false });

  const [counts] = await executor
    .select({
      total: sql<number>`count(*)`,
      withDomain: sql<number>`sum(case when ${companies.domain} is not null then 1 else 0 end)`,
      unassigned: sql<number>`sum(case when ${companies.ownerUserId} is null then 1 else 0 end)`,
    })
    .from(companies)
    .where(scopeWhere);

  const revenueRows = await executor
    .select({
      currency: companies.currency,
      totalCents: sql<number>`coalesce(sum(${companies.annualRevenueCents}), 0)`,
      companyCount: sql<number>`count(*)`,
    })
    .from(companies)
    .where(and(scopeWhere, isNotNull(companies.annualRevenueCents)))
    .groupBy(companies.currency)
    .orderBy(desc(sql`coalesce(sum(${companies.annualRevenueCents}), 0)`));

  return {
    total: Number(counts?.total ?? 0),
    withDomain: Number(counts?.withDomain ?? 0),
    unassigned: Number(counts?.unassigned ?? 0),
    revenueByCurrency: revenueRows.map((row) => ({
      currency: row.currency,
      totalCents: Number(row.totalCents ?? 0),
      companyCount: Number(row.companyCount ?? 0),
    })),
  };
}

export function resolveAllowlistedCfFilters(
  cf: Record<string, string> | undefined,
  activeDefs: readonly CustomFieldDefinitionRow[],
): ResolvedCustomFieldFilter[] | { errorKey: string; message: string } {
  if (!cf) return [];
  const entries = Object.entries(cf);
  if (entries.length === 0) return [];

  const defByKey = new Map<string, CustomFieldDefinitionRow>();
  for (const def of activeDefs) {
    if (def.archivedAt === null) {
      defByKey.set(def.fieldKey, def);
    }
  }

  const resolved: ResolvedCustomFieldFilter[] = [];
  for (const [key, rawValue] of entries) {
    const def = defByKey.get(key);
    if (!def) {
      return {
        errorKey: `cf.${key}`,
        message: `Unknown or archived custom field filter: ${key}`,
      };
    }

    switch (def.fieldType) {
      case "text":
      case "date":
      case "url":
      case "select":
        resolved.push({ kind: "eq", key, value: rawValue });
        break;
      case "multiselect":
        resolved.push({ kind: "array_contains", key, value: rawValue });
        break;
      case "boolean": {
        const lower = rawValue.trim().toLowerCase();
        if (lower === "true" || lower === "1") {
          resolved.push({ kind: "eq", key, value: 1 });
        } else if (lower === "false" || lower === "0") {
          resolved.push({ kind: "eq", key, value: 0 });
        } else {
          return {
            errorKey: `cf.${key}`,
            message: `Boolean filter "${key}" must be true or false`,
          };
        }
        break;
      }
      case "number": {
        const num = Number(rawValue);
        if (!rawValue.trim() || !Number.isFinite(num)) {
          return {
            errorKey: `cf.${key}`,
            message: `Numeric filter "${key}" must be a finite number`,
          };
        }
        resolved.push({ kind: "eq", key, value: num });
        break;
      }
      case "currency": {
        const trimmed = rawValue.trim();
        if (/^[A-Z]{3}$/.test(trimmed)) {
          resolved.push({ kind: "currency_eq", key, currency: trimmed });
        } else if (/^\d+$/.test(trimmed)) {
          const amountCents = Number(trimmed);
          if (!Number.isSafeInteger(amountCents)) {
            return {
              errorKey: `cf.${key}`,
              message: `Currency filter "${key}" amountCents exceeds safe integer limit`,
            };
          }
          resolved.push({ kind: "currency_cents_eq", key, amountCents });
        } else {
          return {
            errorKey: `cf.${key}`,
            message: `Currency filter "${key}" must be an ISO code (e.g. USD) or integer minor units`,
          };
        }
        break;
      }
    }
  }

  return resolved;
}
