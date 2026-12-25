import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { drizzle as drizzleD1, type AnyD1Database } from "drizzle-orm/d1";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { drizzle as drizzleProxy } from "drizzle-orm/sqlite-proxy";
import * as schema from "@/db/schema";
import { getEnv } from "@/lib/env";

export type Database = BaseSQLiteDatabase<"async", unknown, typeof schema>;

export interface LocalSqliteHandle {
  db: Database;
  client: DatabaseSync;
  close: () => void;
}

const globalForDb = globalThis as unknown as {
  __autoapplyLocalHandle?: LocalSqliteHandle;
};

function resolveLocalSqlitePath(databaseUrl: string): string {
  const trimmed = databaseUrl.trim();
  if (trimmed === ":memory:") {
    return ":memory:";
  }
  if (!trimmed.startsWith("file:")) {
    throw new Error(
      "DATABASE_URL must be ':memory:' or start with 'file:' (e.g. file:./.data/local.sqlite)",
    );
  }
  const withoutScheme = trimmed.slice("file:".length);
  const pathPart = withoutScheme.split("?")[0] ?? "";
  if (!pathPart) {
    throw new Error("DATABASE_URL file: path must not be empty");
  }
  if (pathPart === ":memory:") {
    return ":memory:";
  }
  if (withoutScheme.startsWith("//")) {
    return fileURLToPath(trimmed);
  }
  return isAbsolute(pathPart)
    ? pathPart
    : resolve(/*turbopackIgnore: true*/ process.cwd(), pathPart);
}

function normalizeSqlParams(params: unknown[]): SQLInputValue[] {
  return params.map((value) => {
    if (value === undefined || value === null) {
      return null;
    }
    if (typeof value === "boolean") {
      return value ? 1 : 0;
    }
    if (value instanceof Date) {
      return value.getTime();
    }
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "bigint"
    ) {
      return value;
    }
    if (value instanceof Uint8Array) {
      return value;
    }
    return String(value);
  });
}

function executeProxyQuery(
  client: DatabaseSync,
  sqlText: string,
  params: unknown[],
  method: "run" | "all" | "values" | "get",
): { rows: unknown[]; changes?: number; lastInsertRowid?: number } {
  // Promote bare deferred `BEGIN` to `BEGIN IMMEDIATE` so concurrent local
  // SQLite writers wait on `busy_timeout` instead of deadlocking on read->write
  // lock upgrade.
  const effectiveSql =
    method === "run" && /^\s*begin\s*;?\s*$/i.test(sqlText)
      ? "BEGIN IMMEDIATE"
      : sqlText;
  const stmt = client.prepare(effectiveSql);
  const normalized = normalizeSqlParams(params);

  if (method === "run") {
    const info = stmt.run(...normalized);
    return {
      rows: [],
      changes: Number(info.changes),
      lastInsertRowid: Number(info.lastInsertRowid),
    };
  }

  stmt.setReturnArrays(true);
  if (method === "get") {
    const row = stmt.get(...normalized);
    return { rows: row as unknown as unknown[] };
  }
  return { rows: stmt.all(...normalized) as unknown as unknown[][] };
}

/**
 * Creates a Drizzle database instance bound to a Cloudflare D1 binding
 * (`env.DB`) for production Workers runtime.
 */
export function createD1Db(d1: AnyD1Database): Database {
  return drizzleD1(d1, { schema }) as unknown as Database;
}

/**
 * Opens an isolated local `node:sqlite` database wrapped with Drizzle
 * `sqlite-proxy`. Used by local dev, seed scripts, and integration tests.
 */
export function createLocalSqliteDb(databaseUrl: string): LocalSqliteHandle {
  const targetPath = resolveLocalSqlitePath(databaseUrl);
  if (targetPath !== ":memory:") {
    mkdirSync(dirname(targetPath), { recursive: true });
  }
  const client = new DatabaseSync(targetPath);
  client.exec("PRAGMA foreign_keys = ON;");
  client.exec("PRAGMA busy_timeout = 5000;");
  if (targetPath !== ":memory:") {
    client.exec("PRAGMA journal_mode = WAL;");
  }

  const db = drizzleProxy(
    async (sqlText, params, method) =>
      executeProxyQuery(client, sqlText, params, method),
    async (queries) => {
      client.exec("BEGIN IMMEDIATE;");
      try {
        const results = queries.map((query) =>
          executeProxyQuery(client, query.sql, query.params, query.method),
        );
        client.exec("COMMIT;");
        return results;
      } catch (err) {
        client.exec("ROLLBACK;");
        throw err;
      }
    },
    { schema },
  ) as unknown as Database;

  return {
    db,
    client,
    close: () => {
      client.close();
    },
  };
}

export function getDb(): Database {
  if (!globalForDb.__autoapplyLocalHandle) {
    const env = getEnv();
    globalForDb.__autoapplyLocalHandle = createLocalSqliteDb(env.DATABASE_URL);
  }
  return globalForDb.__autoapplyLocalHandle.db;
}

export function getLocalSqliteClient(): DatabaseSync {
  if (!globalForDb.__autoapplyLocalHandle) {
    const env = getEnv();
    globalForDb.__autoapplyLocalHandle = createLocalSqliteDb(env.DATABASE_URL);
  }
  return globalForDb.__autoapplyLocalHandle.client;
}

export function closeLocalDb(): void {
  if (globalForDb.__autoapplyLocalHandle) {
    globalForDb.__autoapplyLocalHandle.close();
    globalForDb.__autoapplyLocalHandle = undefined;
  }
}
