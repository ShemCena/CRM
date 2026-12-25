import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalSqliteDb, type Database, type LocalSqliteHandle } from "@/db";
import { auditLogs, tenants, user } from "@/db/schema";
import { REDACTED } from "@/modules/audit/redactor";
import * as auditRepo from "@/modules/audit/repository";
import { queryAuditLogs, recordAuditEvent } from "@/modules/audit/service";
import { runMigrations } from "../../scripts/migrate.mjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL || ":memory:";

describe("audit module DB integration", () => {
  let handle: LocalSqliteHandle;
  let db: Database;
  let tenantAId: string;
  let tenantBId: string;
  let actorUserId: string;

  beforeAll(async () => {
    handle = createLocalSqliteDb(testDatabaseUrl);
    runMigrations(handle.client);
    db = handle.db;

    actorUserId = randomUUID();
    await db.insert(user).values({
      id: actorUserId,
      name: "Audit Tester",
      email: `audit-${actorUserId}@example.test`,
      emailVerified: true,
    });

    const [tenantA] = await db
      .insert(tenants)
      .values({
        name: "Audit Tenant A",
        slug: `audit-a-${randomUUID()}`,
      })
      .returning({ id: tenants.id });
    const [tenantB] = await db
      .insert(tenants)
      .values({
        name: "Audit Tenant B",
        slug: `audit-b-${randomUUID()}`,
      })
      .returning({ id: tenants.id });

    if (!tenantA || !tenantB) {
      throw new Error("Failed to seed audit test tenants");
    }
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;
  });

  afterAll(() => {
    handle.close();
  });

  it("exposes append-only repository functions only", () => {
    const keys = Object.keys(auditRepo);
    expect(keys).toContain("insertAuditLog");
    expect(keys).toContain("listAuditLogs");
    expect(keys.some((k) => /update|delete|remove|purge/i.test(k))).toBe(false);
  });

  it("rejects UPDATE and DELETE via SQLite immutability trigger", async () => {
    const entry = await recordAuditEvent(db, {
      tenantId: tenantAId,
      actorUserId,
      actorRole: "OWNER",
      actorTeamId: null,
      action: "tenant.created",
      entityType: "tenant",
      entityId: tenantAId,
      diffSummary: { created: true },
      correlationId: `corr-${randomUUID()}`,
    });

    const expectAppendOnly = (err: unknown): boolean => {
      if (!(err instanceof Error)) return false;
      const causeMsg =
        err.cause instanceof Error ? err.cause.message : String(err.cause ?? "");
      return /append-only/i.test(`${err.message}\n${causeMsg}`);
    };

    await expect(
      db
        .update(auditLogs)
        .set({ entityType: "tampered" })
        .where(eq(auditLogs.id, entry.id)),
    ).rejects.toSatisfy(expectAppendOnly);

    await expect(
      db.delete(auditLogs).where(eq(auditLogs.id, entry.id)),
    ).rejects.toSatisfy(expectAppendOnly);
  });

  it("redacts secrets, tokens, emails, and IPs in diff_summary and hides ipHash from DTO", async () => {
    const entry = await recordAuditEvent(db, {
      tenantId: tenantAId,
      actorUserId,
      actorRole: "OWNER",
      actorTeamId: null,
      action: "invite.created",
      entityType: "invite",
      entityId: randomUUID(),
      diffSummary: {
        role: "REP",
        email: "victim@example.com",
        password: "super-secret-password-123",
        token: "raw-invite-token-value",
        note: "Sent from 192.168.1.44 to admin@acme.test",
      },
      correlationId: `corr-${randomUUID()}`,
    });

    expect(entry.diffSummary.role).toBe("REP");
    expect(entry.diffSummary.email).toBe(REDACTED);
    expect(entry.diffSummary.password).toBe(REDACTED);
    expect(entry.diffSummary.token).toBe(REDACTED);
    expect(String(entry.diffSummary.note)).not.toContain("192.168.1.44");
    expect(String(entry.diffSummary.note)).not.toContain("admin@acme.test");

    const page = await queryAuditLogs(
      tenantAId,
      { limit: 10, action: "invite.created" },
      db,
    );
    const dto = page.items.find((item) => item.id === entry.id);
    expect(dto).toBeDefined();
    expect("ipHash" in (dto ?? {})).toBe(false);
    expect("userAgent" in (dto ?? {})).toBe(false);
  });

  it("paginates stably with zero overlap and isolates tenants", async () => {
    const sharedTs = new Date("2026-01-15T12:00:00.000Z");
    const insertedIds: string[] = [];

    for (let i = 0; i < 5; i += 1) {
      const [row] = await db
        .insert(auditLogs)
        .values({
          tenantId: tenantAId,
          actorUserId,
          actorRole: "OWNER",
          actorTeamId: null,
          action: "team.created",
          entityType: "team",
          entityId: `team-${i}`,
          diffSummary: { index: i },
          correlationId: `page-corr-${i}`,
          createdAt: sharedTs,
        })
        .returning({ id: auditLogs.id });
      if (row) insertedIds.push(row.id);
    }

    await db.insert(auditLogs).values({
      tenantId: tenantBId,
      actorUserId,
      actorRole: "OWNER",
      actorTeamId: null,
      action: "team.created",
      entityType: "team",
      entityId: "other-tenant-team",
      diffSummary: {},
      correlationId: `other-${randomUUID()}`,
      createdAt: sharedTs,
    });

    const page1 = await queryAuditLogs(
      tenantAId,
      { limit: 2, action: "team.created" },
      db,
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await queryAuditLogs(
      tenantAId,
      { limit: 2, action: "team.created", cursor: page1.nextCursor ?? undefined },
      db,
    );
    expect(page2.items).toHaveLength(2);
    expect(page2.nextCursor).not.toBeNull();

    const page3 = await queryAuditLogs(
      tenantAId,
      { limit: 2, action: "team.created", cursor: page2.nextCursor ?? undefined },
      db,
    );

    const seen = [
      ...page1.items.map((i) => i.id),
      ...page2.items.map((i) => i.id),
      ...page3.items.map((i) => i.id),
    ];
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of insertedIds) {
      expect(seen).toContain(id);
    }
    expect(
      [...page1.items, ...page2.items, ...page3.items].some(
        (i) => i.entityId === "other-tenant-team",
      ),
    ).toBe(false);
  });
});
