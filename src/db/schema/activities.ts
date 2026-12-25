import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { companies, contacts, leads } from "./crm";
import {
  activityTypeValues,
  taskPriorityValues,
  taskStatusValues,
} from "./enums";
import { deals } from "./pipeline";
import { teams, tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const activityTypeListSql = activityTypeValues.map((v) => `'${v}'`).join(", ");
const taskStatusListSql = taskStatusValues.map((v) => `'${v}'`).join(", ");
const taskPriorityListSql = taskPriorityValues.map((v) => `'${v}'`).join(", ");

export const activities = sqliteTable(
  "activities",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    activityType: text("activity_type", { enum: activityTypeValues }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull().default(""),
    occurredAt: integer("occurred_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    companyId: text("company_id"),
    contactId: text("contact_id"),
    leadId: text("lead_id"),
    dealId: text("deal_id"),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "restrict",
    }),
    teamId: text("team_id"),
    metadata: text("metadata", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    foreignKey({
      name: "activities_tenant_company_fk",
      columns: [table.tenantId, table.companyId],
      foreignColumns: [companies.tenantId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "activities_tenant_contact_fk",
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "activities_tenant_lead_fk",
      columns: [table.tenantId, table.leadId],
      foreignColumns: [leads.tenantId, leads.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "activities_tenant_deal_fk",
      columns: [table.tenantId, table.dealId],
      foreignColumns: [deals.tenantId, deals.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "activities_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }).onDelete("restrict"),
    check(
      "activities_type_check",
      sql.raw(`"activity_type" IN (${activityTypeListSql})`),
    ),
    check(
      "activities_single_target_check",
      sql.raw(
        `(("company_id" IS NOT NULL) + ("contact_id" IS NOT NULL) + ("lead_id" IS NOT NULL) + ("deal_id" IS NOT NULL)) = 1`,
      ),
    ),
    check(
      "activities_metadata_check",
      sql.raw(`json_valid("metadata") AND json_type("metadata") = 'object'`),
    ),
    index("activities_tenant_company_occurred_idx")
      .on(
        table.tenantId,
        table.companyId,
        sql`${table.occurredAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.companyId} IS NOT NULL`),
    index("activities_tenant_contact_occurred_idx")
      .on(
        table.tenantId,
        table.contactId,
        sql`${table.occurredAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.contactId} IS NOT NULL`),
    index("activities_tenant_lead_occurred_idx")
      .on(
        table.tenantId,
        table.leadId,
        sql`${table.occurredAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.leadId} IS NOT NULL`),
    index("activities_tenant_deal_occurred_idx")
      .on(
        table.tenantId,
        table.dealId,
        sql`${table.occurredAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.dealId} IS NOT NULL`),
    index("activities_tenant_occurred_idx").on(
      table.tenantId,
      sql`${table.occurredAt} DESC`,
      sql`${table.id} DESC`,
    ),
  ],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: taskStatusValues })
      .notNull()
      .default("open"),
    priority: text("priority", { enum: taskPriorityValues })
      .notNull()
      .default("medium"),
    dueAt: integer("due_at", { mode: "timestamp_ms" }),
    snoozedUntil: integer("snoozed_until", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
    completedByUserId: text("completed_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    companyId: text("company_id"),
    contactId: text("contact_id"),
    leadId: text("lead_id"),
    dealId: text("deal_id"),
    ownerUserId: text("owner_user_id").references(() => user.id, {
      onDelete: "restrict",
    }),
    teamId: text("team_id"),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    foreignKey({
      name: "tasks_tenant_company_fk",
      columns: [table.tenantId, table.companyId],
      foreignColumns: [companies.tenantId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_tenant_contact_fk",
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_tenant_lead_fk",
      columns: [table.tenantId, table.leadId],
      foreignColumns: [leads.tenantId, leads.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_tenant_deal_fk",
      columns: [table.tenantId, table.dealId],
      foreignColumns: [deals.tenantId, deals.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }).onDelete("restrict"),
    check("tasks_status_check", sql.raw(`"status" IN (${taskStatusListSql})`)),
    check(
      "tasks_priority_check",
      sql.raw(`"priority" IN (${taskPriorityListSql})`),
    ),
    check(
      "tasks_single_target_check",
      sql.raw(
        `(("company_id" IS NOT NULL) + ("contact_id" IS NOT NULL) + ("lead_id" IS NOT NULL) + ("deal_id" IS NOT NULL)) <= 1`,
      ),
    ),
    check(
      "tasks_completed_at_check",
      sql.raw(`("status" = 'completed') = ("completed_at" IS NOT NULL)`),
    ),
    index("tasks_tenant_status_due_idx").on(
      table.tenantId,
      table.status,
      table.dueAt,
      table.id,
    ),
    index("tasks_tenant_owner_status_due_idx").on(
      table.tenantId,
      table.ownerUserId,
      table.status,
      table.dueAt,
      table.id,
    ),
    index("tasks_tenant_team_status_due_idx").on(
      table.tenantId,
      table.teamId,
      table.status,
      table.dueAt,
      table.id,
    ),
    index("tasks_tenant_company_idx")
      .on(table.tenantId, table.companyId)
      .where(sql`${table.companyId} IS NOT NULL`),
    index("tasks_tenant_contact_idx")
      .on(table.tenantId, table.contactId)
      .where(sql`${table.contactId} IS NOT NULL`),
    index("tasks_tenant_lead_idx")
      .on(table.tenantId, table.leadId)
      .where(sql`${table.leadId} IS NOT NULL`),
    index("tasks_tenant_deal_idx")
      .on(table.tenantId, table.dealId)
      .where(sql`${table.dealId} IS NOT NULL`),
  ],
);

export type ActivityRow = typeof activities.$inferSelect;
export type NewActivityRow = typeof activities.$inferInsert;
export type TaskRow = typeof tasks.$inferSelect;
export type NewTaskRow = typeof tasks.$inferInsert;
