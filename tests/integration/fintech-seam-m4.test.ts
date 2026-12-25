import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createStaticKeyProvider,
  openSecret,
  sealSecret,
} from "@/lib/secret-box";
import { getCsvExportScope, hasPermission } from "@/modules/auth-rbac/permissions";
import {
  applyFintechEventOnSqlite,
  fintechToCrmEventSchema,
  listFinancialSyncAttentionItems,
  retryWebhookDeliveryPreservingIdempotency,
  verifyFintechHmac,
} from "@/modules/integrations/fintech-seam";

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const FT_TENANT_ID = "22222222-2222-4222-8222-222222222222";
const COMPANY_ID = "66666666-6666-4666-8666-666666666666";
const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCT_A = "55555555-5555-4555-8555-555555555555";
const ACCT_B = "99999999-9999-4999-8999-999999999999";
const CORR_ID = "44444444-4444-4444-8444-444444444444";

function runSqlFile(db: DatabaseSync, relPath: string) {
  const text = readFileSync(resolve(process.cwd(), relPath), "utf8");
  const chunks = text
    .split("--> statement-breakpoint")
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  for (const chunk of chunks) {
    db.exec(chunk);
  }
}

describe("AutoApply CRM M4 Fintech Seam (T-CRM-01..T-CRM-09)", () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = OFF;");
    runSqlFile(db, "src/db/migrations/0000_init_m1_foundation.sql");
    runSqlFile(db, "src/db/migrations/0001_crm_core_and_pipeline.sql");
    runSqlFile(db, "src/db/migrations/0002_crm_upgrades_and_modules.sql");
    runSqlFile(db, "src/db/migrations/0003_crm_upgrades.sql");
    runSqlFile(db, "src/db/migrations/0004_fintech_seam.sql");
    db.exec("PRAGMA foreign_keys = ON;");

    const now = Date.now();
    db.prepare(
      `INSERT INTO "tenants" ("id","name","slug","created_at","updated_at") VALUES (?, 'Acme CRM', 'acme-crm', ?, ?)`,
    ).run(TENANT_ID, now, now);
    db.prepare(
      `INSERT INTO "user" ("id","name","email","email_verified","created_at","updated_at") VALUES (?, 'Owner', 'owner@acme.test', 1, ?, ?)`,
    ).run(USER_ID, now, now);
    db.prepare(
      `INSERT INTO "companies" ("id","tenant_id","name","annual_revenue_cents","currency","custom_fields","created_by_user_id","created_at","updated_at")
       VALUES (?, ?, 'Northwind', 1200000, 'USD', '{"tier":"ent"}', ?, ?, ?)`,
    ).run(COMPANY_ID, TENANT_ID, USER_ID, now, now);
  });

  afterEach(() => {
    db.close();
  });

  it("T-CRM-02/03: enforces FINANCE role RBAC (financial_sync read/retry, csv:export DENY, zero admin/write)", () => {
    expect(hasPermission("FINANCE", "financial_sync:read")).toBe(true);
    expect(hasPermission("FINANCE", "financial_sync:retry")).toBe(true);
    expect(hasPermission("FINANCE", "crm:read")).toBe(true);
    expect(hasPermission("FINANCE", "crm:write")).toBe(false);
    expect(hasPermission("FINANCE", "integration:manage")).toBe(false);
    expect(getCsvExportScope("FINANCE", true)).toBe("DENY");

    for (const r of ["MANAGER", "REP", "VIEWER", "INTEGRATION"] as const) {
      expect(hasPermission(r, "financial_sync:read")).toBe(false);
      expect(hasPermission(r, "financial_sync:retry")).toBe(false);
    }

    // DB check constraint accepts FINANCE membership
    db.prepare(
      `INSERT INTO "memberships" ("id","tenant_id","user_id","role","status","theme_preference","created_at","updated_at")
       VALUES ('mem-fin', ?, ?, 'FINANCE', 'ACTIVE', 'light', ?, ?)`,
    ).run(TENANT_ID, USER_ID, Date.now(), Date.now());
  });

  it("T-CRM-04/05: seals/opens AES-256-GCM signing secrets and supports 24h overlap rotation", async () => {
    const kek = "49633cdbcce317d89d2d628205975aafb111464bc06e06309c6320dbff8c608e";
    const kp = createStaticKeyProvider({ 1: kek });
    const ctx = { tenantId: TENANT_ID, endpointId: "ep-1", keyVersion: 1 };
    const sealed = await sealSecret("whsec_current_abc", ctx, kp);
    expect(sealed).not.toContain("whsec_current_abc");
    expect(await openSecret(sealed, ctx, kp)).toBe("whsec_current_abc");

    const nowSec = 1_766_691_600;
    const rawBody = `{"ok":true}`;
    const prevSig = `sha256=${createHmac("sha256", "whsec_prev").update(`${nowSec}.${rawBody}`).digest("hex")}`;

    verifyFintechHmac({
      rawBody,
      timestampHeader: String(nowSec),
      signatureHeader: prevSig,
      secret: "whsec_current_abc",
      previousSecret: "whsec_prev",
      previousSecretExpiresAt: (nowSec + 60) * 1000,
      nowEpochSeconds: nowSec,
    });

    expect(() =>
      verifyFintechHmac({
        rawBody,
        timestampHeader: String(nowSec),
        signatureHeader: prevSig,
        secret: "whsec_current_abc",
        previousSecret: "whsec_prev",
        previousSecretExpiresAt: (nowSec - 60) * 1000,
        nowEpochSeconds: nowSec,
      }),
    ).toThrow(/signature/i);
  });

  it("T-CRM-07/08/09: upserts summaries without mutating companies revenue/custom_fields, blocks rebind (409), alerts only OWNER|ADMIN|FINANCE", () => {
    const volEvent = {
      event_id: "evt_01JFX9Q8A2K3M4N5P6Q7R8S9V1",
      event_type: "fintech.volume.rolled_up" as const,
      schema_version: "1" as const,
      occurred_at: "2026-12-25T19:41:00.000Z",
      source: "fintech" as const,
      tenant_id: FT_TENANT_ID,
      crm_tenant_id: TENANT_ID,
      aggregate_type: "account_volume" as const,
      aggregate_id: `${ACCT_A}:2026-12`,
      aggregate_version: 1,
      correlation_id: CORR_ID,
      data: {
        fintech_account_id: ACCT_A,
        crm_company_id: COMPANY_ID,
        period_key: "2026-12",
        period_start: "2026-12-01T00:00:00.000Z",
        period_end: "2026-12-31T23:59:59.000Z",
        currency: "USD",
        minor_unit_exponent: 2 as const,
        settled_volume_minor: "9999900",
        settled_payout_volume_minor: "100000",
        tx_count: 5,
        computed_at: "2026-12-25T19:41:00.000Z",
      },
    };
    expect(fintechToCrmEventSchema.safeParse(volEvent).success).toBe(true);

    const applied = applyFintechEventOnSqlite(db, {
      tenantId: TENANT_ID,
      event: volEvent,
      rawBody: JSON.stringify(volEvent),
    });
    expect(applied.status).toBe("applied");

    // T-CRM-08: CRM annual_revenue_cents and custom_fields are untouched!
    const company = db
      .prepare(`SELECT "annual_revenue_cents", "custom_fields", "external_id" FROM "companies" WHERE "id" = ?`)
      .get(COMPANY_ID) as { annual_revenue_cents: number; custom_fields: string; external_id: string };
    expect(company.annual_revenue_cents).toBe(1200000);
    expect(company.custom_fields).toBe('{"tier":"ent"}');
    expect(company.external_id).toBe(ACCT_A);

    // T-CRM-07: conflicting rebind rejected 409 & quarantined -> Attention alert visible ONLY to OWNER|ADMIN|FINANCE
    const conflictEvent = {
      ...volEvent,
      event_id: "evt_01JFX9Q8A2K3M4N5P6Q7R8S9V2",
      aggregate_version: 2,
      data: { ...volEvent.data, fintech_account_id: ACCT_B },
    };
    expect(() =>
      applyFintechEventOnSqlite(db, {
        tenantId: TENANT_ID,
        event: conflictEvent,
        rawBody: JSON.stringify(conflictEvent),
      }),
    ).toThrow(/already linked/i);

    expect(listFinancialSyncAttentionItems(db, TENANT_ID, "FINANCE")).toHaveLength(1);
    expect(listFinancialSyncAttentionItems(db, TENANT_ID, "OWNER")).toHaveLength(1);
    expect(listFinancialSyncAttentionItems(db, TENANT_ID, "REP")).toHaveLength(0);
    expect(listFinancialSyncAttentionItems(db, TENANT_ID, "MANAGER")).toHaveLength(0);

    // T-CRM-09: unknown PII key rejected by strict schema
    expect(
      fintechToCrmEventSchema.safeParse({
        ...volEvent,
        data: { ...volEvent.data, pan: "4111111111111111" },
      }).success,
    ).toBe(false);

    // Retry preserves original event_id
    db.prepare(
      `INSERT INTO "webhook_deliveries" ("id","tenant_id","endpoint_id","event_id","event_type","payload_json","correlation_id","status","attempt_count")
       VALUES ('del-1', ?, 'ep-1', 'evt_01JFX9Q8A2K3M4N5P6Q7R8S9Z1', 'crm.deal.closed_won', '{}', ?, 'dlq', 6)`,
    ).run(TENANT_ID, CORR_ID);
    const retried = retryWebhookDeliveryPreservingIdempotency(db, {
      tenantId: TENANT_ID,
      deliveryId: "del-1",
      actorUserId: USER_ID,
      actorRole: "FINANCE",
      correlationId: CORR_ID,
    });
    expect(retried).toEqual({
      id: "del-1",
      eventId: "evt_01JFX9Q8A2K3M4N5P6Q7R8S9Z1",
      status: "pending",
    });
  });
});
