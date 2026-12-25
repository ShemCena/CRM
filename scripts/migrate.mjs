import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const STATEMENT_BREAKPOINT = "--> statement-breakpoint";
const DEFAULT_MIGRATIONS_DIR = resolve(process.cwd(), "src/db/migrations");

/**
 * Resolves a SQLite DATABASE_URL (`:memory:` or `file:...`) to a filesystem
 * path suitable for `node:sqlite`'s `DatabaseSync`.
 * @param {string} databaseUrl
 * @returns {string}
 */
export function resolveSqlitePath(databaseUrl) {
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
  // Handle file:///C:/... or file://localhost/... URLs cleanly on Windows/POSIX.
  if (withoutScheme.startsWith("//")) {
    return fileURLToPath(trimmed);
  }
  return isAbsolute(pathPart) ? pathPart : resolve(process.cwd(), pathPart);
}

/**
 * Opens a `node:sqlite` database, creating parent directories for file paths
 * and enforcing foreign keys (plus WAL mode for persistent files).
 * @param {string} databaseUrl
 * @returns {{ db: DatabaseSync; targetPath: string }}
 */
export function openSqliteDatabase(databaseUrl) {
  const targetPath = resolveSqlitePath(databaseUrl);
  if (targetPath !== ":memory:") {
    mkdirSync(dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  if (targetPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  return { db, targetPath };
}

/**
 * Executes pending `*.sql` migrations in lexicographical order inside a
 * transaction per file and records applied filenames in `_drizzle_migrations`.
 * @param {DatabaseSync} db
 * @param {string} [migrationsDir]
 * @returns {string[]}
 */
export function runMigrations(db, migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(
    `CREATE TABLE IF NOT EXISTS "_drizzle_migrations" (
      "id" text PRIMARY KEY NOT NULL,
      "applied_at" integer NOT NULL
    );`,
  );

  const appliedRows = db
    .prepare('SELECT "id" FROM "_drizzle_migrations"')
    .all();
  const appliedSet = new Set(appliedRows.map((row) => String(row.id)));

  const files = readdirSync(migrationsDir)
    .filter((entry) => entry.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  const recordStmt = db.prepare(
    'INSERT INTO "_drizzle_migrations" ("id", "applied_at") VALUES (?, ?)',
  );

  const newlyApplied = [];
  for (const filename of files) {
    if (appliedSet.has(filename)) {
      continue;
    }
    const sqlText = readFileSync(resolve(migrationsDir, filename), "utf8");
    const statements = sqlText.includes(STATEMENT_BREAKPOINT)
      ? sqlText
          .split(STATEMENT_BREAKPOINT)
          .map((chunk) => chunk.trim())
          .filter((chunk) => chunk.length > 0)
      : [sqlText.trim()].filter((chunk) => chunk.length > 0);

    db.exec("BEGIN;");
    try {
      for (const statement of statements) {
        db.exec(statement);
      }
      recordStmt.run(filename, Date.now());
      db.exec("COMMIT;");
      newlyApplied.push(filename);
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }

  return newlyApplied;
}

function loadLocalEnv() {
  if (process.env.NODE_ENV === "production") {
    return;
  }
  const envLocalPath = resolve(process.cwd(), ".env.local");
  if (existsSync(envLocalPath)) {
    process.loadEnvFile(envLocalPath);
  }
}

function runCli() {
  loadLocalEnv();
  const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
  if (!databaseUrl) {
    console.error("Migration failed: DATABASE_URL is required.");
    console.error("Set DATABASE_URL=file:./.data/local.sqlite in .env.local");
    process.exit(1);
  }

  const { db, targetPath } = openSqliteDatabase(databaseUrl);
  try {
    const applied = runMigrations(db, DEFAULT_MIGRATIONS_DIR);
    if (applied.length === 0) {
      console.log(`Migrations up to date (${targetPath}).`);
    } else {
      console.log(
        `Applied ${applied.length} migration${applied.length === 1 ? "" : "s"} to ${targetPath}: ${applied.join(", ")}`,
      );
    }
  } finally {
    db.close();
  }
}

const isMainModule =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  try {
    runCli();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Migration failed: ${message}`);
    process.exit(1);
  }
}
