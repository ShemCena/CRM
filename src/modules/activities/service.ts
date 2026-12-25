import { z } from "zod";
import { getDb, type Database } from "@/db";
import { mapDbError } from "@/lib/db-errors";
import { badRequest, notFound } from "@/lib/errors";
import { buildCursorPage, decodeCursor } from "@/lib/pagination";
import {
  recordAuditEvent,
  type RequestAuditMeta,
} from "@/modules/audit/service";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import {
  resolveActivityParentRef,
  type ActivityDto,
  type ActivityPageDto,
  type ActivityParentRef,
  type CreateActivityInput,
  type ListActivitiesQueryInput,
  type UpdateActivityInput,
} from "./dto";
import {
  deleteActivityById,
  findActivityById,
  findScopedParent,
  insertActivity,
  listActivities,
  updateActivityById,
  type ActivityWithActorRow,
} from "./repository";

const uuidSchema = z.uuid();

function toActivityDto(row: ActivityWithActorRow): ActivityDto {
  return {
    id: row.id,
    activityType: row.activityType,
    subject: row.subject,
    body: row.body,
    occurredAt: row.occurredAt.toISOString(),
    companyId: row.companyId,
    contactId: row.contactId,
    leadId: row.leadId,
    dealId: row.dealId,
    actorUserId: row.actorUserId,
    actorName: row.actorName,
    teamId: row.teamId,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function assertUuidOrNotFound(value: string): void {
  if (!uuidSchema.safeParse(value).success) {
    throw notFound("Activity not found", "ACTIVITY_NOT_FOUND");
  }
}

async function assertParentInScope(
  executor: Parameters<typeof findScopedParent>[0],
  actor: TenantActor,
  parent: ActivityParentRef,
) {
  const row = await findScopedParent(executor, actor, parent);
  if (!row) {
    throw notFound("Parent record not found", "PARENT_NOT_FOUND");
  }
  return row;
}

export async function listActivitiesForActor(
  actor: TenantActor,
  query: ListActivitiesQueryInput,
  db: Database = getDb(),
): Promise<ActivityPageDto> {
  const parentFilters: ActivityParentRef[] = [];
  if (query.companyId) parentFilters.push({ type: "company", id: query.companyId });
  if (query.contactId) parentFilters.push({ type: "contact", id: query.contactId });
  if (query.leadId) parentFilters.push({ type: "lead", id: query.leadId });
  if (query.dealId) parentFilters.push({ type: "deal", id: query.dealId });

  for (const ref of parentFilters) {
    await assertParentInScope(db, actor, ref);
  }

  let cursor: { occurredAt: Date; id: string } | undefined;
  if (query.cursor) {
    const decoded = decodeCursor(query.cursor);
    if (!uuidSchema.safeParse(decoded.id).success) {
      throw badRequest("Malformed cursor", "INVALID_CURSOR");
    }
    cursor = {
      occurredAt: new Date(decoded.createdAt),
      id: decoded.id,
    };
  }

  const rows = await listActivities(db, actor, {
    limit: query.limit,
    cursor,
    companyId: query.companyId,
    contactId: query.contactId,
    leadId: query.leadId,
    dealId: query.dealId,
    activityType: query.activityType,
  });

  const page = buildCursorPage(rows, query.limit, (row) => ({
    createdAt: row.occurredAt,
    id: row.id,
  }));

  return {
    items: page.items.map(toActivityDto),
    nextCursor: page.nextCursor,
  };
}

export async function getActivityForActor(
  actor: TenantActor,
  activityId: string,
  db: Database = getDb(),
): Promise<ActivityDto> {
  assertUuidOrNotFound(activityId);
  const row = await findActivityById(db, actor, activityId);
  if (!row) {
    throw notFound("Activity not found", "ACTIVITY_NOT_FOUND");
  }
  return toActivityDto(row);
}

export async function createActivityForActor(
  actor: TenantActor,
  input: CreateActivityInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<ActivityDto> {
  const parentRef = resolveActivityParentRef(input);
  if (!parentRef) {
    throw badRequest(
      "Exactly one parent record is required",
      "VALIDATION_ERROR",
    );
  }

  try {
    return await db.transaction(async (tx) => {
      const parent = await assertParentInScope(tx, actor, parentRef);
      const now = new Date();
      const occurredAt = input.occurredAt ? new Date(input.occurredAt) : now;

      const created = await insertActivity(tx, {
        tenantId: actor.tenantId,
        activityType: input.activityType,
        subject: input.subject,
        body: input.body,
        occurredAt,
        companyId: input.companyId ?? null,
        contactId: input.contactId ?? null,
        leadId: input.leadId ?? null,
        dealId: input.dealId ?? null,
        actorUserId: actor.userId,
        teamId: parent.teamId ?? actor.teamId,
        metadata: input.metadata,
        createdAt: now,
        updatedAt: now,
      });

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "activity.created",
        entityType: "activity",
        entityId: created.id,
        diffSummary: {
          activityType: created.activityType,
          parentType: parentRef.type,
          parentId: parentRef.id,
          fields: [
            "activityType",
            "subject",
            "occurredAt",
            ...(created.body.length > 0 ? ["body"] : []),
            ...(Object.keys(created.metadata).length > 0 ? ["metadata"] : []),
          ],
          bodyBytes: Buffer.byteLength(created.body, "utf8"),
          metadataKeyCount: Object.keys(created.metadata).length,
        },
        correlationId,
        meta,
      });

      return toActivityDto({
        ...created,
        actorName: actor.name,
      });
    });
  } catch (err) {
    const mapped = mapDbError(err, {
      foreignKey: "Referenced parent record does not exist",
      check: "Activity violates a data integrity constraint",
    });
    if (mapped) {
      throw mapped;
    }
    throw err;
  }
}

export async function updateActivityForActor(
  actor: TenantActor,
  activityId: string,
  input: UpdateActivityInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<ActivityDto> {
  assertUuidOrNotFound(activityId);

  try {
    return await db.transaction(async (tx) => {
      const existing = await findActivityById(tx, actor, activityId);
      if (!existing) {
        throw notFound("Activity not found", "ACTIVITY_NOT_FOUND");
      }

      const parentRef = resolveActivityParentRef(existing);
      if (parentRef) {
        await assertParentInScope(tx, actor, parentRef);
      }

      const changedFields: string[] = [];
      const patch: Parameters<typeof updateActivityById>[3] = {
        updatedAt: new Date(),
      };

      if (
        input.activityType !== undefined &&
        input.activityType !== existing.activityType
      ) {
        patch.activityType = input.activityType;
        changedFields.push("activityType");
      }
      if (input.subject !== undefined && input.subject !== existing.subject) {
        patch.subject = input.subject;
        changedFields.push("subject");
      }
      if (input.body !== undefined && input.body !== existing.body) {
        patch.body = input.body;
        changedFields.push("body");
      }
      if (input.occurredAt !== undefined) {
        const nextOccurred = new Date(input.occurredAt);
        if (nextOccurred.getTime() !== existing.occurredAt.getTime()) {
          patch.occurredAt = nextOccurred;
          changedFields.push("occurredAt");
        }
      }
      if (input.metadata !== undefined) {
        patch.metadata = input.metadata;
        changedFields.push("metadata");
      }

      const updated = await updateActivityById(tx, actor, activityId, patch);
      if (!updated) {
        throw notFound("Activity not found", "ACTIVITY_NOT_FOUND");
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "activity.updated",
        entityType: "activity",
        entityId: updated.id,
        diffSummary: {
          changedFields,
          ...(changedFields.includes("body")
            ? {
                previousBodyBytes: Buffer.byteLength(existing.body, "utf8"),
                nextBodyBytes: Buffer.byteLength(updated.body, "utf8"),
              }
            : {}),
          ...(changedFields.includes("metadata")
            ? { metadataKeyCount: Object.keys(updated.metadata).length }
            : {}),
        },
        correlationId,
        meta,
      });

      return toActivityDto({
        ...updated,
        actorName: existing.actorName,
      });
    });
  } catch (err) {
    const mapped = mapDbError(err, {
      check: "Activity violates a data integrity constraint",
    });
    if (mapped) {
      throw mapped;
    }
    throw err;
  }
}

export async function deleteActivityForActor(
  actor: TenantActor,
  activityId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<{ deleted: true; id: string }> {
  assertUuidOrNotFound(activityId);

  return db.transaction(async (tx) => {
    const existing = await findActivityById(tx, actor, activityId);
    if (!existing) {
      throw notFound("Activity not found", "ACTIVITY_NOT_FOUND");
    }

    const parentRef = resolveActivityParentRef(existing);
    if (parentRef) {
      await assertParentInScope(tx, actor, parentRef);
    }

    const deleted = await deleteActivityById(tx, actor, activityId);
    if (!deleted) {
      throw notFound("Activity not found", "ACTIVITY_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "activity.deleted",
      entityType: "activity",
      entityId: deleted.id,
      diffSummary: {
        activityType: deleted.activityType,
        parentType: parentRef?.type ?? null,
        parentId: parentRef?.id ?? null,
        bodyBytes: Buffer.byteLength(deleted.body, "utf8"),
      },
      correlationId,
      meta,
    });

    return { deleted: true, id: deleted.id };
  });
}
