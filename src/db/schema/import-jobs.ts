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
import { importEntityValues, importJobStatusValues } from "./enums";
import { tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const entityListSql = importEntityValues.map((v) => `'${v}'`).join(", ");
const statusListSql = importJobStatusValues.map((v) => `'${v}'`).join(", ");

export interface ImportErrorRow {
  row: number;
  message: string;
}

export const importJobs = sqliteTable(
  "import_jobs",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    entityType: text("entity_type", { enum: importEntityValues }).notNull(),
    status: text("status", { enum: importJobStatusValues }).notNull(),
    totalRows: integer("total_rows").notNull().default(0),
    createdCount: integer("created_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    errorRowsJson: text("error_rows_json", { mode: "json" })
      .$type<ImportErrorRow[]>()
      .notNull()
      .default([]),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check(
      "import_jobs_entity_type_check",
      sql.raw(`"entity_type" IN (${entityListSql})`),
    ),
    check(
      "import_jobs_status_check",
      sql.raw(`"status" IN (${statusListSql})`),
    ),
    check("import_jobs_total_rows_check", sql.raw(`"total_rows" >= 0`)),
    check("import_jobs_created_count_check", sql.raw(`"created_count" >= 0`)),
    check("import_jobs_skipped_count_check", sql.raw(`"skipped_count" >= 0`)),
    check(
      "import_jobs_error_rows_json_check",
      sql.raw(
        `json_valid("error_rows_json") AND json_type("error_rows_json") = 'array'`,
      ),
    ),
    check(
      "import_jobs_request_hash_check",
      sql.raw(`"request_hash" IS NULL OR length("request_hash") = 64`),
    ),
    uniqueIndex("import_jobs_tenant_idempotency_uidx")
      .on(table.tenantId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    index("import_jobs_tenant_created_idx").on(
      table.tenantId,
      sql`${table.createdAt} DESC`,
      sql`${table.id} DESC`,
    ),
  ],
);

export type ImportJobRow = typeof importJobs.$inferSelect;
export type NewImportJobRow = typeof importJobs.$inferInsert;
