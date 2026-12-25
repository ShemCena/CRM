import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { savedViewEntityValues } from "./enums";
import { tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const entityListSql = savedViewEntityValues.map((v) => `'${v}'`).join(", ");

export const savedViews = sqliteTable(
  "saved_views",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    entityType: text("entity_type", { enum: savedViewEntityValues }).notNull(),
    name: text("name").notNull(),
    filtersJson: text("filters_json", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    sortJson: text("sort_json", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    isShared: integer("is_shared", { mode: "boolean" })
      .notNull()
      .default(false),
    isPinned: integer("is_pinned", { mode: "boolean" })
      .notNull()
      .default(false),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check(
      "saved_views_entity_type_check",
      sql.raw(`"entity_type" IN (${entityListSql})`),
    ),
    check(
      "saved_views_filters_json_check",
      sql.raw(
        `json_valid("filters_json") AND json_type("filters_json") = 'object'`,
      ),
    ),
    check(
      "saved_views_sort_json_check",
      sql.raw(`json_valid("sort_json") AND json_type("sort_json") = 'object'`),
    ),
    index("saved_views_tenant_entity_owner_idx").on(
      table.tenantId,
      table.entityType,
      table.ownerUserId,
    ),
  ],
);

export type SavedViewRow = typeof savedViews.$inferSelect;
export type NewSavedViewRow = typeof savedViews.$inferInsert;
