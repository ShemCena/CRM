import { and, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { WorkspaceRole } from "@/db/schema/enums";

export type { WorkspaceRole };

export const PERMISSIONS = [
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
  "csv:export",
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
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type TeamScope = "ALL" | "OWN_TEAM";
export type RecordScope = "ALL" | "TEAM" | "OWN";
export type CsvExportScope = "ALL" | "TEAM" | "OWN" | "DENY";

export const ROLE_PERMISSIONS: Record<
  WorkspaceRole,
  ReadonlySet<Permission>
> = {
  OWNER: new Set<Permission>([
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
    "csv:export",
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
  ADMIN: new Set<Permission>([
    "workspace:read",
    "workspace:update",
    "team:read",
    "team:manage",
    "member:read",
    "member:invite",
    "member:update",
    "member:remove",
    "audit:read",
    "csv:export",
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
  MANAGER: new Set<Permission>([
    "workspace:read",
    "team:read",
    "member:read",
    "csv:export",
    "crm:read",
    "crm:write",
    "crm:delete",
    "custom_field:read",
  ]),
  REP: new Set<Permission>([
    "workspace:read",
    "team:read",
    "member:read",
    "crm:read",
    "crm:write",
    "custom_field:read",
  ]),
  VIEWER: new Set<Permission>([
    "workspace:read",
    "team:read",
    "member:read",
    "crm:read",
    "custom_field:read",
  ]),
  FINANCE: new Set<Permission>([
    "workspace:read",
    "team:read",
    "member:read",
    "audit:read",
    "crm:read",
    "custom_field:read",
    "financial_sync:read",
    "financial_sync:retry",
  ]),
  INTEGRATION: new Set<Permission>([
    "workspace:read",
    "team:read",
    "member:read",
    "crm:read",
    "custom_field:read",
  ]),
};

export interface PermissionCheckOptions {
  repCsvExportEnabled?: boolean;
}

export function getCsvExportScope(
  role: WorkspaceRole,
  repCsvExportEnabled = false,
): CsvExportScope {
  switch (role) {
    case "OWNER":
    case "ADMIN":
      return "ALL";
    case "MANAGER":
      return "TEAM";
    case "REP":
      return repCsvExportEnabled ? "OWN" : "DENY";
    case "VIEWER":
    case "FINANCE":
    case "INTEGRATION":
      return "DENY";
  }
}

export function hasPermission(
  role: WorkspaceRole,
  permission: Permission,
  options?: PermissionCheckOptions,
): boolean {
  if (permission === "csv:export") {
    return getCsvExportScope(role, options?.repCsvExportEnabled ?? false) !== "DENY";
  }
  return ROLE_PERMISSIONS[role].has(permission);
}

export function getTeamReadScope(role: WorkspaceRole): TeamScope {
  switch (role) {
    case "OWNER":
    case "ADMIN":
    case "VIEWER":
    case "FINANCE":
      return "ALL";
    case "MANAGER":
    case "REP":
    case "INTEGRATION":
      return "OWN_TEAM";
  }
}

export function canReadTeam(
  role: WorkspaceRole,
  actorTeamId: string | null,
  targetTeamId: string | null,
): boolean {
  if (getTeamReadScope(role) === "ALL") {
    return true;
  }
  if (!actorTeamId || !targetTeamId) {
    return false;
  }
  return actorTeamId === targetTeamId;
}

/**
 * Enforces privilege hierarchy for invite, update, and remove mutations:
 * - Only OWNER and ADMIN may manage members.
 * - ADMIN may never invite, promote, modify, suspend, or remove an OWNER.
 */
export function canManageRole(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole,
): boolean {
  if (actorRole === "OWNER") {
    return true;
  }
  if (actorRole === "ADMIN") {
    return targetRole !== "OWNER";
  }
  return false;
}

export interface RecordActor {
  tenantId: string;
  userId: string;
  role: WorkspaceRole;
  teamId: string | null;
}

export interface ScopedRecord {
  tenantId?: string;
  ownerUserId: string | null;
  teamId: string | null;
}

export function getRecordScope(role: WorkspaceRole): RecordScope {
  switch (role) {
    case "OWNER":
    case "ADMIN":
    case "VIEWER":
    case "FINANCE":
      return "ALL";
    case "MANAGER":
    case "INTEGRATION":
      return "TEAM";
    case "REP":
      return "OWN";
  }
}

export function canAccessRecord(
  actor: RecordActor,
  record: ScopedRecord,
): boolean {
  if (record.tenantId !== undefined && record.tenantId !== actor.tenantId) {
    return false;
  }
  const scope = getRecordScope(actor.role);
  if (scope === "ALL") {
    return true;
  }
  if (scope === "TEAM") {
    if (!actor.teamId || !record.teamId) {
      return false;
    }
    return actor.teamId === record.teamId;
  }
  return record.ownerUserId === actor.userId;
}

export function canMutateRecord(
  actor: RecordActor,
  record: ScopedRecord,
  permission: Permission = "crm:write",
): boolean {
  if (!hasPermission(actor.role, permission)) {
    return false;
  }
  return canAccessRecord(actor, record);
}

export function buildRecordScopeWhere(
  actor: RecordActor,
  cols: {
    tenantId: AnyColumn;
    ownerUserId: AnyColumn;
    teamId: AnyColumn;
  },
): SQL {
  const tenantClause = eq(cols.tenantId, actor.tenantId);
  const scope = getRecordScope(actor.role);
  if (scope === "ALL") {
    return tenantClause;
  }
  if (scope === "TEAM") {
    if (!actor.teamId) {
      return and(tenantClause, sql`1 = 0`)!;
    }
    return and(tenantClause, eq(cols.teamId, actor.teamId))!;
  }
  return and(tenantClause, eq(cols.ownerUserId, actor.userId))!;
}
