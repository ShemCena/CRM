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
import { companies, contacts } from "./crm";
import { dealStatusValues } from "./enums";
import { teams, tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const dealStatusListSql = dealStatusValues.map((v) => `'${v}'`).join(", ");

export const pipelines = sqliteTable(
  "pipelines",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    isDefault: integer("is_default", { mode: "boolean" })
      .notNull()
      .default(false),
    currency: text("currency").notNull().default("USD"),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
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
    unique("pipelines_tenant_id_id_uniq").on(table.tenantId, table.id),
    check(
      "pipelines_currency_check",
      sql.raw(`length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'`),
    ),
    uniqueIndex("pipelines_tenant_lower_name_uidx").on(
      table.tenantId,
      sql`lower(${table.name})`,
    ),
    uniqueIndex("pipelines_tenant_default_uidx")
      .on(table.tenantId)
      .where(sql`${table.isDefault} = 1 AND ${table.archivedAt} IS NULL`),
  ],
);

export const pipelineStages = sqliteTable(
  "pipeline_stages",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    pipelineId: text("pipeline_id").notNull(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    probability: integer("probability").notNull().default(0),
    isWon: integer("is_won", { mode: "boolean" }).notNull().default(false),
    isLost: integer("is_lost", { mode: "boolean" }).notNull().default(false),
    color: text("color").notNull().default("slate"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    unique("pipeline_stages_tenant_pipeline_id_uniq").on(
      table.tenantId,
      table.pipelineId,
      table.id,
    ),
    foreignKey({
      name: "pipeline_stages_tenant_pipeline_fk",
      columns: [table.tenantId, table.pipelineId],
      foreignColumns: [pipelines.tenantId, pipelines.id],
    }).onDelete("restrict"),
    check(
      "pipeline_stages_probability_check",
      sql.raw(`"probability" >= 0 AND "probability" <= 100`),
    ),
    check(
      "pipeline_stages_terminal_check",
      sql.raw(`NOT ("is_won" = 1 AND "is_lost" = 1)`),
    ),
    uniqueIndex("pipeline_stages_tenant_pipeline_lower_name_uidx").on(
      table.tenantId,
      table.pipelineId,
      sql`lower(${table.name})`,
    ),
    index("pipeline_stages_tenant_pipeline_order_idx").on(
      table.tenantId,
      table.pipelineId,
      table.sortOrder,
      table.id,
    ),
  ],
);

export const deals = sqliteTable(
  "deals",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    pipelineId: text("pipeline_id").notNull(),
    stageId: text("stage_id").notNull(),
    companyId: text("company_id"),
    primaryContactId: text("primary_contact_id"),
    title: text("title").notNull(),
    valueCents: integer("value_cents").notNull().default(0),
    currency: text("currency").notNull().default("USD"),
    status: text("status", { enum: dealStatusValues })
      .notNull()
      .default("open"),
    position: integer("position").notNull().default(0),
    expectedCloseDate: text("expected_close_date"),
    snoozedUntil: integer("snoozed_until", { mode: "timestamp_ms" }),
    stageEnteredAt: integer("stage_entered_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
    lostReason: text("lost_reason"),
    ownerUserId: text("owner_user_id").references(() => user.id, {
      onDelete: "restrict",
    }),
    teamId: text("team_id"),
    customFields: text("custom_fields", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    externalSource: text("external_source"),
    externalId: text("external_id"),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    deletedByUserId: text("deleted_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    unique("deals_tenant_id_id_uniq").on(table.tenantId, table.id),
    foreignKey({
      name: "deals_tenant_pipeline_fk",
      columns: [table.tenantId, table.pipelineId],
      foreignColumns: [pipelines.tenantId, pipelines.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deals_tenant_pipeline_stage_fk",
      columns: [table.tenantId, table.pipelineId, table.stageId],
      foreignColumns: [
        pipelineStages.tenantId,
        pipelineStages.pipelineId,
        pipelineStages.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "deals_tenant_company_fk",
      columns: [table.tenantId, table.companyId],
      foreignColumns: [companies.tenantId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deals_tenant_primary_contact_fk",
      columns: [table.tenantId, table.primaryContactId],
      foreignColumns: [contacts.tenantId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deals_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }).onDelete("restrict"),
    check("deals_status_check", sql.raw(`"status" IN (${dealStatusListSql})`)),
    check(
      "deals_value_cents_check",
      sql.raw(
        `typeof("value_cents") = 'integer' AND "value_cents" >= 0 AND "value_cents" <= 9007199254740991`,
      ),
    ),
    check(
      "deals_currency_check",
      sql.raw(`length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'`),
    ),
    check(
      "deals_external_pair_check",
      sql.raw(`("external_source" IS NULL) = ("external_id" IS NULL)`),
    ),
    check(
      "deals_closed_at_check",
      sql.raw(`("status" = 'open') = ("closed_at" IS NULL)`),
    ),
    check(
      "deals_custom_fields_check",
      sql.raw(
        `json_valid("custom_fields") AND json_type("custom_fields") = 'object'`,
      ),
    ),
    uniqueIndex("deals_tenant_external_uidx")
      .on(table.tenantId, table.externalSource, table.externalId)
      .where(
        sql`${table.externalSource} IS NOT NULL AND ${table.externalId} IS NOT NULL`,
      ),
    index("deals_tenant_pipeline_stage_pos_idx")
      .on(
        table.tenantId,
        table.pipelineId,
        table.stageId,
        table.position,
        table.id,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("deals_tenant_status_close_idx")
      .on(table.tenantId, table.status, table.expectedCloseDate)
      .where(sql`${table.deletedAt} IS NULL`),
    index("deals_tenant_company_idx")
      .on(table.tenantId, table.companyId)
      .where(sql`${table.deletedAt} IS NULL`),
    index("deals_tenant_team_created_idx")
      .on(
        table.tenantId,
        table.teamId,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("deals_tenant_owner_created_idx")
      .on(
        table.tenantId,
        table.ownerUserId,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("deals_tenant_stage_entered_idx")
      .on(table.tenantId, table.status, table.stageEnteredAt)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

export type PipelineRow = typeof pipelines.$inferSelect;
export type NewPipelineRow = typeof pipelines.$inferInsert;
export type PipelineStageRow = typeof pipelineStages.$inferSelect;
export type NewPipelineStageRow = typeof pipelineStages.$inferInsert;
export type DealRow = typeof deals.$inferSelect;
export type NewDealRow = typeof deals.$inferInsert;
