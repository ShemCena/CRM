import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalSqliteDb, type Database, type LocalSqliteHandle } from "@/db";
import { companies, memberships, tasks, tenants, user } from "@/db/schema";
import { assertValidMutationRequest } from "@/lib/csrf";
import { queryAuditLogs, recordAuditEvent } from "@/modules/audit/service";
import { countCustomFieldUsage } from "@/modules/custom-fields/repository";
import {
  buildSyncFailureDto,
  listExternalAccountSummaries,
  listFinancialSyncAttentionItems,
} from "@/modules/integrations/fintech-seam";
import { listTasksQuerySchema, updateTaskSchema } from "@/modules/tasks/dto";
import { listTasks } from "@/modules/tasks/repository";
import { runMigrations } from "../../scripts/migrate.mjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL || ":memory:";

describe("CRM backend seam, CSRF, audit actor, custom field & task regressions", () => {
  let handle: LocalSqliteHandle;
  let db: Database;
  let tenantId: string;
  let userId: string;
  let companyAId: string;
  let companyBId: string;
  const acctA = "55555555-5555-4555-8555-555555555555";
  const acctB = "99999999-9999-4999-8999-999999999999";

  beforeAll(async () => {
    handle = createLocalSqliteDb(testDatabaseUrl);
    runMigrations(handle.client);
    db = handle.db;

    userId = randomUUID();
    await db.insert(user).values({
      id: userId,
      name: "Seam Tester",
      email: `seam-${userId}@example.test`,
      emailVerified: true,
    });

    const [tenant] = await db
      .insert(tenants)
      .values({ name: "Seam Tenant", slug: `seam-${randomUUID()}` })
      .returning({ id: tenants.id });
    if (!tenant) throw new Error("Failed to seed tenant");
    tenantId = tenant.id;

    await db.insert(memberships).values({
      tenantId,
      userId,
      role: "OWNER",
      status: "ACTIVE",
    });

    const [cA] = await db
      .insert(companies)
      .values({
        tenantId,
        name: "Alpha Co",
        customFields: { tier: "enterprise" },
        createdByUserId: userId,
      })
      .returning({ id: companies.id });
    const [cB] = await db
      .insert(companies)
      .values({
        tenantId,
        name: "Deleted Co",
        customFields: { tier: "enterprise" },
        createdByUserId: userId,
        deletedAt: new Date(),
      })
      .returning({ id: companies.id });
    if (!cA || !cB) throw new Error("Failed to seed companies");
    companyAId = cA.id;
    companyBId = cB.id;
  });

  afterAll(() => {
    handle.close();
  });

  it("filters external account summaries by companyId and builds complete SyncFailureInfo DTO", () => {
    const now = Date.now();
    handle.client
      .prepare(
        `INSERT INTO "external_account_summaries" (
          "id","tenant_id","company_id","external_source","external_account_id",
          "account_status","kyc_status","kyc_tier","primary_currency","minor_unit_exponent",
          "milestones_json","last_synced_event_id","last_synced_at","created_at","updated_at"
        ) VALUES (?, ?, ?, 'fintech', ?, 'active', 'approved', 'verified', 'USD', 2, '[]', 'evt_1', ?, ?, ?)`,
      )
      .run(randomUUID(), tenantId, companyAId, acctA, now, now, now);
    handle.client
      .prepare(
        `INSERT INTO "external_account_summaries" (
          "id","tenant_id","company_id","external_source","external_account_id",
          "account_status","kyc_status","kyc_tier","primary_currency","minor_unit_exponent",
          "milestones_json","last_synced_event_id","last_synced_at","created_at","updated_at"
        ) VALUES (?, ?, ?, 'fintech', ?, 'active', 'approved', 'verified', 'USD', 2, '[]', 'evt_2', ?, ?, ?)`,
      )
      .run(randomUUID(), tenantId, companyBId, acctB, now, now, now);

    const onlyA = listExternalAccountSummaries(handle.client, tenantId, companyAId);
    expect(onlyA).toHaveLength(1);
    expect(onlyA[0]?.external_account_id).toBe(acctA);

    handle.client
      .prepare(
        `INSERT INTO "inbox_events" (
          "id","tenant_id","source","event_id","event_type","aggregate_type","aggregate_id",
          "aggregate_version","payload_hash","correlation_id","status","error_code","gap_detected","received_at"
        ) VALUES (?, ?, 'fintech', 'evt_01JFX9Q8A2K3M4N5P6Q7R8S9Z9', 'fintech.account.status_changed', 'fintech_account', ?, 2, ?, '44444444-4444-4444-8444-444444444444', 'failed_quarantined', 'EXTERNAL_REBIND_CONFLICT', 0, ?)`,
      )
      .run(randomUUID(), tenantId, acctA, "a".repeat(64), now);

    const attention = listFinancialSyncAttentionItems(handle.client, tenantId, "FINANCE");
    expect(attention).toHaveLength(1);
    const dto = buildSyncFailureDto(attention[0]!, new Date(now).toISOString(), "ep-123");
    expect(dto.state).toBe("Failed");
    expect(dto.eventType).toBe("fintech.account.status_changed");
    expect(dto.aggregateVersion).toBe(2);
    expect(dto.lastSuccessfulSyncAt).toBe(new Date(now).toISOString());
    expect(dto.reason).toBeTruthy();
    expect(dto.suggestedAction).toBeTruthy();
    expect(dto.retryable).toBe(false);
    expect(dto.endpointId).toBe("ep-123");
    expect(dto.attemptCount).toBe(1);
  });

  it("excludes soft-deleted records from countCustomFieldUsage", async () => {
    const usage = await countCustomFieldUsage(db, tenantId, ["company"]);
    expect(usage.get("company:tier")).toBe(1);
  });

  it("includes actorName and actorEmail in Audit Log query results", async () => {
    await recordAuditEvent(db, {
      tenantId,
      actorUserId: userId,
      actorRole: "OWNER",
      actorTeamId: null,
      action: "tenant.created",
      entityType: "tenant",
      entityId: tenantId,
      diffSummary: { ok: true },
      correlationId: `corr-${randomUUID()}`,
    });

    const page = await queryAuditLogs(tenantId, { limit: 10 }, db);
    const item = page.items.find((i) => i.actorUserId === userId);
    expect(item?.actorName).toBe("Seam Tester");
    expect(item?.actorEmail).toBe(`seam-${userId}@example.test`);
  });

  it("supports status=snoozed filtering and unsnooze patch field on tasks", async () => {
    const future = new Date(Date.now() + 3_600_000);
    await db.insert(tasks).values({
      tenantId,
      title: "Snoozed follow-up",
      status: "open",
      priority: "medium",
      snoozedUntil: future,
      ownerUserId: userId,
      createdByUserId: userId,
    });
    await db.insert(tasks).values({
      tenantId,
      title: "Active follow-up",
      status: "open",
      priority: "medium",
      ownerUserId: userId,
      createdByUserId: userId,
    });

    const query = listTasksQuerySchema.parse({ status: "snoozed" });
    expect(query.status).toBe("snoozed");

    const rows = await listTasks(
      db,
      { tenantId, userId, role: "OWNER", teamId: null },
      { limit: 25, status: "snoozed", overdueOnly: false, now: new Date() },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("Snoozed follow-up");

    const parsedPatch = updateTaskSchema.parse({ unsnooze: true });
    expect(parsedPatch.unsnooze).toBe(true);
  });

  it("enforces CSRF guard against cross-site and mismatched origin mutations", () => {
    const saved = {
      DATABASE_URL: process.env.DATABASE_URL,
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
      AUDIT_IP_SALT: process.env.AUDIT_IP_SALT,
      BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    };
    process.env.DATABASE_URL = ":memory:";
    process.env.BETTER_AUTH_SECRET = "s".repeat(32);
    process.env.AUDIT_IP_SALT = "a".repeat(16);
    process.env.BETTER_AUTH_URL = "http://localhost:3000";
    try {
      expect(() =>
        assertValidMutationRequest({
          headers: new Headers({
            "sec-fetch-site": "cross-site",
            "content-type": "application/json",
          }),
        }),
      ).toThrow(/cross-site/i);

      expect(() =>
        assertValidMutationRequest({
          headers: new Headers({
            origin: "https://evil.example",
            "content-type": "application/json",
          }),
        }),
      ).toThrow(/origin/i);

      expect(() =>
        assertValidMutationRequest({
          headers: new Headers({
            origin: "http://localhost:3000",
            "content-type": "text/plain",
          }),
        }),
      ).toThrow(/application\/json/i);

      expect(() =>
        assertValidMutationRequest({
          headers: new Headers({
            origin: "http://localhost:3000",
            "content-type": "application/json",
          }),
        }),
      ).not.toThrow();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
