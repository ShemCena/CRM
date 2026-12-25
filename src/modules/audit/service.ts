import { z } from "zod";
import { getDb } from "@/db";
import type { AuditAction, AuditLogRow, WorkspaceRole } from "@/db/schema";
import { hashIp } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { badRequest } from "@/lib/errors";
import { buildCursorPage, decodeCursor } from "@/lib/pagination";
import {
  toAuditLogDto,
  type AuditPageDto,
  type AuditQueryInput,
} from "./dto";
import { redactAuditDiff } from "./redactor";
import { insertAuditLog, listAuditLogs, type DbExecutor } from "./repository";

const uuidSchema = z.uuid();

export interface RequestAuditMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export interface RecordAuditEventInput {
  tenantId: string;
  actorUserId: string | null;
  actorRole: WorkspaceRole | null;
  actorTeamId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  diffSummary?: Record<string, unknown>;
  correlationId: string;
  meta?: RequestAuditMeta;
}

export function extractRequestAuditMeta(
  req: { headers: Pick<Headers, "get"> },
): RequestAuditMeta {
  const cfIp = req.headers.get("cf-connecting-ip")?.trim() || null;
  const realIp = req.headers.get("x-real-ip")?.trim() || null;
  const forwarded = req.headers.get("x-forwarded-for");
  const forwardedHops = forwarded
    ? forwarded
        .split(",")
        .map((hop) => hop.trim())
        .filter((hop) => hop.length > 0)
    : [];
  const rightmostForwardedIp =
    forwardedHops.length > 0
      ? forwardedHops[forwardedHops.length - 1]!
      : null;

  const rawIp = cfIp || realIp || rightmostForwardedIp || null;
  const rawUa = req.headers.get("user-agent")?.trim() || null;

  return {
    ip: rawIp,
    userAgent: rawUa ? rawUa.slice(0, 512) : null,
  };
}

export async function recordAuditEvent(
  executor: DbExecutor,
  input: RecordAuditEventInput,
): Promise<AuditLogRow> {
  const redactedDiff = redactAuditDiff(input.diffSummary ?? {});
  const ipHash = input.meta?.ip
    ? hashIp(input.meta.ip, getEnv().AUDIT_IP_SALT)
    : null;
  const userAgent = input.meta?.userAgent
    ? input.meta.userAgent.slice(0, 512)
    : null;

  return insertAuditLog(executor, {
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    actorTeamId: input.actorTeamId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    diffSummary: redactedDiff,
    correlationId: input.correlationId,
    ipHash,
    userAgent,
  });
}

export async function queryAuditLogs(
  tenantId: string,
  query: AuditQueryInput,
  executor?: DbExecutor,
): Promise<AuditPageDto> {
  let cursor: { createdAt: Date; id: string } | undefined;
  if (query.cursor) {
    const decoded = decodeCursor(query.cursor);
    if (!uuidSchema.safeParse(decoded.id).success) {
      throw badRequest("Malformed cursor", "INVALID_CURSOR");
    }
    cursor = {
      createdAt: new Date(decoded.createdAt),
      id: decoded.id,
    };
  }

  const from = query.from ? new Date(query.from) : undefined;
  const to = query.to ? new Date(query.to) : undefined;
  if (from && to && from.getTime() > to.getTime()) {
    throw badRequest("Invalid date range: 'from' must be before 'to'", "INVALID_DATE_RANGE");
  }

  const rows = await listAuditLogs(executor ?? getDb(), {
    tenantId,
    limit: query.limit,
    cursor,
    action: query.action,
    entityType: query.entityType,
    entityId: query.entityId,
    actorUserId: query.actorUserId,
    from,
    to,
  });

  const page = buildCursorPage(rows, query.limit, (row) => ({
    createdAt: row.createdAt,
    id: row.id,
  }));

  return {
    items: page.items.map(toAuditLogDto),
    nextCursor: page.nextCursor,
  };
}
