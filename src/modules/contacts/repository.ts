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
  contacts,
  teams,
  user,
  type ContactLifecycleStatus,
  type ContactRow,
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
import type { ContactWithRelationsRow } from "./dto";

export interface ListContactsParams {
  actor: RecordActor;
  limit: number;
  cursor?: { createdAt: Date; id: string };
  q?: string;
  email?: string;
  companyId?: string;
  lifecycleStatus?: ContactLifecycleStatus;
  ownerUserId?: string;
  teamId?: string;
  includeDeleted?: boolean;
  externalSource?: string;
  cfFilters?: ResolvedCustomFieldFilter[];
}

function buildContactSelectFields() {
  return {
    id: contacts.id,
    tenantId: contacts.tenantId,
    companyId: contacts.companyId,
    companyName: companies.name,
    firstName: contacts.firstName,
    lastName: contacts.lastName,
    email: contacts.email,
    phone: contacts.phone,
    jobTitle: contacts.jobTitle,
    lifecycleStatus: contacts.lifecycleStatus,
    ownerUserId: contacts.ownerUserId,
    ownerName: user.name,
    teamId: contacts.teamId,
    teamName: teams.name,
    customFields: contacts.customFields,
    externalSource: contacts.externalSource,
    externalId: contacts.externalId,
    deletedAt: contacts.deletedAt,
    createdAt: contacts.createdAt,
    updatedAt: contacts.updatedAt,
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
          sql`json_extract(${contacts.customFields}, ${jsonPath}) = ${filter.value}`,
        );
        break;
      case "array_contains":
        conditions.push(
          sql`EXISTS (
            SELECT 1
            FROM json_each(${contacts.customFields}, ${jsonPath})
            WHERE value = ${filter.value}
          )`,
        );
        break;
      case "currency_eq": {
        const currencyPath = `$.${filter.key}.currency`;
        conditions.push(
          sql`json_extract(${contacts.customFields}, ${currencyPath}) = ${filter.currency}`,
        );
        break;
      }
      case "currency_cents_eq": {
        const centsPath = `$.${filter.key}.amountCents`;
        conditions.push(
          sql`json_extract(${contacts.customFields}, ${centsPath}) = ${filter.amountCents}`,
        );
        break;
      }
    }
  }
  return conditions;
}

