import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalSqliteDb, type Database, type LocalSqliteHandle } from "@/db";
import {
  account,
  auditLogs,
  memberships,
  tenants,
  user,
  workspaceInvites,
} from "@/db/schema";
import { generateOpaqueToken, sha256Hex } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import {
  acceptWorkspaceInvite,
  createWorkspaceInvite,
  revokeWorkspaceInvite,
} from "@/modules/workspaces/service";
import { runMigrations } from "../../scripts/migrate.mjs";

const testDatabaseUrl = process.env.TEST_DATABASE_URL || ":memory:";

describe("invites DB integration", () => {
  let handle: LocalSqliteHandle;
  let db: Database;
  let tenantAId: string;
  let ownerActor: TenantActor;
  let adminActor: TenantActor;

  beforeAll(async () => {
    handle = createLocalSqliteDb(testDatabaseUrl);
    runMigrations(handle.client);
    db = handle.db;

    const ownerId = randomUUID();
    const adminId = randomUUID();

    await db.insert(user).values([
      {
        id: ownerId,
        name: "Invite Owner",
        email: `inv-owner-${ownerId}@example.test`,
        emailVerified: true,
      },
      {
        id: adminId,
        name: "Invite Admin",
        email: `inv-admin-${adminId}@example.test`,
        emailVerified: true,
      },
    ]);

    const [tenantA] = await db
      .insert(tenants)
      .values({ name: "Invites A", slug: `inv-a-${randomUUID()}` })
      .returning();
    if (!tenantA) {
      throw new Error("Failed to seed invite tenant");
    }
    tenantAId = tenantA.id;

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

    if (!ownerMembership || !adminMembership) {
      throw new Error("Failed to seed invite memberships");
    }

    ownerActor = {
      sessionId: randomUUID(),
      userId: ownerId,
      email: `inv-owner-${ownerId}@example.test`,
      name: "Invite Owner",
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
      email: `inv-admin-${adminId}@example.test`,
      name: "Invite Admin",
      activeTenantId: tenantAId,
      tenantId: tenantAId,
      membershipId: adminMembership.id,
      role: "ADMIN",
      teamId: null,
      status: "ACTIVE",
      repCsvExportEnabled: false,
    };
  });

  afterAll(() => {
    handle.close();
  });

  it("blocks ADMIN from inviting OWNER with 403", async () => {
    await expect(
      createWorkspaceInvite(
        adminActor,
        { email: `new-owner-${randomUUID()}@example.test`, role: "OWNER" },
        `adm-inv-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 403,
    );
  });

  it("blocks ADMIN from revoking an OWNER invite with 403", async () => {
    const created = await createWorkspaceInvite(
      ownerActor,
      { email: `owner-rev-${randomUUID()}@example.test`, role: "OWNER" },
      `own-inv-${randomUUID()}`,
      undefined,
      db,
    );

    await expect(
      revokeWorkspaceInvite(
        adminActor,
        created.invite.id,
        `adm-rev-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 403,
    );
  });

  it("rejects unauthenticated acceptance for existing user without attaching password, and accepts when matching user is signed in", async () => {
    const existingUserId = randomUUID();
    const existingEmail = `existing-${existingUserId}@example.test`;
    await db.insert(user).values({
      id: existingUserId,
      name: "Existing User",
      email: existingEmail,
      emailVerified: true,
    });

    const created = await createWorkspaceInvite(
      ownerActor,
      { email: existingEmail, role: "VIEWER" },
      `ex-inv-${randomUUID()}`,
      undefined,
      db,
    );
    const token = new URL(created.invitePath, "http://localhost").searchParams.get(
      "token",
    );

    // Unauthenticated attempt with password must fail neutrally and never attach credentials.
    await expect(
      acceptWorkspaceInvite(
        {
          token: token ?? "",
          name: "Attacker",
          password: "attacker-password-1234",
        },
        `ex-unauth-${randomUUID()}`,
        undefined,
        db,
        null,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.status === 400 &&
        err.code === "INVALID_INVITE",
    );

    const accountsAfterUnauth = await db
      .select({ id: account.id })
      .from(account)
      .where(eq(account.userId, existingUserId));
    expect(accountsAfterUnauth).toHaveLength(0);

    // Authenticated mismatched user also fails neutrally.
    await expect(
      acceptWorkspaceInvite(
        { token: token ?? "" },
        `ex-mismatch-${randomUUID()}`,
        undefined,
        db,
        { id: ownerActor.userId, email: ownerActor.email },
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.status === 400 &&
        err.code === "INVALID_INVITE",
    );

    // Authenticated matching user succeeds without attaching a password.
    const accepted = await acceptWorkspaceInvite(
      { token: token ?? "", password: "ignored-password-1234" },
      `ex-auth-${randomUUID()}`,
      undefined,
      db,
      { id: existingUserId, email: existingEmail },
    );
    expect(accepted.tenantId).toBe(tenantAId);
    expect(accepted.role).toBe("VIEWER");
    expect(accepted.requiresSignIn).toBe(false);

    const accountsAfterAuth = await db
      .select({ id: account.id })
      .from(account)
      .where(eq(account.userId, existingUserId));
    expect(accountsAfterAuth).toHaveLength(0);
  });

  it("hashes invite token with SHA-256, never returns tokenHash, and enforces single-use acceptance", async () => {
    const inviteEmail = `invitee-${randomUUID()}@example.test`;
    const created = await createWorkspaceInvite(
      ownerActor,
      { email: inviteEmail, role: "REP" },
      `inv-c-${randomUUID()}`,
      undefined,
      db,
    );

    expect("tokenHash" in created.invite).toBe(false);
    const token = new URL(created.invitePath, "http://localhost").searchParams.get(
      "token",
    );
    expect(token).toBeTruthy();

    const [stored] = await db
      .select()
      .from(workspaceInvites)
      .where(eq(workspaceInvites.id, created.invite.id))
      .limit(1);
    expect(stored?.tokenHash).toBe(sha256Hex(token ?? ""));
    expect(stored?.tokenHash).not.toBe(token);

    // Audit log must never contain raw token or token hash.
    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, created.invite.id))
      .limit(1);
    const serializedAudit = JSON.stringify(auditRow?.diffSummary ?? {});
    expect(serializedAudit).not.toContain(token ?? "");
    expect(serializedAudit).not.toContain(stored?.tokenHash ?? "");
    expect(serializedAudit).not.toContain(inviteEmail);

    // Duplicate pending invite returns 409.
    await expect(
      createWorkspaceInvite(
        ownerActor,
        { email: inviteEmail, role: "REP" },
        `inv-dup-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AppError && err.status === 409,
    );

    // Accepting creates user + membership atomically.
    const accepted = await acceptWorkspaceInvite(
      {
        token: token ?? "",
        name: "New Rep",
        password: "strong-password-1234",
      },
      `inv-acc-${randomUUID()}`,
      undefined,
      db,
    );
    expect(accepted.tenantId).toBe(tenantAId);
    expect(accepted.role).toBe("REP");

    // Replaying the same token returns generic 400.
    await expect(
      acceptWorkspaceInvite(
        {
          token: token ?? "",
          name: "New Rep",
          password: "strong-password-1234",
        },
        `inv-rep-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.status === 400 &&
        err.code === "INVALID_INVITE",
    );
  });

  it("returns generic 400 for revoked, expired, and unknown invite tokens", async () => {
    const revokedEmail = `revoked-${randomUUID()}@example.test`;
    const created = await createWorkspaceInvite(
      ownerActor,
      { email: revokedEmail, role: "VIEWER" },
      `rev-c-${randomUUID()}`,
      undefined,
      db,
    );
    const revokedToken = new URL(
      created.invitePath,
      "http://localhost",
    ).searchParams.get("token");

    await revokeWorkspaceInvite(
      ownerActor,
      created.invite.id,
      `rev-d-${randomUUID()}`,
      undefined,
      db,
    );

    await expect(
      acceptWorkspaceInvite(
        {
          token: revokedToken ?? "",
          name: "Revoked",
          password: "strong-password-1234",
        },
        `rev-a-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.status === 400 &&
        err.code === "INVALID_INVITE",
    );

    const expiredToken = generateOpaqueToken(32);
    await db.insert(workspaceInvites).values({
      tenantId: tenantAId,
      emailNormalized: `expired-${randomUUID()}@example.test`,
      role: "REP",
      tokenHash: sha256Hex(expiredToken),
      invitedByUserId: ownerActor.userId,
      expiresAt: new Date(Date.now() - 60_000),
    });

    await expect(
      acceptWorkspaceInvite(
        {
          token: expiredToken,
          name: "Expired",
          password: "strong-password-1234",
        },
        `exp-a-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.status === 400 &&
        err.code === "INVALID_INVITE",
    );

    await expect(
      acceptWorkspaceInvite(
        {
          token: generateOpaqueToken(32),
          name: "Unknown",
          password: "strong-password-1234",
        },
        `unk-a-${randomUUID()}`,
        undefined,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.status === 400 &&
        err.code === "INVALID_INVITE",
    );
  });
});
