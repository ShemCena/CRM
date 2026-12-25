import { and, desc, eq, isNull, lt, or, type SQL } from "drizzle-orm";
import {
  activities,
  companies,
  contacts,
  deals,
  leads,
  user,
  type ActivityRow,
  type ActivityType,
  type NewActivityRow,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";
import {
  buildRecordScopeWhere,
  type RecordActor,
} from "@/modules/auth-rbac/permissions";
import type { ActivityParentRef } from "./dto";

export interface ActivityWithActorRow extends ActivityRow {
  actorName: string | null;
}

export interface ScopedParentRow {
  id: string;
  teamId: string | null;
  ownerUserId: string | null;
}

const activitySelectWithActor = {
  id: activities.id,
  tenantId: activities.tenantId,
  activityType: activities.activityType,
  subject: activities.subject,
  body: activities.body,
  occurredAt: activities.occurredAt,
  companyId: activities.companyId,
  contactId: activities.contactId,
  leadId: activities.leadId,
  dealId: activities.dealId,
  actorUserId: activities.actorUserId,
  teamId: activities.teamId,
  metadata: activities.metadata,
  createdAt: activities.createdAt,
  updatedAt: activities.updatedAt,
  actorName: user.name,
};

function activityScopeWhere(actor: RecordActor): SQL {
  return buildRecordScopeWhere(actor, {
    tenantId: activities.tenantId,
    ownerUserId: activities.actorUserId,
    teamId: activities.teamId,
  });
}

export async function findScopedParent(
  executor: DbExecutor,
  actor: RecordActor,
  parent: ActivityParentRef,
): Promise<ScopedParentRow | null> {
  switch (parent.type) {
    case "company": {
      const [row] = await executor
        .select({
          id: companies.id,
          teamId: companies.teamId,
          ownerUserId: companies.ownerUserId,
        })
        .from(companies)
        .where(
          and(
            eq(companies.id, parent.id),
            isNull(companies.deletedAt),
            buildRecordScopeWhere(actor, {
              tenantId: companies.tenantId,
              ownerUserId: companies.ownerUserId,
              teamId: companies.teamId,
            }),
          ),
        )
        .limit(1);
      return row ?? null;
    }
    case "contact": {
      const [row] = await executor
        .select({
          id: contacts.id,
          teamId: contacts.teamId,
          ownerUserId: contacts.ownerUserId,
        })
        .from(contacts)
        .where(
          and(
            eq(contacts.id, parent.id),
            isNull(contacts.deletedAt),
            buildRecordScopeWhere(actor, {
              tenantId: contacts.tenantId,
              ownerUserId: contacts.ownerUserId,
              teamId: contacts.teamId,
            }),
          ),
        )
        .limit(1);
      return row ?? null;
    }
    case "lead": {
      const [row] = await executor
        .select({
          id: leads.id,
          teamId: leads.teamId,
          ownerUserId: leads.ownerUserId,
        })
        .from(leads)
        .where(
          and(
            eq(leads.id, parent.id),
            isNull(leads.deletedAt),
            buildRecordScopeWhere(actor, {
              tenantId: leads.tenantId,
              ownerUserId: leads.ownerUserId,
              teamId: leads.teamId,
            }),
          ),
        )
        .limit(1);
      return row ?? null;
    }
    case "deal": {
      const [row] = await executor
        .select({
          id: deals.id,
          teamId: deals.teamId,
          ownerUserId: deals.ownerUserId,
        })
        .from(deals)
        .where(
          and(
            eq(deals.id, parent.id),
            isNull(deals.deletedAt),
            buildRecordScopeWhere(actor, {
              tenantId: deals.tenantId,
              ownerUserId: deals.ownerUserId,
              teamId: deals.teamId,
            }),
          ),
        )
        .limit(1);
      return row ?? null;
    }
  }
}

export interface ListActivitiesParams {
  limit: number;
  cursor?: { occurredAt: Date; id: string };
  companyId?: string;
  contactId?: string;
  leadId?: string;
  dealId?: string;
  activityType?: ActivityType;
}

export async function listActivities(
  executor: DbExecutor,
  actor: RecordActor,
  params: ListActivitiesParams,
): Promise<ActivityWithActorRow[]> {
  const conditions: SQL[] = [activityScopeWhere(actor)];

  if (params.companyId) {
    conditions.push(eq(activities.companyId, params.companyId));
  }
  if (params.contactId) {
    conditions.push(eq(activities.contactId, params.contactId));
  }
  if (params.leadId) {
    conditions.push(eq(activities.leadId, params.leadId));
  }
  if (params.dealId) {
    conditions.push(eq(activities.dealId, params.dealId));
  }
  if (params.activityType) {
    conditions.push(eq(activities.activityType, params.activityType));
  }
  if (params.cursor) {
    const cursorClause = or(
      lt(activities.occurredAt, params.cursor.occurredAt),
      and(
        eq(activities.occurredAt, params.cursor.occurredAt),
        lt(activities.id, params.cursor.id),
      ),
    );
    if (cursorClause) {
      conditions.push(cursorClause);
    }
  }

  return executor
    .select(activitySelectWithActor)
    .from(activities)
    .leftJoin(user, eq(activities.actorUserId, user.id))
    .where(and(...conditions))
    .orderBy(desc(activities.occurredAt), desc(activities.id))
    .limit(params.limit + 1);
}

export async function findActivityById(
  executor: DbExecutor,
  actor: RecordActor,
  activityId: string,
): Promise<ActivityWithActorRow | null> {
  const [row] = await executor
    .select(activitySelectWithActor)
    .from(activities)
    .leftJoin(user, eq(activities.actorUserId, user.id))
    .where(and(eq(activities.id, activityId), activityScopeWhere(actor)))
    .limit(1);

  return row ?? null;
}

export async function insertActivity(
  executor: DbExecutor,
  values: NewActivityRow,
): Promise<ActivityRow> {
  const [row] = await executor.insert(activities).values(values).returning();
  if (!row) {
    throw new Error("Failed to insert activity");
  }
  return row;
}

export async function updateActivityById(
  executor: DbExecutor,
  actor: RecordActor,
  activityId: string,
  values: Partial<
    Pick<
      NewActivityRow,
      "activityType" | "subject" | "body" | "occurredAt" | "metadata" | "updatedAt"
    >
  >,
): Promise<ActivityRow | null> {
  const [row] = await executor
    .update(activities)
    .set(values)
    .where(and(eq(activities.id, activityId), activityScopeWhere(actor)))
    .returning();
  return row ?? null;
}

export async function deleteActivityById(
  executor: DbExecutor,
  actor: RecordActor,
  activityId: string,
): Promise<ActivityRow | null> {
  const [row] = await executor
    .delete(activities)
    .where(and(eq(activities.id, activityId), activityScopeWhere(actor)))
    .returning();
  return row ?? null;
}
