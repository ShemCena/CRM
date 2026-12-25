import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import {
  requireCanManageRole,
  requirePermission,
  requireSession,
  requireTenantAccess,
  type GuardDeps,
  type SessionContext,
  type TenantActor,
} from "@/modules/auth-rbac/guards";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const TEAM_A = "33333333-3333-4333-8333-333333333333";

const baseSession: SessionContext = {
  sessionId: "sess_1",
  userId: "user_1",
  email: "owner@example.com",
  name: "Owner",
  activeTenantId: TENANT_A,
};

function makeReq() {
  return { headers: new Headers() };
}

async function expectAppErrorStatus(
  fn: () => unknown,
  expectedStatus: number,
): Promise<AppError> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(expectedStatus);
    return err as AppError;
  }
  throw new Error(`Expected AppError(${expectedStatus}) to be thrown`);
}

describe("auth-rbac guards", () => {
  it("returns 401 when no session exists", async () => {
    const deps: GuardDeps = {
      resolveSession: async () => null,
      resolveMembership: async () => null,
    };
    await expectAppErrorStatus(() => requireSession(makeReq(), deps), 401);
    await expectAppErrorStatus(
      () => requireTenantAccess(makeReq(), TENANT_A, deps),
      401,
    );
  });

  it("returns 404 for malformed, cross-tenant, missing, or suspended memberships", async () => {
    const deps: GuardDeps = {
      resolveSession: async () => baseSession,
      resolveMembership: async (_userId, tenantId) => {
        if (tenantId === TENANT_A) {
          return {
            membershipId: "mem_1",
            tenantId: TENANT_A,
            role: "ADMIN",
            teamId: TEAM_A,
            status: "ACTIVE",
            repCsvExportEnabled: false,
          };
        }
        if (tenantId === TENANT_B) {
          return {
            membershipId: "mem_2",
            tenantId: TENANT_B,
            role: "REP",
            teamId: null,
            status: "SUSPENDED",
            repCsvExportEnabled: false,
          };
        }
        return null;
      },
    };

    await expectAppErrorStatus(
      () => requireTenantAccess(makeReq(), "not-a-uuid", deps),
      404,
    );
    await expectAppErrorStatus(
      () =>
        requireTenantAccess(
          makeReq(),
          "99999999-9999-4999-8999-999999999999",
          deps,
        ),
      404,
    );
    await expectAppErrorStatus(
      () => requireTenantAccess(makeReq(), TENANT_B, deps),
      404,
    );

    const actor = await requireTenantAccess(makeReq(), TENANT_A, deps);
    expect(actor.tenantId).toBe(TENANT_A);
    expect(actor.role).toBe("ADMIN");
  });

  it("returns 403 for in-tenant permission denials and honors repCsvExportEnabled", async () => {
    const repActor: TenantActor = {
      ...baseSession,
      tenantId: TENANT_A,
      membershipId: "mem_rep",
      role: "REP",
      teamId: TEAM_A,
      status: "ACTIVE",
      repCsvExportEnabled: false,
    };

    expect(() => requirePermission(repActor, "workspace:read")).not.toThrow();
    await expectAppErrorStatus(
      () => requirePermission(repActor, "workspace:update"),
      403,
    );
    await expectAppErrorStatus(
      () => requirePermission(repActor, "audit:read"),
      403,
    );
    await expectAppErrorStatus(
      () => requirePermission(repActor, "csv:export"),
      403,
    );
    expect(() =>
      requirePermission(
        { ...repActor, repCsvExportEnabled: true },
        "csv:export",
      ),
    ).not.toThrow();
  });

  it("enforces role hierarchy (403 when ADMIN targets OWNER)", async () => {
    const adminActor: TenantActor = {
      ...baseSession,
      tenantId: TENANT_A,
      membershipId: "mem_admin",
      role: "ADMIN",
      teamId: null,
      status: "ACTIVE",
      repCsvExportEnabled: false,
    };

    expect(() => requireCanManageRole(adminActor, "MANAGER")).not.toThrow();
    await expectAppErrorStatus(
      () => requireCanManageRole(adminActor, "OWNER"),
      403,
    );
  });
});
