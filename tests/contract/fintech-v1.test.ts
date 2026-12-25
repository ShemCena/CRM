import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const CONTRACTS_DIR = resolve(process.cwd(), "tests/contract/fintech-v1");

describe("mirrored Fintech contracts/v1 manifest & fixtures", () => {
  it("matches every SHA-256 entry in manifest.sha256", () => {
    const manifestPath = resolve(CONTRACTS_DIR, "manifest.sha256");
    expect(existsSync(manifestPath)).toBe(true);
    const lines = readFileSync(manifestPath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith("#"));

    expect(lines.length).toBeGreaterThanOrEqual(11);
    for (const line of lines) {
      const match = /^([a-f0-9]{64})\s+(.+)$/.exec(line);
      expect(match).not.toBeNull();
      const [, expectedHash, relPath] = match!;
      const filePath = resolve(CONTRACTS_DIR, relPath!);
      expect(existsSync(filePath)).toBe(true);
      const normalized = readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
      const actualHash = createHash("sha256")
        .update(normalized, "utf8")
        .digest("hex");
      expect(actualHash).toBe(expectedHash);
    }
  });

  it("ships expected golden valid and invalid JSON fixtures", () => {
    const valid = JSON.parse(
      readFileSync(
        resolve(CONTRACTS_DIR, "fixtures/valid-fintech-kyc.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(valid.event_type).toBe("fintech.kyc.status_changed");
    expect(valid.schema_version).toBe("1");

    const invalid = JSON.parse(
      readFileSync(
        resolve(CONTRACTS_DIR, "fixtures/invalid-unknown-pii-key.json"),
        "utf8",
      ),
    ) as { data: Record<string, unknown> };
    expect(invalid.data.account_number).toBeDefined();
  });
});
