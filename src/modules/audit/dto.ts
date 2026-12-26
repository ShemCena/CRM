import { z } from "zod";
import {
  auditActionValues,
  type AuditAction,
  type AuditLogRow,
  type WorkspaceRole,
} from "@/db/schema";

export const auditQuerySchema = z
  .object({
    cursor: z.string().min(1).max(256).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    action: z.enum(auditActionValues).optional(),
    entityType: z.string().trim().min(1).max(64).optional(),
    entityId: z.string().trim().min(1).max(128).optional(),
    actorUserId: z.string().trim().min(1).max(128).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();

export type AuditQueryInput = z.infer<typeof auditQuerySchema>;

export interface AuditLogDto {
  id: string;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  actorRole: WorkspaceRole | null;
  actorTeamId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  diffSummary: Record<string, unknown>;
  correlationId: string;
  createdAt: string;
}

export interface AuditPageDto {
  items: AuditLogDto[];
  nextCursor: string | null;
}

export type AuditLogWithActorRow = AuditLogRow & {
  actorName?: string | null;
  actorEmail?: string | null;
};

export function toAuditLogDto(row: AuditLogWithActorRow): AuditLogDto {
  return {
    id: row.id,
    actorUserId: row.actorUserId,
    actorName: row.actorName ?? null,
    actorEmail: row.actorEmail ?? null,
    actorRole: row.actorRole,
    actorTeamId: row.actorTeamId,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    diffSummary: row.diffSummary,
    correlationId: row.correlationId,
    createdAt: row.createdAt.toISOString(),
  };
}
