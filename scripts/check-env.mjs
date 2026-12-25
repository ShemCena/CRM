import { existsSync, statfsSync } from "node:fs";
import { resolve } from "node:path";

const envLocalPath = resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  try {
    process.loadEnvFile(envLocalPath);
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      // Ignore missing .env.local race.
    } else {
      console.error("Failed to load .env.local file.");
      process.exit(1);
    }
  }
}

const VALID_NODE_ENVS = new Set(["development", "test", "production"]);

const PLACEHOLDER_SECRETS = new Set([
  "replace-with-at-least-32-random-characters",
  "replace-with-at-least-16-random-characters",
]);

const PLACEHOLDER_DB_SUBSTRINGS = [
  "replace-with-",
  "your-password",
  "your_password",
  "neon-password",
  "ep-xxx",
  "<path>",
  "<password>",
  "<user>",
  "<host>",
  "[path]",
  "[password]",
  "[user]",
  "[host]",
  "placeholder",
];

function isSqliteUrl(value) {
  const trimmed = value.trim();
  if (trimmed === ":memory:") {
    return true;
  }
  if (!trimmed.startsWith("file:")) {
    return false;
  }
  const pathPart = trimmed.slice("file:".length).split("?")[0] ?? "";
  return pathPart.trim().length > 0;
}

function isPlaceholderDatabaseUrl(value) {
  const lower = value.toLowerCase();
  if (PLACEHOLDER_DB_SUBSTRINGS.some((token) => lower.includes(token))) {
    return true;
  }
  if (lower.trim() === "file:example.db" || lower.trim() === "file:./example.db") {
    return true;
  }
  return false;
}

function isHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isAllowedProductionAuthUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === "https:") {
      return true;
    }
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

function isPlaceholderSecret(value) {
  return (
    PLACEHOLDER_SECRETS.has(value) ||
    value.toLowerCase().startsWith("replace-with-")
  );
}

function validateEnv(source) {
  const issues = [];
  const nodeEnv = source.NODE_ENV || "development";
  if (!VALID_NODE_ENVS.has(nodeEnv)) {
    issues.push({
      path: "NODE_ENV",
      message: "must be development, test, or production",
    });
  }

  const databaseUrl = source.DATABASE_URL ?? "";
  if (!databaseUrl) {
    issues.push({ path: "DATABASE_URL", message: "is required" });
  } else if (!isSqliteUrl(databaseUrl)) {
    issues.push({
      path: "DATABASE_URL",
      message: "must be ':memory:' or a file: SQLite path (e.g. file:./.data/local.sqlite)",
    });
  } else if (isPlaceholderDatabaseUrl(databaseUrl)) {
    issues.push({
      path: "DATABASE_URL",
      message: "uses a placeholder value; set a local SQLite file path such as file:./.data/local.sqlite",
    });
  } else if (nodeEnv === "production" && databaseUrl.trim() === ":memory:") {
    issues.push({
      path: "DATABASE_URL",
      message: "must not use :memory: in production",
    });
  }

  const testDatabaseUrl = source.TEST_DATABASE_URL ?? "";
  if (testDatabaseUrl) {
    if (!isSqliteUrl(testDatabaseUrl)) {
      issues.push({
        path: "TEST_DATABASE_URL",
        message: "must be ':memory:' or a file: SQLite path",
      });
    } else if (isPlaceholderDatabaseUrl(testDatabaseUrl)) {
      issues.push({
        path: "TEST_DATABASE_URL",
        message: "uses a placeholder value; set a local SQLite file path or :memory:",
      });
    }
  }

  const authSecret = source.BETTER_AUTH_SECRET ?? "";
  if (authSecret.length < 32) {
    issues.push({
      path: "BETTER_AUTH_SECRET",
      message: "must be at least 32 characters",
    });
  } else if (nodeEnv === "production" && isPlaceholderSecret(authSecret)) {
    issues.push({
      path: "BETTER_AUTH_SECRET",
      message: "must not use a placeholder value in production",
    });
  }

  const authUrl = source.BETTER_AUTH_URL ?? "";
  if (!authUrl || !isHttpUrl(authUrl)) {
    issues.push({
      path: "BETTER_AUTH_URL",
      message: "must be a valid http:// or https:// URL",
    });
  } else if (nodeEnv === "production" && !isAllowedProductionAuthUrl(authUrl)) {
    issues.push({
      path: "BETTER_AUTH_URL",
      message:
        "must use https:// in production (http:// is only allowed for localhost or 127.0.0.1)",
    });
  }

  const auditSalt = source.AUDIT_IP_SALT ?? "";
  if (auditSalt.length < 16) {
    issues.push({
      path: "AUDIT_IP_SALT",
      message: "must be at least 16 characters",
    });
  } else if (nodeEnv === "production" && isPlaceholderSecret(auditSalt)) {
    issues.push({
      path: "AUDIT_IP_SALT",
      message: "must not use a placeholder value in production",
    });
  }

  const seedEmail = source.SEED_OWNER_EMAIL ?? "";
  if (seedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(seedEmail)) {
    issues.push({
      path: "SEED_OWNER_EMAIL",
      message: "must be a valid email address",
    });
  }

  const seedPassword = source.SEED_OWNER_PASSWORD ?? "";
  if (seedPassword && seedPassword.length < 12) {
    issues.push({
      path: "SEED_OWNER_PASSWORD",
      message: "must be at least 12 characters",
    });
  }

  return { nodeEnv, issues };
}

const { nodeEnv, issues } = validateEnv(process.env);
if (issues.length > 0) {
  console.error(`Environment check failed (${issues.length} issue${issues.length === 1 ? "" : "s"}):`);
  for (const issue of issues) {
    console.error(`  - ${issue.path}: ${issue.message}`);
  }
  console.error("");
  console.error("Quick fix (local SQLite / Cloudflare D1):");
  console.error("  1. Set DATABASE_URL=file:./.data/local.sqlite in .env.local");
  console.error("  2. For production Cloudflare D1, configure the DB binding in wrangler.jsonc");
  console.error("  3. Run: npm run doctor ; npm run db:migrate ; npm run db:seed");
  process.exit(1);
}

console.log(`Environment check passed (NODE_ENV=${nodeEnv}).`);

if (nodeEnv === "development") {
  try {
    const stats = statfsSync(process.cwd());
    const freeMb = Math.floor((stats.bavail * stats.bsize) / (1024 * 1024));
    if (freeMb < 600) {
      console.warn(
        `Warning: Only ${freeMb} MB free on drive. Next.js Turbopack (.next/dev) needs ~450 MB+ to compile routes and can throw HTTP 500 (ENOSPC) if disk fills up. Free >= 2 GB before running \`npm run dev\`.`,
      );
    }
  } catch {
    // Ignore statfs unavailability.
  }
}