export function buildContactsWhere(
  actor: RecordActor,
  options?: {
    includeDeleted?: boolean;
    q?: string;
    email?: string;
    companyId?: string;
    lifecycleStatus?: ContactLifecycleStatus;
    ownerUserId?: string;
    teamId?: string;
    externalSource?: string;
    cfFilters?: ResolvedCustomFieldFilter[];
    cursor?: { createdAt: Date; id: string };
  },
): SQL {
  const conditions: SQL[] = [
    buildRecordScopeWhere(actor, {
      tenantId: contacts.tenantId,
      ownerUserId: contacts.ownerUserId,
      teamId: contacts.teamId,
    }),
  ];

  if (!options?.includeDeleted) {
    conditions.push(isNull(contacts.deletedAt));
  }
  if (options?.email) {
    conditions.push(sql`lower(${contacts.email}) = ${options.email.toLowerCase()}`);
  }
  if (options?.companyId) {
    conditions.push(eq(contacts.companyId, options.companyId));
  }
  if (options?.lifecycleStatus) {
    conditions.push(eq(contacts.lifecycleStatus, options.lifecycleStatus));
  }
  if (options?.ownerUserId) {
    conditions.push(eq(contacts.ownerUserId, options.ownerUserId));
  }
  if (options?.teamId) {
    conditions.push(eq(contacts.teamId, options.teamId));
  }
  if (options?.externalSource) {
    conditions.push(eq(contacts.externalSource, options.externalSource));
  }
  if (options?.q) {
    const escaped = escapeLikePattern(options.q.toLowerCase());
    const pattern = `%${escaped}%`;
    conditions.push(
      or(
        sql`lower(${contacts.firstName}) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(${contacts.lastName}) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${contacts.email}, '')) LIKE ${pattern} ESCAPE '\\'`,
        sql`lower(coalesce(${contacts.jobTitle}, '')) LIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  if (options?.cfFilters && options.cfFilters.length > 0) {
    conditions.push(...buildCustomFieldFilterConditions(options.cfFilters));
  }
  if (options?.cursor) {
    conditions.push(
      or(
        lt(contacts.createdAt, options.cursor.createdAt),
        and(
          eq(contacts.createdAt, options.cursor.createdAt),
          lt(contacts.id, options.cursor.id),
        ),
      )!,
    );
  }

  return and(...conditions)!;
}

export async function listContactsRows(
  executor: DbExecutor,
  params: ListContactsParams,
): Promise<ContactWithRelationsRow[]> {
  const whereClause = buildContactsWhere(params.actor, {
    includeDeleted: params.includeDeleted,
    q: params.q,
    email: params.email,
    companyId: params.companyId,
    lifecycleStatus: params.lifecycleStatus,
    ownerUserId: params.ownerUserId,
    teamId: params.teamId,
    externalSource: params.externalSource,
    cfFilters: params.cfFilters,
    cursor: params.cursor,
  });

  return executor
    .select(buildContactSelectFields())
    .from(contacts)
    .leftJoin(
      companies,
      and(
        eq(contacts.tenantId, companies.tenantId),
        eq(contacts.companyId, companies.id),
        isNull(companies.deletedAt),
      ),
    )
    .leftJoin(user, eq(contacts.ownerUserId, user.id))
    .leftJoin(
      teams,
      and(eq(contacts.tenantId, teams.tenantId), eq(contacts.teamId, teams.id)),
    )
    .where(whereClause)
    .orderBy(desc(contacts.createdAt), desc(contacts.id))
    .limit(params.limit + 1);
}

export async function findContactByIdWithRelations(
  executor: DbExecutor,
  actor: RecordActor,
  contactId: string,
  options?: { includeDeleted?: boolean },
): Promise<ContactWithRelationsRow | null> {
  const scopeWhere = buildContactsWhere(actor, {
    includeDeleted: options?.includeDeleted,
  });
  const [row] = await executor
    .select(buildContactSelectFields())
    .from(contacts)
    .leftJoin(
      companies,
      and(
        eq(contacts.tenantId, companies.tenantId),
        eq(contacts.companyId, companies.id),
        isNull(companies.deletedAt),
      ),
    )
    .leftJoin(user, eq(contacts.ownerUserId, user.id))
    .leftJoin(
      teams,
      and(eq(contacts.tenantId, teams.tenantId), eq(contacts.teamId, teams.id)),
    )
    .where(and(scopeWhere, eq(contacts.id, contactId)))
    .limit(1);

  return row ?? null;
}

export async function findContactRawById(
  executor: DbExecutor,
  tenantId: string,
  contactId: string,
): Promise<ContactRow | null> {
  const [row] = await executor
    .select()
    .from(contacts)
    .where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, contactId)))
    .limit(1);
  return row ?? null;
}

export async function findScopedActiveCompanyId(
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

export async function findActiveContactByEmail(
  executor: DbExecutor,
  tenantId: string,
  email: string,
): Promise<ContactRow | null> {
  const [row] = await executor
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.tenantId, tenantId),
        sql`lower(${contacts.email}) = ${email.toLowerCase()}`,
        isNull(contacts.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function insertContactRow(
  executor: DbExecutor,
  values: {
    tenantId: string;
    companyId: string | null;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    jobTitle: string | null;
    lifecycleStatus: ContactLifecycleStatus;
    ownerUserId: string | null;
    teamId: string | null;
    customFields: Record<string, unknown>;
    externalSource: string | null;
    externalId: string | null;
    createdByUserId: string;
  },
): Promise<ContactRow> {
  const [row] = await executor
    .insert(contacts)
    .values({
      tenantId: values.tenantId,
      companyId: values.companyId,
      firstName: values.firstName,
      lastName: values.lastName,
      email: values.email,
      phone: values.phone,
      jobTitle: values.jobTitle,
      lifecycleStatus: values.lifecycleStatus,
      ownerUserId: values.ownerUserId,
      teamId: values.teamId,
      customFields: values.customFields,
      externalSource: values.externalSource,
      externalId: values.externalId,
      createdByUserId: values.createdByUserId,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert contact");
  }
  return row;
}

export async function updateContactRow(
  executor: DbExecutor,
  tenantId: string,
  contactId: string,
  patch: Partial<{
    companyId: string | null;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    jobTitle: string | null;
    lifecycleStatus: ContactLifecycleStatus;
    ownerUserId: string | null;
    teamId: string | null;
    customFields: Record<string, unknown>;
    externalSource: string | null;
    externalId: string | null;
  }>,
): Promise<ContactRow | null> {
  const [row] = await executor
    .update(contacts)
    .set({
      ...patch,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(contacts.tenantId, tenantId),
        eq(contacts.id, contactId),
        isNull(contacts.deletedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function softDeleteContactRow(
  executor: DbExecutor,
  tenantId: string,
  contactId: string,
  deletedByUserId: string,
): Promise<ContactRow | null> {
  const [row] = await executor
    .update(contacts)
    .set({
      deletedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
      deletedByUserId,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(contacts.tenantId, tenantId),
        eq(contacts.id, contactId),
        isNull(contacts.deletedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function restoreContactRow(
  executor: DbExecutor,
  tenantId: string,
  contactId: string,
): Promise<ContactRow | null> {
  const [row] = await executor
    .update(contacts)
    .set({
      deletedAt: null,
      deletedByUserId: null,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(contacts.tenantId, tenantId),
        eq(contacts.id, contactId),
        isNotNull(contacts.deletedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function getContactsSummaryStats(
  executor: DbExecutor,
  actor: RecordActor,
): Promise<{
  total: number;
  mqlSql: number;
  customers: number;
  unlinked: number;
}> {
  const scopeWhere = buildContactsWhere(actor, { includeDeleted: false });

  const [counts] = await executor
    .select({
      total: sql<number>`count(*)`,
      mqlSql: sql<number>`sum(case when ${contacts.lifecycleStatus} in ('mql', 'sql') then 1 else 0 end)`,
      customers: sql<number>`sum(case when ${contacts.lifecycleStatus} = 'customer' then 1 else 0 end)`,
      unlinked: sql<number>`sum(case when ${contacts.companyId} is null then 1 else 0 end)`,
    })
    .from(contacts)
    .where(scopeWhere);

  return {
    total: Number(counts?.total ?? 0),
    mqlSql: Number(counts?.mqlSql ?? 0),
    customers: Number(counts?.customers ?? 0),
    unlinked: Number(counts?.unlinked ?? 0),
  };
}
