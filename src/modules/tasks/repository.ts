import {
  and,
  asc,
  desc,
  eq,
  gt,
  isNotNull,
  lt,
  or,
  type SQL,
} from "drizzle-orm";
import {
  memberships,
  tasks,
  teams,
  user,
  type NewTaskRow,
  type TaskPriority,
  type TaskRow,
  type TaskStatus,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";
import {
  buildRecordScopeWhere,
  type RecordActor,
} from "@/modules/auth-rbac/permissions";

export interface TaskWithOwnerRow extends TaskRow {
  ownerName: string | null;
}

const taskSelectWithOwner = {
  id: tasks.id,
  tenantId: tasks.tenantId,
  title: tasks.title,
  description: tasks.description,
  status: tasks.status,
  priority: tasks.priority,
  dueAt: tasks.dueAt,
  snoozedUntil: tasks.snoozedUntil,
  completedAt: tasks.completedAt,
  completedByUserId: tasks.completedByUserId,
  companyId: tasks.companyId,
  contactId: tasks.contactId,
  leadId: tasks.leadId,
  dealId: tasks.dealId,
  ownerUserId: tasks.ownerUserId,
  teamId: tasks.teamId,
  createdByUserId: tasks.createdByUserId,
  createdAt: tasks.createdAt,
  updatedAt: tasks.updatedAt,
  ownerName: user.name,
};

function taskScopeWhere(actor: RecordActor): SQL {
  return buildRecordScopeWhere(actor, {
    tenantId: tasks.tenantId,
    ownerUserId: tasks.ownerUserId,
    teamId: tasks.teamId,
  });
}

export interface ListTasksParams {
  limit: number;
  cursor?: { timestamp: Date; id: string };
  status?: TaskStatus | "snoozed";
  includeSnoozed?: boolean;
  overdueOnly: boolean;
  now: Date;
  priority?: TaskPriority;
  assigneeUserId?: string;
  companyId?: string;
  contactId?: string;
  leadId?: string;
  dealId?: string;
}

export async function listTasks(
  executor: DbExecutor,
  actor: RecordActor,
  params: ListTasksParams,
): Promise<TaskWithOwnerRow[]> {
  const conditions: SQL[] = [taskScopeWhere(actor)];

  if (params.overdueOnly) {
    conditions.push(eq(tasks.status, "open"));
    conditions.push(isNotNull(tasks.dueAt));
    conditions.push(lt(tasks.dueAt, params.now));
  } else if (params.status === "snoozed") {
    conditions.push(eq(tasks.status, "open"));
    conditions.push(isNotNull(tasks.snoozedUntil));
    conditions.push(gt(tasks.snoozedUntil, params.now));
  } else if (params.status) {
    conditions.push(eq(tasks.status, params.status));
  }

  if (params.priority) {
    conditions.push(eq(tasks.priority, params.priority));
  }
  if (params.assigneeUserId) {
    conditions.push(eq(tasks.ownerUserId, params.assigneeUserId));
  }
  if (params.companyId) {
    conditions.push(eq(tasks.companyId, params.companyId));
  }
  if (params.contactId) {
    conditions.push(eq(tasks.contactId, params.contactId));
  }
  if (params.leadId) {
    conditions.push(eq(tasks.leadId, params.leadId));
  }
  if (params.dealId) {
    conditions.push(eq(tasks.dealId, params.dealId));
  }

  if (params.cursor) {
    const cursorClause = params.overdueOnly
      ? or(
          gt(tasks.dueAt, params.cursor.timestamp),
          and(
            eq(tasks.dueAt, params.cursor.timestamp),
            gt(tasks.id, params.cursor.id),
          ),
        )
      : or(
          lt(tasks.createdAt, params.cursor.timestamp),
          and(
            eq(tasks.createdAt, params.cursor.timestamp),
            lt(tasks.id, params.cursor.id),
          ),
        );
    if (cursorClause) {
      conditions.push(cursorClause);
    }
  }

  const orderBy = params.overdueOnly
    ? [asc(tasks.dueAt), asc(tasks.id)]
    : [desc(tasks.createdAt), desc(tasks.id)];

  return executor
    .select(taskSelectWithOwner)
    .from(tasks)
    .leftJoin(user, eq(tasks.ownerUserId, user.id))
    .where(and(...conditions))
    .orderBy(...orderBy)
    .limit(params.limit + 1);
}

export async function findTaskById(
  executor: DbExecutor,
  actor: RecordActor,
  taskId: string,
): Promise<TaskWithOwnerRow | null> {
  const [row] = await executor
    .select(taskSelectWithOwner)
    .from(tasks)
    .leftJoin(user, eq(tasks.ownerUserId, user.id))
    .where(and(eq(tasks.id, taskId), taskScopeWhere(actor)))
    .limit(1);

  return row ?? null;
}

export async function findActiveMemberInTenant(
  executor: DbExecutor,
  tenantId: string,
  userId: string,
): Promise<{ userId: string; teamId: string | null; name: string } | null> {
  const [row] = await executor
    .select({
      userId: memberships.userId,
      teamId: memberships.teamId,
      name: user.name,
    })
    .from(memberships)
    .innerJoin(user, eq(memberships.userId, user.id))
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

export async function insertTask(
  executor: DbExecutor,
  values: NewTaskRow,
): Promise<TaskRow> {
  const [row] = await executor.insert(tasks).values(values).returning();
  if (!row) {
    throw new Error("Failed to insert task");
  }
  return row;
}

export async function updateTaskById(
  executor: DbExecutor,
  actor: RecordActor,
  taskId: string,
  values: Partial<
    Pick<
      NewTaskRow,
      | "title"
      | "description"
      | "status"
      | "priority"
      | "dueAt"
      | "snoozedUntil"
      | "completedAt"
      | "completedByUserId"
      | "companyId"
      | "contactId"
      | "leadId"
      | "dealId"
      | "ownerUserId"
      | "teamId"
      | "updatedAt"
    >
  >,
): Promise<TaskRow | null> {
  const [row] = await executor
    .update(tasks)
    .set(values)
    .where(and(eq(tasks.id, taskId), taskScopeWhere(actor)))
    .returning();
  return row ?? null;
}

export async function deleteTaskById(
  executor: DbExecutor,
  actor: RecordActor,
  taskId: string,
): Promise<TaskRow | null> {
  const [row] = await executor
    .delete(tasks)
    .where(and(eq(tasks.id, taskId), taskScopeWhere(actor)))
    .returning();
  return row ?? null;
}
