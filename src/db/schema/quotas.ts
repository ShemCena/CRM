import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { quotaPeriodValues } from "./enums";
import { teams, tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const periodListSql = quotaPeriodValues.map((v) => `'${v}'`).join(", ");

export const salesQuotas = sqliteTable(
  "sales_quotas",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    periodType: text("period_type", { enum: quotaPeriodValues }).notNull(),
    periodStart: text("period_start").notNull(),
    targetCents: integer("target_cents").notNull(),
    currency: text("currency").notNull().default("USD"),
    teamId: text("team_id"),
    ownerUserId: text("owner_user_id").references(() => user.id, {
      onDelete: "cascade",
    }),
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
      name: "sales_quotas_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }).onDelete("restrict"),
    check(
      "sales_quotas_period_type_check",
      sql.raw(`"period_type" IN (${periodListSql})`),
    ),
    check(
      "sales_quotas_period_start_check",
      sql.raw(
        `"period_start" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`,
      ),
    ),
    check(
      "sales_quotas_target_cents_check",
      sql.raw(
        `typeof("target_cents") = 'integer' AND "target_cents" >= 0 AND "target_cents" <= 9007199254740991`,
      ),
    ),
    check(
      "sales_quotas_currency_check",
      sql.raw(`length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'`),
    ),
    check(
      "sales_quotas_scope_xor_check",
      sql.raw(`NOT ("team_id" IS NOT NULL AND "owner_user_id" IS NOT NULL)`),
    ),
    uniqueIndex("sales_quotas_unique_scope_uidx").on(
      table.tenantId,
      table.periodType,
      table.periodStart,
      table.currency,
      sql`coalesce(${table.teamId}, '')`,
      sql`coalesce(${table.ownerUserId}, '')`,
    ),
  ],
);

export type SalesQuotaRow = typeof salesQuotas.$inferSelect;
export type NewSalesQuotaRow = typeof salesQuotas.$inferInsert;
