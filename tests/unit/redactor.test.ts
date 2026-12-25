import { describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import {
  buildDiffSummary,
  isSensitiveAuditKey,
  redactAuditDiff,
  REDACTED,
  redactStringValue,
} from "@/modules/audit/redactor";

describe("audit redactor", () => {
  it("flags sensitive key names regardless of case or separators", () => {
    expect(isSensitiveAuditKey("password")).toBe(true);
    expect(isSensitiveAuditKey("password_hash")).toBe(true);
    expect(isSensitiveAuditKey("tokenHash")).toBe(true);
    expect(isSensitiveAuditKey("session-token")).toBe(true);
    expect(isSensitiveAuditKey("apiKey")).toBe(true);
    expect(isSensitiveAuditKey("email_normalized")).toBe(true);
    expect(isSensitiveAuditKey("ipAddress")).toBe(true);
    expect(isSensitiveAuditKey("set-cookie")).toBe(true);
    expect(isSensitiveAuditKey("role")).toBe(false);
    expect(isSensitiveAuditKey("defaultCurrency")).toBe(false);
    expect(isSensitiveAuditKey("company")).toBe(false);
    expect(isSensitiveAuditKey("domain")).toBe(false);
    expect(isSensitiveAuditKey("action")).toBe(false);

    // Fintech sensitive keys
    for (const key of [
      "pan",
      "cvc",
      "iban",
      "routing",
      "routing_number",
      "accountNumber",
      "account_number",
      "bankAccount",
      "bank_account_id",
      "taxId",
      "tax_id",
      "ein",
      "tin",
      "webhookSecret",
      "signing_secret",
      "signature",
      "apiKeyHash",
      "api_key_hash",
    ]) {
      expect(isSensitiveAuditKey(key), key).toBe(true);
    }
  });

  it("redacts Fintech tokens, webhook secrets, card sequences, and IBANs", () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    const input = [
      "wh=whsec_1234567890abcdef",
      "sk=sk_live_1234567890abcdef",
      "pk=pk_live_1234567890abcdef",
      "card1=4242 4242 4242 4242",
      "card2=4111111111111111",
      "card3=3782-822463-10005",
      "iban1=DE89 3704 0044 0532 0130 00",
      "iban2=GB82WEST12345698765432",
      `uuid=${uuid}`,
    ].join(" ");

    const redacted = redactStringValue(input);
    expect(redacted).not.toContain("whsec_1234567890abcdef");
    expect(redacted).not.toContain("sk_live_1234567890abcdef");
    expect(redacted).not.toContain("pk_live_1234567890abcdef");
    expect(redacted).not.toContain("4242 4242");
    expect(redacted).not.toContain("4111111111111111");
    expect(redacted).not.toContain("3782-822463-10005");
    expect(redacted).not.toContain("DE89 3704");
    expect(redacted).not.toContain("GB82WEST12345698765432");
    expect(redacted).toContain(uuid);
  });

  it("redacts nested secrets, PII keys, and sensitive string patterns", () => {
    const input = {
      name: "Acme Corp",
      password: "super-secret-password",
      nested: {
        inviteToken: "abc123",
        email: "alice@example.com",
        note: "Contact bob@acme.test via 192.168.1.42 using Bearer tok_12345",
        dsn: "postgresql://admin:hunter2@db.internal:5432/app",
      },
      jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456",
      when: new Date("2026-01-01T00:00:00.000Z"),
      ignored: undefined,
    };

    const result = redactAuditDiff(input);
    expect(result.name).toBe("Acme Corp");
    expect(result.password).toBe(REDACTED);
    expect(result.jwt).toBe(REDACTED);
    expect(result.when).toBe("2026-01-01T00:00:00.000Z");
    expect("ignored" in result).toBe(false);

    const nested = result.nested as Record<string, unknown>;
    expect(nested.inviteToken).toBe(REDACTED);
    expect(nested.email).toBe(REDACTED);
    expect(nested.note).not.toContain("bob@acme.test");
    expect(nested.note).not.toContain("192.168.1.42");
    expect(nested.note).not.toContain("tok_12345");
    expect(nested.dsn).toBe(`postgresql://${REDACTED}@db.internal:5432/app`);
  });

  it("redacts IPv6, phone numbers, and API key prefixes without mangling timestamps or UUIDs", () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    const ts = "2026-01-01T12:34:56.789Z";
    const input = [
      "ipv6=2001:0db8:85a3:0000:0000:8a2e:0370:7334",
      "loop=::1",
      "mapped=::ffff:192.0.2.1",
      "short=fe80::1",
      "us=(415) 555-0199",
      "intl=+44 20 7946 0958",
      "dashed=415-555-0142",
      "openai=sk-proj1234567890abcdef",
      "gh=ghp_1234567890abcdefghij1234567890abcdef",
      "google=AIzaSyDummyKey12345678901234567890",
      "aws=AKIAIOSFODNN7EXAMPLE",
      `uuid=${uuid}`,
      `ts=${ts}`,
    ].join(" ");

    const redacted = redactStringValue(input);
    expect(redacted).not.toContain("2001:0db8");
    expect(redacted).not.toContain("::1");
    expect(redacted).not.toContain("::ffff:192.0.2.1");
    expect(redacted).not.toContain("fe80::1");
    expect(redacted).not.toContain("555-0199");
    expect(redacted).not.toContain("7946 0958");
    expect(redacted).not.toContain("555-0142");
    expect(redacted).not.toContain("sk-proj1234567890abcdef");
    expect(redacted).not.toContain("ghp_1234567890abcdefghij1234567890abcdef");
    expect(redacted).not.toContain("AIzaSyDummyKey12345678901234567890");
    expect(redacted).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(redacted).toContain(uuid);
    expect(redacted).toContain(ts);
  });

  it("handles circular references and enforces max depth", () => {
    const node: Record<string, unknown> = { ok: true };
    node.self = node;
    const result = redactAuditDiff(node);
    expect(result.self).toBe("[CIRCULAR]");

    const deep = { a: { b: { c: { d: { e: { f: { g: "leaf" } } } } } } };
    const deepResult = redactAuditDiff(deep) as Record<string, unknown>;
    expect(JSON.stringify(deepResult)).toContain("[MAX_DEPTH]");
    expect(JSON.stringify(deepResult)).not.toContain("leaf");
  });

  it("builds redacted field diffs for changed allowlisted fields only", () => {
    const diff = buildDiffSummary(
      { name: "Old", defaultCurrency: "USD", password: "a" },
      { name: "New", defaultCurrency: "USD", password: "b" },
      ["name", "defaultCurrency", "password"],
    );

    expect(diff).toEqual({
      name: { before: "Old", after: "New" },
      password: REDACTED,
    });
  });

  it("redacts substring sensitive keys, plain strings, and Error.message in logger", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const err = new Error(
        "Failed for alice@example.com with sk-1234567890abcdef from 2001:db8::1 or +1-415-555-0199",
      );
      logger.error("Auth failed for bob@example.com", {
        userEmail: "alice@example.com",
        smtpPassword: "secret-value",
        note: "Bearer tok_secret postgres://user:pass@localhost:5432/db",
        err,
      });

      expect(spy).toHaveBeenCalledTimes(1);
      const line = String(spy.mock.calls[0]?.[0] ?? "");
      expect(line).not.toContain("alice@example.com");
      expect(line).not.toContain("bob@example.com");
      expect(line).not.toContain("secret-value");
      expect(line).not.toContain("tok_secret");
      expect(line).not.toContain("user:pass@");
      expect(line).not.toContain("sk-1234567890abcdef");
      expect(line).not.toContain("2001:db8::1");
      expect(line).not.toContain("415-555-0199");

      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed.userEmail).toBe(REDACTED);
      expect(parsed.smtpPassword).toBe(REDACTED);
    } finally {
      spy.mockRestore();
    }
  });
});
