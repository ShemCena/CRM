import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { activityTemplateTypeValues } from "./enums";
import { tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const typeListSql = activityTemplateTypeValues.map((v) => `'${v}'`).join(", ");

export const activityTemplates = sqliteTable(
  "activity_templates",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    activityType: text("activity_type", {
      enum: activityTemplateTypeValues,
    }).notNull(),
    subjectTemplate: text("subject_template").notNull(),
    bodyTemplate: text("body_template").notNull().default(""),
    isShared: integer("is_shared", { mode: "boolean" })
      .notNull()
      .default(false),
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
      "activity_templates_type_check",
      sql.raw(`"activity_type" IN (${typeListSql})`),
    ),
    index("activity_templates_tenant_shared_idx").on(
      table.tenantId,
      table.isShared,
      table.createdByUserId,
    ),
  ],
);

export type ActivityTemplateRow = typeof activityTemplates.$inferSelect;
export type NewActivityTemplateRow = typeof activityTemplates.$inferInsert;
