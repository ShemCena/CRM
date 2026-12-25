import { describe, expect, it } from "vitest";
import { companies } from "@/db/schema";
import { workspaceRoleValues } from "@/db/schema/enums";
import {
  buildRecordScopeWhere,
  canAccessRecord,
  canManageRole,
  canMutateRecord,
  canReadTeam,
  getCsvExportScope,
  getRecordScope,
  getTeamReadScope,
  hasPermission,
  PERMISSIONS,
  type Permission,
  type WorkspaceRole,
} from "@/modules/auth-rbac/permissions";

const EXPECTED_STATIC_MATRIX: Record<
  WorkspaceRole,
  ReadonlySet<Exclude<Permission, "csv:export">>
> = {
  OWNER: new Set([
    "workspace:read",
    "workspace:update",
    "workspace:delete",
    "ownership:transfer",
    "team:read",
    "team:manage",
    "member:read",
    "member:invite",
    "member:update",
    "member:remove",
    "audit:read",
    "crm:read",
    "crm:write",
    "crm:delete",
    "crm:restore",
    "custom_field:read",
    "custom_field:manage",
    "pipeline:manage",
    "view:share",
    "quota:manage",
    "integration:manage",
    "financial_sync:read",
    "financial_sync:retry",
  ]),
  ADMIN: new Set([
    "workspace:read",
    "workspace:update",
    "team:read",
    "team:manage",
    "member:read",
    "member:invite",
    "member:update",
    "member:remove",
    "audit:read",
    "crm:read",
    "crm:write",
    "crm:delete",
    "crm:restore",
    "custom_field:read",
    "custom_field:manage",
    "pipeline:manage",
    "view:share",
    "quota:manage",
    "integration:manage",
    "financial_sync:read",
    "financial_sync:retry",
  ]),
  MANAGER: new Set([
    "workspace:read",
    "team:read",
    "member:read",
    "crm:read",
    "crm:write",
    "crm:delete",
    "custom_field:read",
  ]),
  REP: new Set([
    "workspace:read",
    "team:read",
    "member:read",
    "crm:read",
    "crm:write",
    "custom_field:read",
  ]),
  VIEWER: new Set([
    "workspace:read",
    "team:read",
    "member:read",
    "crm:read",
    "custom_field:read",
  ]),
  FINANCE: new Set([
    "workspace:read",
    "team:read",
    "member:read",
    "audit:read",
    "crm:read",
    "custom_field:read",
    "financial_sync:read",
    "financial_sync:retry",
  ]),
  INTEGRATION: new Set([
    "workspace:read",
    "team:read",
    "member:read",
    "crm:read",
    "custom_field:read",
  ]),
};

