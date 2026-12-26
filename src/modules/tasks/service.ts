import { z } from "zod";
import { getDb, type Database } from "@/db";
import { mapDbError } from "@/lib/db-errors";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { buildCursorPage, decodeCursor } from "@/lib/pagination";
import {
  resolveActivityParentRef,
  type ActivityParentRef,
} from "@/modules/activities/dto";
import { findScopedParent } from "@/modules/activities/repository";
import type { DbExecutor } from "@/modules/audit/repository";
import {
  recordAuditEvent,
  type RequestAuditMeta,
} from "@/modules/audit/service";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import type {
  CreateTaskInput,
  ListTasksQueryInput,
  TaskDto,
  TaskPageDto,
  UpdateTaskInput,
} from "./dto";
import {
  deleteTaskById,
  findActiveMemberInTenant,
  findTaskById,
  findTeamInTenant,
  insertTask,
  listTasks,
  updateTaskById,
  type TaskWithOwnerRow,
} from "./repository";

const uuidSchema = z.uuid();

function toTaskDto(row: TaskWithOwnerRow): TaskDto {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueAt: row.dueAt ? row.dueAt.toISOString() : null,
    snoozedUntil: row.snoozedUntil ? row.snoozedUntil.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    completedByUserId: row.completedByUserId,
    companyId: row.companyId,
    contactId: row.contactId,
    leadId: row.leadId,
    dealId: row.dealId,
    ownerUserId: row.ownerUserId,
    ownerName: row.ownerName,
    teamId: row.teamId,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function assertUuidOrNotFound(value: string): void {
  if (!uuidSchema.safeParse(value).success) {
    throw notFound("Task not found", "TASK_NOT_FOUND");
  }
}

async function assertParentInScope(
  executor: DbExecutor,
  actor: TenantActor,
  parent: ActivityParentRef,
) {
  const row = await findScopedParent(executor, actor, parent);
  if (!row) {
    throw notFound("Parent record not found", "PARENT_NOT_FOUND");
  }
  return row;
}

async function resolveTaskAssignment(
  executor: DbExecutor,
  actor: TenantActor,
  requestedOwnerUserId: string | null | undefined,
  requestedTeamId: string | null | undefined,
  defaults: { ownerUserId: string | null; teamId: string | null },
): Promise<{
  ownerUserId: string | null;
  teamId: string | null;
  ownerName: string | null;
}> {
  const ownerUserId =
    requestedOwnerUserId !== undefined
      ? requestedOwnerUserId
      : defaults.ownerUserId;
  const teamId =
    requestedTeamId !== undefined ? requestedTeamId : defaults.teamId;

  if (actor.role === "REP") {
    if (
      requestedOwnerUserId !== undefined &&
      requestedOwnerUserId !== actor.userId
    ) {
      throw forbidden(
        "Sales reps may only assign tasks to themselves",
        "ASSIGNMENT_FORBIDDEN",
      );
    }
    if (requestedTeamId !== undefined && requestedTeamId !== actor.teamId) {
      throw forbidden(
        "Sales reps may only use their own team",
        "ASSIGNMENT_FORBIDDEN",
      );
    }
    return {
      ownerUserId: actor.userId,
      teamId: actor.teamId,
      ownerName: actor.name,
    };
  }

  if (actor.role === "MANAGER") {
    if (requestedTeamId !== undefined && requestedTeamId !== actor.teamId) {
      throw forbidden(
        "Managers may only assign tasks within their own team",
        "ASSIGNMENT_FORBIDDEN",
      );
    }
  }

  let resolvedTeamId = teamId;
  if (resolvedTeamId) {
    const teamRow = await findTeamInTenant(
      executor,
      actor.tenantId,
      resolvedTeamId,
    );
    if (!teamRow) {
      throw notFound("Team not found", "TEAM_NOT_FOUND");
    }
  }

  let ownerName: string | null = null;
  if (ownerUserId) {
    const member = await findActiveMemberInTenant(
      executor,
      actor.tenantId,
      ownerUserId,
    );
    if (!member) {
      throw notFound("Assignee not found", "ASSIGNEE_NOT_FOUND");
    }
    if (actor.role === "MANAGER" && member.teamId !== actor.teamId) {
      throw forbidden(
        "Managers may only assign tasks to members of their own team",
        "ASSIGNMENT_FORBIDDEN",
      );
    }
    ownerName = member.name;
    if (requestedTeamId === undefined && resolvedTeamId === null) {
      resolvedTeamId = member.teamId;
    }
  }

  return {
    ownerUserId,
    teamId: actor.role === "MANAGER" ? actor.teamId : resolvedTeamId,
    ownerName,
  };
}

export async function listTasksForActor(
  actor: TenantActor,
  query: Omit<ListTasksQueryInput, "includeSnoozed"> & {
    includeSnoozed?: boolean;
  },
  db: Database = getDb(),
): Promise<TaskPageDto> {
  if (query.overdueOnly && query.status && query.status !== "open") {
    return { items: [], nextCursor: null };
  }

  const parentFilters: ActivityParentRef[] = [];
  if (query.companyId) parentFilters.push({ type: "company", id: query.companyId });
  if (query.contactId) parentFilters.push({ type: "contact", id: query.contactId });
  if (query.leadId) parentFilters.push({ type: "lead", id: query.leadId });
  if (query.dealId) parentFilters.push({ type: "deal", id: query.dealId });

  for (const ref of parentFilters) {
    await assertParentInScope(db, actor, ref);
  }

  let cursor: { timestamp: Date; id: string } | undefined;
  if (query.cursor) {
    const decoded = decodeCursor(query.cursor);
    if (!uuidSchema.safeParse(decoded.id).success) {
      throw badRequest("Malformed cursor", "INVALID_CURSOR");
    }
    cursor = {
      timestamp: new Date(decoded.createdAt),
      id: decoded.id,
    };
  }

  const now = new Date();
  const rows = await listTasks(db, actor, {
    limit: query.limit,
    cursor,
    status: query.status,
    includeSnoozed: query.includeSnoozed,
    overdueOnly: query.overdueOnly,
    now,
    priority: query.priority,
    assigneeUserId: query.assigneeUserId,
    companyId: query.companyId,
    contactId: query.contactId,
    leadId: query.leadId,
    dealId: query.dealId,
  });

  const page = buildCursorPage(rows, query.limit, (row) => ({
    createdAt: query.overdueOnly && row.dueAt ? row.dueAt : row.createdAt,
    id: row.id,
  }));

  return {
    items: page.items.map(toTaskDto),
    nextCursor: page.nextCursor,
  };
}

export async function getTaskForActor(
  actor: TenantActor,
  taskId: string,
  db: Database = getDb(),
): Promise<TaskDto> {
  assertUuidOrNotFound(taskId);
  const row = await findTaskById(db, actor, taskId);
  if (!row) {
    throw notFound("Task not found", "TASK_NOT_FOUND");
  }
  return toTaskDto(row);
}

export async function createTaskForActor(
  actor: TenantActor,
  input: CreateTaskInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<TaskDto> {
  const parentRef = resolveActivityParentRef(input);

  try {
    return await db.transaction(async (tx) => {
      let parentTeamId: string | null = null;
      if (parentRef) {
        const parent = await assertParentInScope(tx, actor, parentRef);
        parentTeamId = parent.teamId;
      }

      const assignment = await resolveTaskAssignment(
        tx,
        actor,
        input.ownerUserId,
        input.teamId,
        {
          ownerUserId: actor.userId,
          teamId: parentTeamId ?? actor.teamId,
        },
      );

      const now = new Date();
      const isCompleted = input.status === "completed";

      const created = await insertTask(tx, {
        tenantId: actor.tenantId,
        title: input.title,
        description: input.description,
        status: input.status,
        priority: input.priority,
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
        completedAt: isCompleted ? now : null,
        completedByUserId: isCompleted ? actor.userId : null,
        companyId: input.companyId ?? null,
        contactId: input.contactId ?? null,
        leadId: input.leadId ?? null,
        dealId: input.dealId ?? null,
        ownerUserId: assignment.ownerUserId,
        teamId: assignment.teamId,
        createdByUserId: actor.userId,
        createdAt: now,
        updatedAt: now,
      });

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: isCompleted ? "task.completed" : "task.created",
        entityType: "task",
        entityId: created.id,
        diffSummary: {
          status: created.status,
          priority: created.priority,
          parentType: parentRef?.type ?? null,
          parentId: parentRef?.id ?? null,
          ownerUserId: created.ownerUserId,
          teamId: created.teamId,
          descriptionBytes: Buffer.byteLength(created.description, "utf8"),
        },
        correlationId,
        meta,
      });

      return toTaskDto({
        ...created,
        ownerName: assignment.ownerName,
      });
    });
  } catch (err) {
    const mapped = mapDbError(err, {
      foreignKey: "Referenced record does not exist",
      check: "Task violates a data integrity constraint",
    });
    if (mapped) {
      throw mapped;
    }
    throw err;
  }
}

