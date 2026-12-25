import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalSqliteDb, type Database, type LocalSqliteHandle } from "@/db";
import { memberships, tenants, user } from "@/db/schema";
import { AppError } from "@/lib/errors";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import {
  createTeam,
  deleteWorkspaceTeam,
  listWorkspaceTeams,
  removeWorkspaceMember,
  updateWorkspaceMember,
  updateWorkspaceTeam,
} from "@/modules/workspaces/service";
import { runMigrations } from "../../scripts/migrate.mjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL || ":memory:";

describe("teams & members DB integration", () => {
  let handle: LocalSqliteHandle;
  let db: Database;
  let tenantAId: string;
  let tenantBId: string;
  let ownerActor: TenantActor;
  let adminActor: TenantActor;
  let repMembershipId: string;
  let ownerMembershipId: string;
  let tenantBTeamId: string;

  beforeAll(async () => {
    handle = createLocalSqliteDb(testDatabaseUrl);
    runMigrations(handle.client);
    db = handle.db;

    const ownerId = randomUUID();
    const adminId = randomUUID();
    const repId = randomUUID();

    await db.insert(user).values([
      {
        id: ownerId,
        name: "Owner",
        email: `tm-owner-${ownerId}@example.test`,
        emailVerified: true,
      },
      {
        id: adminId,
        name: "Admin",
        email: `tm-admin-${adminId}@example.test`,
        emailVerified: true,
      },
      {
        id: repId,
        name: "Rep",
        email: `tm-rep-${repId}@example.test`,
        emailVerified: true,
      },
    ]);

    const [tenantA] = await db
      .insert(tenants)
      .values({ name: "TM A", slug: `tm-a-${randomUUID()}` })
      .returning();
    const [tenantB] = await db
      .insert(tenants)
      .values({ name: "TM B", slug: `tm-b-${randomUUID()}` })
      .returning();
    if (!tenantA || !tenantB) {
      throw new Error("Failed to seed tenants");
    }
    tenantAId = tenantA.id;
    tenantBId = tenantB.id;

    const [ownerMembership] = await db
      .insert(memberships)
      .values({
        tenantId: tenantAId,
        userId: ownerId,
        role: "OWNER",
        status: "ACTIVE",
      })
      .returning();
    const [adminMembership] = await db
      .insert(memberships)
      .values({
        tenantId: tenantAId,
        userId: adminId,
        role: "ADMIN",
        status: "ACTIVE",
      })
      .returning();
    const [repMembership] = await db
      .insert(memberships)
      .values({
        tenantId: tenantAId,
        userId: repId,
        role: "REP",
        status: "ACTIVE",
      })
      .returning();

    if (!ownerMembership || !adminMembership || !repMembership) {
      throw new Error("Failed to seed memberships");
    }

    ownerMembershipId = ownerMembership.id;
    repMembershipId = repMembership.id;

    ownerActor = {
      sessionId: randomUUID(),
      userId: ownerId,
      email: `tm-owner-${ownerId}@example.test`,
      name: "Owner",
      activeTenantId: tenantAId,
      tenantId: tenantAId,
      membershipId: ownerMembership.id,
      role: "OWNER",
      teamId: null,
      status: "ACTIVE",
      repCsvExportEnabled: false,
    };

    adminActor = {
      sessionId: randomUUID(),
      userId: adminId,
      email: `tm-admin-${adminId}@example.test`,
      name: "Admin",
      activeTenantId: tenantAId,
      tenantId: tenantAId,
      membershipId: adminMembership.id,
      role: "ADMIN",
      teamId: null,
      status: "ACTIVE",
      repCsvExportEnabled: false,
    };

    const otherTeam = await createTeam(
      {
        ...ownerActor,
        tenantId: tenantBId,
      },
      { name: "Tenant B Core", description: "" },
      `t-b-${randomUUID()}`,
      undefined,
      db,
    );
    tenantBTeamId = otherTeam.id;
  });

  afterAll(() => {
    handle.close();
  });

  it("enforces case-insensitive duplicate team names with 409", async () => {
    await createTeam(
      ownerActor,
      { name: "Revenue Ops", description: "Ops" },
      `t1-${randomUUID()}`,
      undefined,
      db,
    );

    await expect(
      createTeam(
        ownerActor,
        { name: "revenue ops", description: "Dup" },
        `t2-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 409,
    );
  });

  it("blocks cross-tenant team_id assignment at both service and DB composite FK layers", async () => {
    await expect(
      updateWorkspaceMember(
        ownerActor,
        repMembershipId,
        { teamId: tenantBTeamId },
        `fk-svc-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 404,
    );

    await expect(
      db
        .update(memberships)
        .set({ teamId: tenantBTeamId })
        .where(eq(memberships.id, repMembershipId)),
    ).rejects.toThrow();
  });

  it("returns 403 when ADMIN attempts to modify, promote to, or remove OWNER", async () => {
    await expect(
      updateWorkspaceMember(
        adminActor,
        ownerMembershipId,
        { role: "ADMIN" },
        `adm-1-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 403,
    );

    await expect(
      updateWorkspaceMember(
        adminActor,
        repMembershipId,
        { role: "OWNER" },
        `adm-2-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 403,
    );

    await expect(
      removeWorkspaceMember(
        adminActor,
        ownerMembershipId,
        `adm-3-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 403,
    );
  });

  it("returns 409 when demoting, suspending, or removing the last active OWNER", async () => {
    await expect(
      updateWorkspaceMember(
        ownerActor,
        ownerMembershipId,
        { role: "ADMIN" },
        `last-1-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 409,
    );

    await expect(
      updateWorkspaceMember(
        ownerActor,
        ownerMembershipId,
        { status: "SUSPENDED" },
        `last-2-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 409,
    );

    await expect(
      removeWorkspaceMember(
        ownerActor,
        ownerMembershipId,
        `last-3-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 409,
    );
  });

  it("nulls memberships.team_id when deleting a team and supports update", async () => {
    const team = await createTeam(
      ownerActor,
      { name: "Enterprise", description: "Initial" },
      `ent-${randomUUID()}`,
      undefined,
      db,
    );
    const renamed = await updateWorkspaceTeam(
      ownerActor,
      team.id,
      { description: "Updated" },
      `ent-u-${randomUUID()}`,
      undefined,
      db,
    );
    expect(renamed.description).toBe("Updated");

    await updateWorkspaceMember(
      ownerActor,
      repMembershipId,
      { teamId: team.id },
      `assign-${randomUUID()}`,
      undefined,
      db,
    );

    const listed = await listWorkspaceTeams(ownerActor, db);
    expect(listed.find((t) => t.id === team.id)?.memberCount).toBe(1);

    await deleteWorkspaceTeam(
      ownerActor,
      team.id,
      `del-${randomUUID()}`,
      undefined,
      db,
    );

    const [repRow] = await db
      .select({ teamId: memberships.teamId })
      .from(memberships)
      .where(eq(memberships.id, repMembershipId))
      .limit(1);
    expect(repRow?.teamId).toBeNull();
  });
});
