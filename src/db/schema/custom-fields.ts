import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { customFieldEntityValues, customFieldTypeValues } from "./enums";
import { tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const entityListSql = customFieldEntityValues.map((v) => `'${v}'`).join(", ");
const typeListSql = customFieldTypeValues.map((v) => `'${v}'`).join(", ");

export interface CustomFieldOption {
  value: string;
  label: string;
  color?: string;
}

export const customFieldDefinitions = sqliteTable(
  "custom_field_definitions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    entityType: text("entity_type", { enum: customFieldEntityValues }).notNull(),
    fieldKey: text("field_key").notNull(),
    label: text("label").notNull(),
    description: text("description").notNull().default(""),
    fieldType: text("field_type", { enum: customFieldTypeValues }).notNull(),
    isRequired: integer("is_required", { mode: "boolean" })
      .notNull()
      .default(false),
    options: text("options", { mode: "json" })
      .$type<CustomFieldOption[]>()
      .notNull()
      .default([]),
    defaultValue: text("default_value", { mode: "json" }).$type<unknown>(),
    sortOrder: integer("sort_order").notNull().default(0),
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
    check(
      "custom_field_definitions_entity_type_check",
      sql.raw(`"entity_type" IN (${entityListSql})`),
    ),
    check(
      "custom_field_definitions_field_type_check",
      sql.raw(`"field_type" IN (${typeListSql})`),
    ),
    check(
      "custom_field_definitions_field_key_check",
      sql.raw(
        `length("field_key") >= 2 AND length("field_key") <= 63 AND substr("field_key", 1, 1) GLOB '[a-z]' AND "field_key" NOT GLOB '*[^a-z0-9_]*'`,
      ),
    ),
    check(
      "custom_field_definitions_options_check",
      sql.raw(`json_valid("options") AND json_type("options") = 'array'`),
    ),
    uniqueIndex("custom_field_definitions_tenant_entity_key_uidx").on(
      table.tenantId,
      table.entityType,
      table.fieldKey,
    ),
    index("custom_field_definitions_tenant_entity_order_idx").on(
      table.tenantId,
      table.entityType,
      table.archivedAt,
      table.sortOrder,
      table.id,
    ),
  ],
);

export type CustomFieldDefinitionRow =
  typeof customFieldDefinitions.$inferSelect;
export type NewCustomFieldDefinitionRow =
  typeof customFieldDefinitions.$inferInsert;
