import { z } from "zod";

function isSqliteUrl(value: string): boolean {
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

export function isPlaceholderDatabaseUrl(value: string): boolean {
  const lower = value.toLowerCase();
  if (PLACEHOLDER_DB_SUBSTRINGS.some((token) => lower.includes(token))) {
    return true;
  }
  const trimmed = lower.trim();
  if (trimmed === "file:example.db" || trimmed === "file:./example.db") {
    return true;
  }
  return false;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isAllowedProductionAuthUrl(value: string): boolean {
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

function isValidWebhookSigningKek(value: string): boolean {
  const trimmed = value.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return true;
  }
  try {
    const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (normalized.length % 4)) % 4;
    const binary = atob(normalized + "=".repeat(padLen));
    return binary.length === 32;
  } catch {
    return false;
  }
}

const optionalNonEmpty = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const PLACEHOLDER_SECRETS = new Set([
  "replace-with-at-least-32-random-characters",
  "replace-with-at-least-16-random-characters",
]);

function isPlaceholderSecret(value: string): boolean {
  return (
    PLACEHOLDER_SECRETS.has(value) ||
    value.toLowerCase().startsWith("replace-with-")
  );
}

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    DATABASE_URL: z
      .string()
      .min(1, "DATABASE_URL is required")
      .refine(
        isSqliteUrl,
        "DATABASE_URL must be ':memory:' or a file: SQLite path (e.g. file:./.data/local.sqlite)",
      ),
    TEST_DATABASE_URL: optionalNonEmpty(
      z
        .string()
        .refine(
          isSqliteUrl,
          "TEST_DATABASE_URL must be ':memory:' or a file: SQLite path",
        ),
    ),
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
    BETTER_AUTH_URL: z
      .string()
      .min(1, "BETTER_AUTH_URL is required")
      .refine(isHttpUrl, "BETTER_AUTH_URL must be a valid http(s) URL"),
    AUDIT_IP_SALT: z
      .string()
      .min(16, "AUDIT_IP_SALT must be at least 16 characters"),
    WEBHOOK_SIGNING_KEK: optionalNonEmpty(
      z
        .string()
        .refine(
          isValidWebhookSigningKek,
          "WEBHOOK_SIGNING_KEK must be 32 bytes encoded as 64-char hex or base64/base64url",
        ),
    ),
    SEED_OWNER_EMAIL: optionalNonEmpty(z.email()),
    SEED_OWNER_PASSWORD: optionalNonEmpty(z.string().min(12)),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") {
      return;
    }
    if (
      isPlaceholderDatabaseUrl(env.DATABASE_URL) ||
      env.DATABASE_URL.trim() === ":memory:"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["DATABASE_URL"],
        message: "DATABASE_URL must not use a placeholder or :memory: value in production",
      });
    }
    if (isPlaceholderSecret(env.BETTER_AUTH_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["BETTER_AUTH_SECRET"],
        message: "BETTER_AUTH_SECRET must not use a placeholder value in production",
      });
    }
    if (isPlaceholderSecret(env.AUDIT_IP_SALT)) {
      ctx.addIssue({
        code: "custom",
        path: ["AUDIT_IP_SALT"],
        message: "AUDIT_IP_SALT must not use a placeholder value in production",
      });
    }
    if (!isAllowedProductionAuthUrl(env.BETTER_AUTH_URL)) {
      ctx.addIssue({
        code: "custom",
        path: ["BETTER_AUTH_URL"],
        message:
          "BETTER_AUTH_URL must use https:// in production (http:// is only allowed for localhost or 127.0.0.1)",
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

export interface EnvIssue {
  path: string;
  message: string;
}

export type SafeParseEnvResult =
  | { ok: true; data: AppEnv }
  | { ok: false; issues: EnvIssue[] };

export class EnvConfigError extends Error {
  readonly issues: EnvIssue[];

  constructor(issues: EnvIssue[]) {
    const details = issues
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join("; ");
    super(`Invalid environment configuration: ${details}`);
    this.name = "EnvConfigError";
    this.issues = issues;
  }
}

export function safeParseEnv(
  source: Record<string, string | undefined>,
): SafeParseEnvResult {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues: EnvIssue[] = result.error.issues.map((issue) => ({
      path: issue.path.join(".") || "env",
      message: issue.message,
    }));
    return { ok: false, issues };
  }
  return { ok: true, data: result.data };
}

export function parseEnv(
  source: Record<string, string | undefined>,
): AppEnv {
  const result = safeParseEnv(source);
  if (!result.ok) {
    throw new EnvConfigError(result.issues);
  }
  return result.data;
}

let cachedEnv: AppEnv | undefined;

export function getEnv(): AppEnv {
  if (typeof window !== "undefined") {
    throw new Error("src/lib/env.ts is server-only and cannot be used in the browser");
  }
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}
