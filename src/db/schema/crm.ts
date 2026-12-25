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
import { contactLifecycleStatusValues, leadStatusValues } from "./enums";
import { deals } from "./pipeline";
import { teams, tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const lifecycleListSql = contactLifecycleStatusValues
  .map((v) => `'${v}'`)
  .join(", ");
const leadStatusListSql = leadStatusValues.map((v) => `'${v}'`).join(", ");

export const companies = sqliteTable(
  "companies",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    domain: text("domain"),
    industry: text("industry"),
    employeeCount: integer("employee_count"),
    annualRevenueCents: integer("annual_revenue_cents"),
    currency: text("currency").notNull().default("USD"),
    websiteUrl: text("website_url"),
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
    unique("companies_tenant_id_id_uniq").on(table.tenantId, table.id),
    foreignKey({
      name: "companies_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }).onDelete("restrict"),
    check(
      "companies_employee_count_check",
      sql.raw(`"employee_count" IS NULL OR "employee_count" >= 0`),
    ),
    check(
      "companies_annual_revenue_cents_check",
      sql.raw(
        `"annual_revenue_cents" IS NULL OR (typeof("annual_revenue_cents") = 'integer' AND "annual_revenue_cents" >= 0 AND "annual_revenue_cents" <= 9007199254740991)`,
      ),
    ),
    check(
      "companies_currency_check",
      sql.raw(`length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'`),
    ),
    check(
      "companies_external_pair_check",
      sql.raw(`("external_source" IS NULL) = ("external_id" IS NULL)`),
    ),
    check(
      "companies_custom_fields_check",
      sql.raw(
        `json_valid("custom_fields") AND json_type("custom_fields") = 'object'`,
      ),
    ),
    uniqueIndex("companies_tenant_lower_domain_uidx")
      .on(table.tenantId, sql`lower(${table.domain})`)
      .where(sql`${table.domain} IS NOT NULL AND ${table.deletedAt} IS NULL`),
    uniqueIndex("companies_tenant_external_uidx")
      .on(table.tenantId, table.externalSource, table.externalId)
      .where(
        sql`${table.externalSource} IS NOT NULL AND ${table.externalId} IS NOT NULL`,
      ),
    index("companies_tenant_created_id_idx")
      .on(table.tenantId, sql`${table.createdAt} DESC`, sql`${table.id} DESC`)
      .where(sql`${table.deletedAt} IS NULL`),
    index("companies_tenant_team_created_idx")
      .on(
        table.tenantId,
        table.teamId,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("companies_tenant_owner_created_idx")
      .on(
        table.tenantId,
        table.ownerUserId,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

export const contacts = sqliteTable(
  "contacts",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    companyId: text("company_id"),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull().default(""),
    email: text("email"),
    phone: text("phone"),
    jobTitle: text("job_title"),
    lifecycleStatus: text("lifecycle_status", {
      enum: contactLifecycleStatusValues,
    })
      .notNull()
      .default("lead"),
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
    unique("contacts_tenant_id_id_uniq").on(table.tenantId, table.id),
    foreignKey({
      name: "contacts_tenant_company_fk",
      columns: [table.tenantId, table.companyId],
      foreignColumns: [companies.tenantId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "contacts_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }).onDelete("restrict"),
    check(
      "contacts_lifecycle_status_check",
      sql.raw(`"lifecycle_status" IN (${lifecycleListSql})`),
    ),
    check(
      "contacts_external_pair_check",
      sql.raw(`("external_source" IS NULL) = ("external_id" IS NULL)`),
    ),
    check(
      "contacts_custom_fields_check",
      sql.raw(
        `json_valid("custom_fields") AND json_type("custom_fields") = 'object'`,
      ),
    ),
    uniqueIndex("contacts_tenant_lower_email_uidx")
      .on(table.tenantId, sql`lower(${table.email})`)
      .where(sql`${table.email} IS NOT NULL AND ${table.deletedAt} IS NULL`),
    uniqueIndex("contacts_tenant_external_uidx")
      .on(table.tenantId, table.externalSource, table.externalId)
      .where(
        sql`${table.externalSource} IS NOT NULL AND ${table.externalId} IS NOT NULL`,
      ),
    index("contacts_tenant_company_idx")
      .on(table.tenantId, table.companyId)
      .where(sql`${table.deletedAt} IS NULL`),
    index("contacts_tenant_lifecycle_created_idx")
      .on(
        table.tenantId,
        table.lifecycleStatus,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("contacts_tenant_team_created_idx")
      .on(
        table.tenantId,
        table.teamId,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("contacts_tenant_owner_created_idx")
      .on(
        table.tenantId,
        table.ownerUserId,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("contacts_tenant_created_id_idx")
      .on(table.tenantId, sql`${table.createdAt} DESC`, sql`${table.id} DESC`)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

export const leads = sqliteTable(
  "leads",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    status: text("status", { enum: leadStatusValues })
      .notNull()
      .default("new"),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull().default(""),
    email: text("email"),
    phone: text("phone"),
    companyName: text("company_name"),
    companyDomain: text("company_domain"),
    jobTitle: text("job_title"),
    source: text("source"),
    estimatedValueCents: integer("estimated_value_cents"),
    currency: text("currency").notNull().default("USD"),
    disqualifiedReason: text("disqualified_reason"),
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
    convertedAt: integer("converted_at", { mode: "timestamp_ms" }),
    convertedByUserId: text("converted_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    convertedCompanyId: text("converted_company_id"),
    convertedContactId: text("converted_contact_id"),
    convertedDealId: text("converted_deal_id"),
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
    unique("leads_tenant_id_id_uniq").on(table.tenantId, table.id),
    foreignKey({
      name: "leads_tenant_team_fk",
      columns: [table.tenantId, table.teamId],
      foreignColumns: [teams.tenantId, teams.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "leads_tenant_converted_company_fk",
      columns: [table.tenantId, table.convertedCompanyId],
      foreignColumns: [companies.tenantId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "leads_tenant_converted_contact_fk",
      columns: [table.tenantId, table.convertedContactId],
      foreignColumns: [contacts.tenantId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "leads_tenant_converted_deal_fk",
      columns: [table.tenantId, table.convertedDealId],
      foreignColumns: [deals.tenantId, deals.id],
    }).onDelete("restrict"),
    check("leads_status_check", sql.raw(`"status" IN (${leadStatusListSql})`)),
    check(
      "leads_estimated_value_cents_check",
      sql.raw(
        `"estimated_value_cents" IS NULL OR (typeof("estimated_value_cents") = 'integer' AND "estimated_value_cents" >= 0 AND "estimated_value_cents" <= 9007199254740991)`,
      ),
    ),
    check(
      "leads_currency_check",
      sql.raw(`length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'`),
    ),
    check(
      "leads_external_pair_check",
      sql.raw(`("external_source" IS NULL) = ("external_id" IS NULL)`),
    ),
    check(
      "leads_converted_at_check",
      sql.raw(`("status" = 'converted') = ("converted_at" IS NOT NULL)`),
    ),
    check(
      "leads_custom_fields_check",
      sql.raw(
        `json_valid("custom_fields") AND json_type("custom_fields") = 'object'`,
      ),
    ),
    uniqueIndex("leads_tenant_external_uidx")
      .on(table.tenantId, table.externalSource, table.externalId)
      .where(
        sql`${table.externalSource} IS NOT NULL AND ${table.externalId} IS NOT NULL`,
      ),
    index("leads_tenant_status_created_idx")
      .on(
        table.tenantId,
        table.status,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("leads_tenant_team_status_created_idx")
      .on(
        table.tenantId,
        table.teamId,
        table.status,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("leads_tenant_owner_status_created_idx")
      .on(
        table.tenantId,
        table.ownerUserId,
        table.status,
        sql`${table.createdAt} DESC`,
        sql`${table.id} DESC`,
      )
      .where(sql`${table.deletedAt} IS NULL`),
    index("leads_tenant_lower_email_idx")
      .on(table.tenantId, sql`lower(${table.email})`)
      .where(sql`${table.email} IS NOT NULL AND ${table.deletedAt} IS NULL`),
  ],
);

export type CompanyRow = typeof companies.$inferSelect;
export type NewCompanyRow = typeof companies.$inferInsert;
export type ContactRow = typeof contacts.$inferSelect;
export type NewContactRow = typeof contacts.$inferInsert;
export type LeadRow = typeof leads.$inferSelect;
export type NewLeadRow = typeof leads.$inferInsert;