export async function updateTaskForActor(
  actor: TenantActor,
  taskId: string,
  input: UpdateTaskInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<TaskDto> {
  assertUuidOrNotFound(taskId);

  try {
    return await db.transaction(async (tx) => {
      const existing = await findTaskById(tx, actor, taskId);
      if (!existing) {
        throw notFound("Task not found", "TASK_NOT_FOUND");
      }

      const nextCompanyId =
        input.companyId !== undefined ? input.companyId : existing.companyId;
      const nextContactId =
        input.contactId !== undefined ? input.contactId : existing.contactId;
      const nextLeadId =
        input.leadId !== undefined ? input.leadId : existing.leadId;
      const nextDealId =
        input.dealId !== undefined ? input.dealId : existing.dealId;

      const parentCount =
        (nextCompanyId ? 1 : 0) +
        (nextContactId ? 1 : 0) +
        (nextLeadId ? 1 : 0) +
        (nextDealId ? 1 : 0);

      if (parentCount > 1) {
        throw badRequest(
          "At most one parent record (companyId, contactId, leadId, or dealId) may be linked",
          "VALIDATION_ERROR",
          {
            companyId: [
              "At most one parent record (companyId, contactId, leadId, or dealId) may be linked",
            ],
          },
        );
      }

      const nextParentRef = resolveActivityParentRef({
        companyId: nextCompanyId,
        contactId: nextContactId,
        leadId: nextLeadId,
        dealId: nextDealId,
      });
      if (nextParentRef) {
        await assertParentInScope(tx, actor, nextParentRef);
      }

      const assignmentNeeded =
        input.ownerUserId !== undefined || input.teamId !== undefined;
      const assignment = assignmentNeeded
        ? await resolveTaskAssignment(
            tx,
            actor,
            input.ownerUserId,
            input.teamId,
            {
              ownerUserId: existing.ownerUserId,
              teamId: existing.teamId,
            },
          )
        : {
            ownerUserId: existing.ownerUserId,
            teamId: existing.teamId,
            ownerName: existing.ownerName,
          };

      const now = new Date();
      const changedFields: string[] = [];
      const patch: Parameters<typeof updateTaskById>[3] = {
        updatedAt: now,
      };

      if (input.title !== undefined && input.title !== existing.title) {
        patch.title = input.title;
        changedFields.push("title");
      }
      if (
        input.description !== undefined &&
        input.description !== existing.description
      ) {
        patch.description = input.description;
        changedFields.push("description");
      }
      if (
        input.priority !== undefined &&
        input.priority !== existing.priority
      ) {
        patch.priority = input.priority;
        changedFields.push("priority");
      }
      if (input.dueAt !== undefined) {
        const nextDueAt = input.dueAt ? new Date(input.dueAt) : null;
        if (nextDueAt?.getTime() !== existing.dueAt?.getTime()) {
          patch.dueAt = nextDueAt;
          changedFields.push("dueAt");
        }
      }
      if (input.unsnooze === true) {
        if (existing.snoozedUntil !== null) {
          patch.snoozedUntil = null;
          changedFields.push("snoozedUntil");
        }
      } else if (input.snoozedUntil !== undefined) {
        const nextSnoozedUntil = input.snoozedUntil
          ? new Date(input.snoozedUntil)
          : null;
        if (nextSnoozedUntil?.getTime() !== existing.snoozedUntil?.getTime()) {
          patch.snoozedUntil = nextSnoozedUntil;
          changedFields.push("snoozedUntil");
        }
      }
      if (input.companyId !== undefined && input.companyId !== existing.companyId) {
        patch.companyId = input.companyId;
        changedFields.push("companyId");
      }
      if (input.contactId !== undefined && input.contactId !== existing.contactId) {
        patch.contactId = input.contactId;
        changedFields.push("contactId");
      }
      if (input.leadId !== undefined && input.leadId !== existing.leadId) {
        patch.leadId = input.leadId;
        changedFields.push("leadId");
      }
      if (input.dealId !== undefined && input.dealId !== existing.dealId) {
        patch.dealId = input.dealId;
        changedFields.push("dealId");
      }
      if (assignment.ownerUserId !== existing.ownerUserId) {
        patch.ownerUserId = assignment.ownerUserId;
        changedFields.push("ownerUserId");
      }
      if (assignment.teamId !== existing.teamId) {
        patch.teamId = assignment.teamId;
        changedFields.push("teamId");
      }

      let becameCompleted = false;
      if (input.status !== undefined && input.status !== existing.status) {
        patch.status = input.status;
        changedFields.push("status");
        if (input.status === "completed") {
          patch.completedAt = now;
          patch.completedByUserId = actor.userId;
          becameCompleted = true;
        } else {
          patch.completedAt = null;
          patch.completedByUserId = null;
        }
      }

      const updated = await updateTaskById(tx, actor, taskId, patch);
      if (!updated) {
        throw notFound("Task not found", "TASK_NOT_FOUND");
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: becameCompleted ? "task.completed" : "task.updated",
        entityType: "task",
        entityId: updated.id,
        diffSummary: {
          changedFields,
          previousStatus: existing.status,
          status: updated.status,
          ...(changedFields.includes("description")
            ? {
                previousDescriptionBytes: Buffer.byteLength(
                  existing.description,
                  "utf8",
                ),
                nextDescriptionBytes: Buffer.byteLength(
                  updated.description,
                  "utf8",
                ),
              }
            : {}),
        },
        correlationId,
        meta,
      });

      return toTaskDto({
        ...updated,
        ownerName: assignment.ownerName,
      });
    });
  } catch (err) {
    const mapped = mapDbError(err, {
      foreignKey: "Referenced record does not exist",
      check: "Task violates a data integrity constraint",
    });
    if (mapped) {
      throw mapped;
    }
    throw err;
  }
}

export async function deleteTaskForActor(
  actor: TenantActor,
  taskId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<{ deleted: true; id: string }> {
  assertUuidOrNotFound(taskId);

  return db.transaction(async (tx) => {
    const existing = await findTaskById(tx, actor, taskId);
    if (!existing) {
      throw notFound("Task not found", "TASK_NOT_FOUND");
    }

    const deleted = await deleteTaskById(tx, actor, taskId);
    if (!deleted) {
      throw notFound("Task not found", "TASK_NOT_FOUND");
    }

    const parentRef = resolveActivityParentRef(deleted);

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "task.deleted",
      entityType: "task",
      entityId: deleted.id,
      diffSummary: {
        status: deleted.status,
        priority: deleted.priority,
        parentType: parentRef?.type ?? null,
        parentId: parentRef?.id ?? null,
        descriptionBytes: Buffer.byteLength(deleted.description, "utf8"),
      },
      correlationId,
      meta,
    });

    return { deleted: true, id: deleted.id };
  });
}