describe("RBAC permissions matrix", () => {
  it("matches canonical 6-role x static permission matrix", () => {
    for (const role of workspaceRoleValues) {
      for (const permission of PERMISSIONS) {
        if (permission === "csv:export") continue;
        expect(
          hasPermission(role, permission),
          `${role} -> ${permission}`,
        ).toBe(EXPECTED_STATIC_MATRIX[role].has(permission));
      }
    }
  });

  it("enforces csv:export scopes with REP default-deny policy", () => {
    expect(getCsvExportScope("OWNER", false)).toBe("ALL");
    expect(getCsvExportScope("ADMIN", false)).toBe("ALL");
    expect(getCsvExportScope("MANAGER", false)).toBe("TEAM");
    expect(getCsvExportScope("REP", false)).toBe("DENY");
    expect(getCsvExportScope("REP", true)).toBe("OWN");
    expect(getCsvExportScope("VIEWER", true)).toBe("DENY");
    expect(getCsvExportScope("FINANCE", true)).toBe("DENY");
    expect(getCsvExportScope("INTEGRATION", true)).toBe("DENY");

    expect(hasPermission("REP", "csv:export")).toBe(false);
    expect(
      hasPermission("REP", "csv:export", { repCsvExportEnabled: false }),
    ).toBe(false);
    expect(
      hasPermission("REP", "csv:export", { repCsvExportEnabled: true }),
    ).toBe(true);
    expect(
      hasPermission("VIEWER", "csv:export", { repCsvExportEnabled: true }),
    ).toBe(false);
  });

  it("applies team_id read scoping predicates correctly", () => {
    expect(getTeamReadScope("OWNER")).toBe("ALL");
    expect(getTeamReadScope("ADMIN")).toBe("ALL");
    expect(getTeamReadScope("VIEWER")).toBe("ALL");
    expect(getTeamReadScope("MANAGER")).toBe("OWN_TEAM");
    expect(getTeamReadScope("REP")).toBe("OWN_TEAM");
    expect(getTeamReadScope("INTEGRATION")).toBe("OWN_TEAM");

    expect(canReadTeam("OWNER", null, "team-b")).toBe(true);
    expect(canReadTeam("ADMIN", "team-a", "team-b")).toBe(true);
    expect(canReadTeam("VIEWER", null, "team-b")).toBe(true);

    expect(canReadTeam("MANAGER", "team-a", "team-a")).toBe(true);
    expect(canReadTeam("MANAGER", "team-a", "team-b")).toBe(false);
    expect(canReadTeam("REP", null, "team-a")).toBe(false);
    expect(canReadTeam("REP", "team-a", null)).toBe(false);
    expect(canReadTeam("INTEGRATION", "team-a", "team-a")).toBe(true);
    expect(canReadTeam("INTEGRATION", "team-a", "team-b")).toBe(false);
  });

  it("prevents ADMIN and lower roles from managing OWNER", () => {
    for (const target of workspaceRoleValues) {
      expect(canManageRole("OWNER", target)).toBe(true);
      expect(canManageRole("ADMIN", target)).toBe(target !== "OWNER");
      expect(canManageRole("MANAGER", target)).toBe(false);
      expect(canManageRole("REP", target)).toBe(false);
      expect(canManageRole("VIEWER", target)).toBe(false);
      expect(canManageRole("INTEGRATION", target)).toBe(false);
    }
  });

  it("enforces CRM record scoping across ALL, TEAM, and OWN scopes", () => {
    expect(getRecordScope("OWNER")).toBe("ALL");
    expect(getRecordScope("ADMIN")).toBe("ALL");
    expect(getRecordScope("VIEWER")).toBe("ALL");
    expect(getRecordScope("MANAGER")).toBe("TEAM");
    expect(getRecordScope("INTEGRATION")).toBe("TEAM");
    expect(getRecordScope("REP")).toBe("OWN");

    const record = {
      tenantId: "tenant-a",
      ownerUserId: "rep-1",
      teamId: "team-a",
    };

    // Cross-tenant is always denied regardless of role.
    expect(
      canAccessRecord(
        { tenantId: "tenant-b", userId: "owner-1", role: "OWNER", teamId: null },
        record,
      ),
    ).toBe(false);

    // Same-tenant read access.
    expect(
      canAccessRecord(
        { tenantId: "tenant-a", userId: "viewer-1", role: "VIEWER", teamId: null },
        record,
      ),
    ).toBe(true);
    expect(
      canAccessRecord(
        { tenantId: "tenant-a", userId: "mgr-1", role: "MANAGER", teamId: "team-a" },
        record,
      ),
    ).toBe(true);
    expect(
      canAccessRecord(
        { tenantId: "tenant-a", userId: "mgr-2", role: "MANAGER", teamId: "team-b" },
        record,
      ),
    ).toBe(false);
    expect(
      canAccessRecord(
        { tenantId: "tenant-a", userId: "mgr-3", role: "MANAGER", teamId: null },
        record,
      ),
    ).toBe(false);
    expect(
      canAccessRecord(
        { tenantId: "tenant-a", userId: "rep-1", role: "REP", teamId: "team-a" },
        record,
      ),
    ).toBe(true);
    expect(
      canAccessRecord(
        { tenantId: "tenant-a", userId: "rep-2", role: "REP", teamId: "team-a" },
        record,
      ),
    ).toBe(false);

    // Mutation checks combine permission + record scope.
    expect(
      canMutateRecord(
        { tenantId: "tenant-a", userId: "rep-1", role: "REP", teamId: "team-a" },
        record,
        "crm:write",
      ),
    ).toBe(true);
    expect(
      canMutateRecord(
        { tenantId: "tenant-a", userId: "rep-1", role: "REP", teamId: "team-a" },
        record,
        "crm:delete",
      ),
    ).toBe(false);
    expect(
      canMutateRecord(
        { tenantId: "tenant-a", userId: "viewer-1", role: "VIEWER", teamId: null },
        record,
        "crm:write",
      ),
    ).toBe(false);
    expect(
      canMutateRecord(
        { tenantId: "tenant-a", userId: "int-1", role: "INTEGRATION", teamId: "team-a" },
        record,
        "crm:write",
      ),
    ).toBe(false);
    expect(
      canMutateRecord(
        { tenantId: "tenant-a", userId: "mgr-1", role: "MANAGER", teamId: "team-a" },
        record,
        "crm:delete",
      ),
    ).toBe(true);
    expect(
      canMutateRecord(
        { tenantId: "tenant-a", userId: "mgr-2", role: "MANAGER", teamId: "team-b" },
        record,
        "crm:delete",
      ),
    ).toBe(false);
  });

  it("builds SQLite WHERE clauses for tenant and role scopes", () => {
    const cols = {
      tenantId: companies.tenantId,
      ownerUserId: companies.ownerUserId,
      teamId: companies.teamId,
    };

    const ownerClause = buildRecordScopeWhere(
      { tenantId: "t1", userId: "u1", role: "OWNER", teamId: null },
      cols,
    );
    const mgrNoTeamClause = buildRecordScopeWhere(
      { tenantId: "t1", userId: "u1", role: "MANAGER", teamId: null },
      cols,
    );
    const mgrTeamClause = buildRecordScopeWhere(
      { tenantId: "t1", userId: "u1", role: "MANAGER", teamId: "tm1" },
      cols,
    );
    const repClause = buildRecordScopeWhere(
      { tenantId: "t1", userId: "u1", role: "REP", teamId: "tm1" },
      cols,
    );

    expect(ownerClause).toBeDefined();
    expect(mgrNoTeamClause).toBeDefined();
    expect(mgrTeamClause).toBeDefined();
    expect(repClause).toBeDefined();
  });
});
