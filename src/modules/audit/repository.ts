import { and, desc, eq, gte, lt, lte, or, type SQL } from "drizzle-orm";
import type { Database } from "@/db";
import {
  auditLogs,
  user,
  type AuditAction,
  type AuditLogRow,
  type WorkspaceRole,
} from "@/db/schema";

export interface AuditLogWithActorRow extends AuditLogRow {
  actorName: string | null;
  actorEmail: string | null;
}

export type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DbExecutor = Database | DbTransaction;

export interface InsertAuditLogParams {
  tenantId: string;
  actorUserId: string | null;
  actorRole: WorkspaceRole | null;
  actorTeamId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  diffSummary: Record<string, unknown>;
  correlationId: string;
  ipHash: string | null;
  userAgent: string | null;
}

export interface ListAuditLogsParams {
  tenantId: string;
  limit: number;
  cursor?: { createdAt: Date; id: string };
  action?: AuditAction;
  entityType?: string;
  entityId?: string;
  actorUserId?: string;
  from?: Date;
  to?: Date;
}

/**
 * Append-only audit repository: insert and cursor-paginated list only.
 * UPDATE and DELETE are intentionally omitted and blocked by DB trigger.
 */
export async function insertAuditLog(
  executor: DbExecutor,
  params: InsertAuditLogParams,
): Promise<AuditLogRow> {
  const [row] = await executor
    .insert(auditLogs)
    .values({
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      actorTeamId: params.actorTeamId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      diffSummary: params.diffSummary,
      correlationId: params.correlationId,
      ipHash: params.ipHash,
      userAgent: params.userAgent,
    })
    .returning();

  if (!row) {
    throw new Error("Failed to insert audit log entry");
  }
  return row;
}

export async function listAuditLogs(
  executor: DbExecutor,
  params: ListAuditLogsParams,
): Promise<AuditLogWithActorRow[]> {
  const conditions: SQL[] = [eq(auditLogs.tenantId, params.tenantId)];

  if (params.action) {
    conditions.push(eq(auditLogs.action, params.action));
  }
  if (params.entityType) {
    conditions.push(eq(auditLogs.entityType, params.entityType));
  }
  if (params.entityId) {
    conditions.push(eq(auditLogs.entityId, params.entityId));
  }
  if (params.actorUserId) {
    conditions.push(eq(auditLogs.actorUserId, params.actorUserId));
  }
  if (params.from) {
    conditions.push(gte(auditLogs.createdAt, params.from));
  }
  if (params.to) {
    conditions.push(lte(auditLogs.createdAt, params.to));
  }
  if (params.cursor) {
    const cursorClause = or(
      lt(auditLogs.createdAt, params.cursor.createdAt),
      and(
        eq(auditLogs.createdAt, params.cursor.createdAt),
        lt(auditLogs.id, params.cursor.id),
      ),
    );
    if (cursorClause) {
      conditions.push(cursorClause);
    }
  }

  return executor
    .select({
      id: auditLogs.id,
      tenantId: auditLogs.tenantId,
      actorUserId: auditLogs.actorUserId,
      actorRole: auditLogs.actorRole,
      actorTeamId: auditLogs.actorTeamId,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      diffSummary: auditLogs.diffSummary,
      correlationId: auditLogs.correlationId,
      ipHash: auditLogs.ipHash,
      userAgent: auditLogs.userAgent,
      createdAt: auditLogs.createdAt,
      actorName: user.name,
      actorEmail: user.email,
    })
    .from(auditLogs)
    .leftJoin(user, eq(auditLogs.actorUserId, user.id))
    .where(and(...conditions))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(params.limit + 1);
}
