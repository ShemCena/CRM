import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { auditActionValues, workspaceRoleValues } from "./enums";
import { tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const roleListSql = workspaceRoleValues.map((r) => `'${r}'`).join(", ");
const actionListSql = auditActionValues.map((a) => `'${a}'`).join(", ");

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "restrict" }),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    actorRole: text("actor_role", { enum: workspaceRoleValues }),
    actorTeamId: text("actor_team_id"),
    action: text("action", { enum: auditActionValues }).notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    diffSummary: text("diff_summary", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    correlationId: text("correlation_id").notNull(),
    ipHash: text("ip_hash"),
    userAgent: text("user_agent"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check(
      "audit_logs_actor_role_check",
      sql.raw(`"actor_role" IS NULL OR "actor_role" IN (${roleListSql})`),
    ),
    check("audit_logs_action_check", sql.raw(`"action" IN (${actionListSql})`)),
    index("audit_logs_tenant_created_id_idx").on(
      table.tenantId,
      sql`${table.createdAt} DESC`,
      sql`${table.id} DESC`,
    ),
    index("audit_logs_tenant_entity_created_idx").on(
      table.tenantId,
      table.entityType,
      table.entityId,
      sql`${table.createdAt} DESC`,
    ),
    index("audit_logs_tenant_action_created_idx").on(
      table.tenantId,
      table.action,
      sql`${table.createdAt} DESC`,
    ),
  ],
);

export type AuditLogRow = typeof auditLogs.$inferSelect;
export type NewAuditLogRow = typeof auditLogs.$inferInsert;
