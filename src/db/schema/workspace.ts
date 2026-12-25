import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import {
  membershipStatusValues,
  themePreferenceValues,
  workspaceRoleValues,
} from "./enums";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const roleListSql = workspaceRoleValues.map((r) => `'${r}'`).join(", ");
const statusListSql = membershipStatusValues.map((s) => `'${s}'`).join(", ");
const themeListSql = themePreferenceValues.map((t) => `'${t}'`).join(", ");

export const tenants = sqliteTable("tenants", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  defaultCurrency: text("default_currency").notNull().default("USD"),
  repCsvExportEnabled: integer("rep_csv_export_enabled", { mode: "boolean" })
    .notNull()
    .default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(nowMs),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(nowMs),
});

export const teams = sqliteTable(
  "teams",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    uniqueIndex("teams_tenant_lower_name_uidx").on(
      table.tenantId,
      sql`lower(${table.name})`,
    ),
    unique("teams_tenant_id_id_uniq").on(table.tenantId, table.id),
  ],
);

export const memberships = sqliteTable(
  "memberships",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: workspaceRoleValues }).notNull(),
    teamId: text("team_id"),
    status: text("status", { enum: membershipStatusValues })
      .notNull()
      .default("ACTIVE"),
    themePreference: text("theme_preference", { enum: themePreferenceValues })
      .notNull()
      .default("system"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check("memberships_role_check", sql.raw(`"role" IN (${roleListSql})`)),
    check(
      "memberships_status_check",
      sql.raw(`"status" IN (${statusListSql})`),
    ),
    check(
      "memberships_theme_check",
      sql.raw(`"theme_preference" IN (${themeListSql})`),
    ),
    // Composite FK guarantees team_id belongs to the same tenant_id at the DB layer.
    foreignKey({
      name: "memberships_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }),
    uniqueIndex("memberships_tenant_user_uidx").on(table.tenantId, table.userId),
    index("memberships_user_status_idx").on(table.userId, table.status),
    index("memberships_tenant_role_status_idx").on(
      table.tenantId,
      table.role,
      table.status,
    ),
    index("memberships_tenant_team_idx").on(table.tenantId, table.teamId),
  ],
);

export const workspaceInvites = sqliteTable(
  "workspace_invites",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    emailNormalized: text("email_normalized").notNull(),
    role: text("role", { enum: workspaceRoleValues }).notNull(),
    teamId: text("team_id"),
    tokenHash: text("token_hash").notNull().unique(),
    invitedByUserId: text("invited_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check(
      "workspace_invites_role_check",
      sql.raw(`"role" IN (${roleListSql})`),
    ),
    foreignKey({
      name: "workspace_invites_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }),
    uniqueIndex("workspace_invites_pending_email_uidx")
      .on(table.tenantId, table.emailNormalized)
      .where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
    index("workspace_invites_tenant_expires_idx").on(
      table.tenantId,
      sql`${table.expiresAt} DESC`,
    ),
  ],
);

export type TenantRow = typeof tenants.$inferSelect;
export type TeamRow = typeof teams.$inferSelect;
export type MembershipRow = typeof memberships.$inferSelect;
export type WorkspaceInviteRow = typeof workspaceInvites.$inferSelect;
