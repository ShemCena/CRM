import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  memberships,
  tenants,
  type MembershipStatus,
  type WorkspaceRole,
} from "@/db/schema";
import { forbidden, notFound, unauthorized } from "@/lib/errors";
import { getAuth } from "./auth";
import {
  canManageRole,
  hasPermission,
  type Permission,
  type PermissionCheckOptions,
} from "./permissions";

const uuidSchema = z.uuid();

export interface SessionContext {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  activeTenantId: string | null;
}

export interface MembershipLookup {
  membershipId: string;
  tenantId: string;
  role: WorkspaceRole;
  teamId: string | null;
  status: MembershipStatus;
  repCsvExportEnabled: boolean;
}

export interface TenantActor extends SessionContext {
  tenantId: string;
  membershipId: string;
  role: WorkspaceRole;
  teamId: string | null;
  status: MembershipStatus;
  repCsvExportEnabled: boolean;
}

export interface GuardDeps {
  resolveSession: (headers: Headers) => Promise<SessionContext | null>;
  resolveMembership: (
    userId: string,
    tenantId: string,
  ) => Promise<MembershipLookup | null>;
}

async function defaultResolveSession(
  headers: Headers,
): Promise<SessionContext | null> {
  const result = await getAuth().api.getSession({ headers });
  if (!result?.session || !result?.user) {
    return null;
  }
  const activeTenantId =
    typeof result.session.activeTenantId === "string"
      ? result.session.activeTenantId
      : null;

  return {
    sessionId: result.session.id,
    userId: result.user.id,
    email: result.user.email,
    name: result.user.name,
    activeTenantId,
  };
}

async function defaultResolveMembership(
  userId: string,
  tenantId: string,
): Promise<MembershipLookup | null> {
  const db = getDb();
  const [row] = await db
    .select({
      membershipId: memberships.id,
      tenantId: memberships.tenantId,
      role: memberships.role,
      teamId: memberships.teamId,
      status: memberships.status,
      repCsvExportEnabled: tenants.repCsvExportEnabled,
    })
    .from(memberships)
    .innerJoin(tenants, eq(memberships.tenantId, tenants.id))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.tenantId, tenantId),
        eq(memberships.status, "ACTIVE"),
      ),
    )
    .limit(1);

  return row ?? null;
}

const defaultDeps: GuardDeps = {
  resolveSession: defaultResolveSession,
  resolveMembership: defaultResolveMembership,
};

export async function requireSession(
  req: { headers: Headers },
  deps: Pick<GuardDeps, "resolveSession"> = defaultDeps,
): Promise<SessionContext> {
  const session = await deps.resolveSession(req.headers);
  if (!session) {
    throw unauthorized();
  }
  return session;
}

/**
 * Resolves authenticated user and verifies ACTIVE membership in `tenantId`.
 * Returns 401 when unauthenticated and 404 for malformed, missing, suspended,
 * or cross-tenant workspace IDs so resource existence is never leaked.
 */
export async function requireTenantAccess(
  req: { headers: Headers },
  tenantId: string,
  deps: GuardDeps = defaultDeps,
): Promise<TenantActor> {
  const session = await requireSession(req, deps);
  if (!uuidSchema.safeParse(tenantId).success) {
    throw notFound("Workspace not found", "WORKSPACE_NOT_FOUND");
  }
  const membership = await deps.resolveMembership(session.userId, tenantId);
  if (!membership || membership.status !== "ACTIVE") {
    throw notFound("Workspace not found", "WORKSPACE_NOT_FOUND");
  }
  return {
    ...session,
    tenantId: membership.tenantId,
    membershipId: membership.membershipId,
    role: membership.role,
    teamId: membership.teamId,
    status: membership.status,
    repCsvExportEnabled: membership.repCsvExportEnabled,
  };
}

export function requirePermission(
  actor: TenantActor,
  permission: Permission,
  options?: PermissionCheckOptions,
): void {
  const allowed = hasPermission(actor.role, permission, {
    repCsvExportEnabled:
      options?.repCsvExportEnabled ?? actor.repCsvExportEnabled,
  });
  if (!allowed) {
    throw forbidden(
      "You do not have permission to perform this action",
      "INSUFFICIENT_PERMISSION",
    );
  }
}

export function requireCanManageRole(
  actor: TenantActor,
  targetRole: WorkspaceRole,
): void {
  if (!canManageRole(actor.role, targetRole)) {
    throw forbidden(
      "You do not have permission to manage this role",
      "ROLE_HIERARCHY_FORBIDDEN",
    );
  }
}
