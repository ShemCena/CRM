import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EnvConfigError, parseEnv, safeParseEnv } from "@/lib/env";

const VALID_BASE = {
  NODE_ENV: "development",
  DATABASE_URL: "file:./.data/local.sqlite",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  AUDIT_IP_SALT: "b".repeat(16),
};

describe("env validation", () => {
  it("accepts valid file: SQLite URLs and :memory: outside production", () => {
    const res1 = safeParseEnv(VALID_BASE);
    expect(res1.ok).toBe(true);

    const res2 = safeParseEnv({
      ...VALID_BASE,
      DATABASE_URL: ":memory:",
      TEST_DATABASE_URL: ":memory:",
    });
    expect(res2.ok).toBe(true);
  });

  it("rejects invalid and non-SQLite DATABASE_URL without leaking values", () => {
    const secretToken = "SUPER_SECRET_PASSWORD_XYZ_987";
    const result = safeParseEnv({
      ...VALID_BASE,
      DATABASE_URL: `not-a-url-${secretToken}`,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i) => i.path === "DATABASE_URL")).toBe(true);
      expect(JSON.stringify(result.issues)).not.toContain(secretToken);
    }

    expect(() =>
      parseEnv({
        ...VALID_BASE,
        DATABASE_URL: `postgresql://user:${secretToken}@example.com/db`,
      }),
    ).toThrow(EnvConfigError);

    try {
      parseEnv({
        ...VALID_BASE,
        DATABASE_URL: `postgresql://user:${secretToken}@example.com/db`,
      });
    } catch (err) {
      expect(err).toBeInstanceOf(EnvConfigError);
      expect((err as Error).message).not.toContain(secretToken);
    }
  });

  it("rejects placeholder and :memory: DATABASE_URL and placeholder secrets in production", () => {
    const invalidProdUrls = [
      ":memory:",
      "file:./replace-with-local.sqlite",
      "file:./example.db",
      "file:<path>/local.sqlite",
    ];

    for (const url of invalidProdUrls) {
      const result = safeParseEnv({
        ...VALID_BASE,
        NODE_ENV: "production",
        DATABASE_URL: url,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.some((i) => i.path === "DATABASE_URL")).toBe(true);
      }
    }

    const secretPlaceholder = "replace-with-at-least-32-random-characters";
    const saltPlaceholder = "replace-with-at-least-16-random-characters";
    const result = safeParseEnv({
      ...VALID_BASE,
      NODE_ENV: "production",
      BETTER_AUTH_SECRET: secretPlaceholder,
      AUDIT_IP_SALT: saltPlaceholder,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const paths = result.issues.map((i) => i.path);
      expect(paths).toContain("BETTER_AUTH_SECRET");
      expect(paths).toContain("AUDIT_IP_SALT");
      const serialized = JSON.stringify(result.issues);
      expect(serialized).not.toContain(secretPlaceholder);
      expect(serialized).not.toContain(saltPlaceholder);
    }
  });

  it("scripts/check-env.mjs exits non-zero on invalid env and does not leak secrets", () => {
    const scriptPath = resolve(process.cwd(), "scripts/check-env.mjs");
    const secretToken = "LEAK_GUARD_456";
    const run = spawnSync(process.execPath, [scriptPath], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_ENV: "development",
        DATABASE_URL: `invalid-${secretToken}`,
        BETTER_AUTH_SECRET: `short-${secretToken}`,
        BETTER_AUTH_URL: "http://localhost:3000",
        AUDIT_IP_SALT: "b".repeat(16),
      },
    });

    expect(run.status).not.toBe(0);
    const combined = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
    expect(combined).toContain("DATABASE_URL");
    expect(combined).toContain("BETTER_AUTH_SECRET");
    expect(combined).toContain("wrangler.jsonc");
    expect(combined).not.toContain(secretToken);
  });

  it("scripts/check-env.mjs exits non-zero on placeholder DATABASE_URL", () => {
    const scriptPath = resolve(process.cwd(), "scripts/check-env.mjs");
    const run = spawnSync(process.execPath, [scriptPath], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_ENV: "development",
        DATABASE_URL: "file:./replace-with-local.sqlite",
        BETTER_AUTH_SECRET: "a".repeat(32),
        BETTER_AUTH_URL: "http://localhost:3000",
        AUDIT_IP_SALT: "b".repeat(16),
      },
    });

    expect(run.status).toBe(1);
    const combined = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
    expect(combined).toContain("DATABASE_URL");
    expect(combined).toContain("placeholder");
  });

  it("accepts optional WEBHOOK_SIGNING_KEK when valid 32-byte hex or base64 and rejects invalid values", () => {
    expect(safeParseEnv({ ...VALID_BASE }).ok).toBe(true);
    expect(safeParseEnv({ ...VALID_BASE, WEBHOOK_SIGNING_KEK: "" }).ok).toBe(true);
    expect(
      safeParseEnv({
        ...VALID_BASE,
        WEBHOOK_SIGNING_KEK: "49633cdbcce317d89d2d628205975aafb111464bc06e06309c6320dbff8c608e",
      }).ok,
    ).toBe(true);
    const b64Key = Buffer.alloc(32, 0x42).toString("base64");
    expect(safeParseEnv({ ...VALID_BASE, WEBHOOK_SIGNING_KEK: b64Key }).ok).toBe(true);

    const invalid = safeParseEnv({ ...VALID_BASE, WEBHOOK_SIGNING_KEK: "too-short" });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.issues.some((i) => i.path === "WEBHOOK_SIGNING_KEK")).toBe(true);
    }
  });
});
