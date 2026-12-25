import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalSqliteDb, type Database, type LocalSqliteHandle } from "@/db";
import { auditLogs, memberships, session, tenants, user } from "@/db/schema";
import { AppError } from "@/lib/errors";
import type { SessionContext, TenantActor } from "@/modules/auth-rbac/guards";
import {
  getWorkspaceSettings,
  switchWorkspace,
  updateUserPreferences,
  updateWorkspaceSettings,
} from "@/modules/workspaces/service";
import { runMigrations } from "../../scripts/migrate.mjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL || ":memory:";

describe("workspace settings & switch DB integration", () => {
  let handle: LocalSqliteHandle;
  let db: Database;
  let ownerUserId: string;
  let ownerSessionId: string;
  let tenantAId: string;
  let tenantBId: string;
  let ownerActorA: TenantActor;
  let ownerSession: SessionContext;

  beforeAll(async () => {
    handle = createLocalSqliteDb(testDatabaseUrl);
    runMigrations(handle.client);
    db = handle.db;

    ownerUserId = randomUUID();
    ownerSessionId = randomUUID();
    const email = `ws-owner-${ownerUserId}@example.test`;

    await db.insert(user).values({
      id: ownerUserId,
      name: "Settings Owner",
      email,
      emailVerified: true,
    });

    const [tenantA] = await db
      .insert(tenants)
      .values({ name: "Settings A", slug: `settings-a-${randomUUID()}` })
      .returning();
    const [tenantB] = await db
      .insert(tenants)
      .values({ name: "Settings B", slug: `settings-b-${randomUUID()}` })
      .returning();

    if (!tenantA || !tenantB) {
      throw new Error("Failed to seed settings test tenants");
    }
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    const [membershipA] = await db
      .insert(memberships)
      .values({
        tenantId: tenantAId,
        userId: ownerUserId,
        role: "OWNER",
        status: "ACTIVE",
      })
      .returning();

    if (!membershipA) {
      throw new Error("Failed to seed owner membership");
    }

    await db.insert(session).values({
      id: ownerSessionId,
      token: `tok-${randomUUID()}`,
      userId: ownerUserId,
      activeTenantId: tenantAId,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    ownerSession = {
      sessionId: ownerSessionId,
      userId: ownerUserId,
      email,
      name: "Settings Owner",
      activeTenantId: tenantAId,
    };

    ownerActorA = {
      ...ownerSession,
      tenantId: tenantAId,
      membershipId: membershipA.id,
      role: "OWNER",
      teamId: null,
      status: "ACTIVE",
      repCsvExportEnabled: false,
    };
  });

  afterAll(() => {
    handle.close();
  });

  it("defaults rep_csv_export_enabled to false on new tenants", async () => {
    const settings = await getWorkspaceSettings(ownerActorA, db);
    expect(settings.repCsvExportEnabled).toBe(false);
    expect(settings.defaultCurrency).toBe("USD");
  });

  it("atomically updates settings and writes tenant.updated audit entry", async () => {
    const correlationId = `settings-${randomUUID()}`;
    const updated = await updateWorkspaceSettings(
      ownerActorA,
      {
        name: "Settings A Renamed",
        defaultCurrency: "EUR",
        repCsvExportEnabled: true,
      },
      correlationId,
      undefined,
      db,
    );

    expect(updated.name).toBe("Settings A Renamed");
    expect(updated.defaultCurrency).toBe("EUR");
    expect(updated.repCsvExportEnabled).toBe(true);

    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantAId),
          eq(auditLogs.action, "tenant.updated"),
          eq(auditLogs.correlationId, correlationId),
        ),
      )
      .limit(1);

    expect(auditRow).toBeDefined();
    expect(auditRow?.entityType).toBe("tenant");
    expect(auditRow?.entityId).toBe(tenantAId);
    expect(auditRow?.diffSummary).toMatchObject({
      defaultCurrency: { before: "USD", after: "EUR" },
      repCsvExportEnabled: { before: false, after: true },
    });
  });

  it("updates caller themePreference only", async () => {
    const updated = await updateUserPreferences(
      ownerActorA,
      { themePreference: "dark" },
      db,
    );
    expect(updated.themePreference).toBe("dark");

    const settings = await getWorkspaceSettings(ownerActorA, db);
    expect(settings.themePreference).toBe("dark");
  });

  it("returns 404 switching to a tenant where user is not a member", async () => {
    await expect(
      switchWorkspace(ownerSession, tenantBId, `sw-${randomUUID()}`, undefined, db),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 404,
    );
  });

  it("switches active tenant and logs workspace.switched when member", async () => {
    const correlationId = `sw-ok-${randomUUID()}`;
    const switched = await switchWorkspace(
      ownerSession,
      tenantAId,
      correlationId,
      undefined,
      db,
    );
    expect(switched.activeTenantId).toBe(tenantAId);

    const [sess] = await db
      .select({ activeTenantId: session.activeTenantId })
      .from(session)
      .where(eq(session.id, ownerSessionId))
      .limit(1);
    expect(sess?.activeTenantId).toBe(tenantAId);

    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenantAId),
          eq(auditLogs.action, "workspace.switched"),
          eq(auditLogs.correlationId, correlationId),
        ),
      )
      .limit(1);
    expect(auditRow).toBeDefined();
  });
});
