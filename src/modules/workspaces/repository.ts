import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import {
  account,
  memberships,
  session,
  teams,
  tenants,
  user,
  workspaceInvites,
  type MembershipRow,
  type MembershipStatus,
  type TeamRow,
  type TenantRow,
  type ThemePreference,
  type WorkspaceInviteRow,
  type WorkspaceRole,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";

export interface WorkspaceSummaryRow {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  teamId: string | null;
  defaultCurrency: string;
  repCsvExportEnabled: boolean;
  themePreference: ThemePreference;
}

export interface TeamWithCountRow {
  id: string;
  name: string;
  description: string;
  memberCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemberWithDetailsRow {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  teamId: string | null;
  teamName: string | null;
  status: MembershipStatus;
  createdAt: Date;
}

export async function listUserWorkspaces(
  executor: DbExecutor,
  userId: string,
): Promise<WorkspaceSummaryRow[]> {
  return executor
    .select({
      id: tenants.id,
      name: tenants.name,
      slug: tenants.slug,
      role: memberships.role,
      teamId: memberships.teamId,
      defaultCurrency: tenants.defaultCurrency,
      repCsvExportEnabled: tenants.repCsvExportEnabled,
      themePreference: memberships.themePreference,
    })
    .from(memberships)
    .innerJoin(tenants, eq(memberships.tenantId, tenants.id))
    .where(
      and(eq(memberships.userId, userId), eq(memberships.status, "ACTIVE")),
    )
    .orderBy(asc(tenants.name));
}

export async function findUserWorkspace(
  executor: DbExecutor,
  userId: string,
  tenantId: string,
): Promise<WorkspaceSummaryRow | null> {
  const [row] = await executor
    .select({
      id: tenants.id,
      name: tenants.name,
      slug: tenants.slug,
      role: memberships.role,
      teamId: memberships.teamId,
      defaultCurrency: tenants.defaultCurrency,
      repCsvExportEnabled: tenants.repCsvExportEnabled,
      themePreference: memberships.themePreference,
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

export async function findTenantById(
  executor: DbExecutor,
  tenantId: string,
): Promise<TenantRow | null> {
  const [row] = await executor
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return row ?? null;
}

export async function updateSessionActiveTenant(
  executor: DbExecutor,
  sessionId: string,
  userId: string,
  tenantId: string,
): Promise<boolean> {
  const updated = await executor
    .update(session)
    .set({
      activeTenantId: tenantId,
      updatedAt: new Date(),
    })
    .where(and(eq(session.id, sessionId), eq(session.userId, userId)))
    .returning({ id: session.id });
  return updated.length > 0;
}

export async function updateTenantSettings(
  executor: DbExecutor,
  tenantId: string,
  patch: {
    name?: string;
    defaultCurrency?: string;
    repCsvExportEnabled?: boolean;
  },
): Promise<TenantRow | null> {
  const [row] = await executor
    .update(tenants)
    .set({
      ...patch,
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, tenantId))
    .returning();
  return row ?? null;
}

export async function updateMembershipTheme(
  executor: DbExecutor,
  tenantId: string,
  membershipId: string,
  themePreference: ThemePreference,
): Promise<MembershipRow | null> {
  const [row] = await executor
    .update(memberships)
    .set({
      themePreference,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.id, membershipId),
      ),
    )
    .returning();
  return row ?? null;
}

export async function listTeamsWithCounts(
  executor: DbExecutor,
  tenantId: string,
): Promise<TeamWithCountRow[]> {
  const rows = await executor
    .select({
      id: teams.id,
      name: teams.name,
      description: teams.description,
      memberCount: sql<number>`count(case when ${memberships.status} = 'ACTIVE' then ${memberships.id} end)`,
      createdAt: teams.createdAt,
      updatedAt: teams.updatedAt,
    })
    .from(teams)
    .leftJoin(
      memberships,
      and(
        eq(memberships.tenantId, teams.tenantId),
        eq(memberships.teamId, teams.id),
      ),
    )
    .where(eq(teams.tenantId, tenantId))
    .groupBy(teams.id)
    .orderBy(asc(teams.name));

  return rows;
}

export async function findTeamById(
  executor: DbExecutor,
  tenantId: string,
  teamId: string,
): Promise<TeamRow | null> {
  const [row] = await executor
    .select()
    .from(teams)
    .where(and(eq(teams.tenantId, tenantId), eq(teams.id, teamId)))
    .limit(1);
  return row ?? null;
}

export async function countActiveMembersInTeam(
  executor: DbExecutor,
  tenantId: string,
  teamId: string,
): Promise<number> {
  const [row] = await executor
    .select({ count: sql<number>`count(*)` })
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.teamId, teamId),
        eq(memberships.status, "ACTIVE"),
      ),
    );
  return row?.count ?? 0;
}

export async function insertTeam(
  executor: DbExecutor,
  input: { tenantId: string; name: string; description: string },
): Promise<TeamRow> {
  const [row] = await executor
    .insert(teams)
    .values({
      tenantId: input.tenantId,
      name: input.name,
      description: input.description,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert team");
  }
  return row;
}

export async function updateTeam(
  executor: DbExecutor,
  tenantId: string,
  teamId: string,
  patch: { name?: string; description?: string },
): Promise<TeamRow | null> {
  const [row] = await executor
    .update(teams)
    .set({
      ...patch,
      updatedAt: new Date(),
    })
    .where(and(eq(teams.tenantId, tenantId), eq(teams.id, teamId)))
    .returning();
  return row ?? null;
}

export async function clearTeamFromMemberships(
  executor: DbExecutor,
  tenantId: string,
  teamId: string,
): Promise<number> {
  const updated = await executor
    .update(memberships)
    .set({
      teamId: null,
      updatedAt: new Date(),
    })
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.teamId, teamId)))
    .returning({ id: memberships.id });
  return updated.length;
}

export async function clearTeamFromInvites(
  executor: DbExecutor,
  tenantId: string,
  teamId: string,
): Promise<number> {
  const updated = await executor
    .update(workspaceInvites)
    .set({ teamId: null })
    .where(
      and(
        eq(workspaceInvites.tenantId, tenantId),
        eq(workspaceInvites.teamId, teamId),
      ),
    )
    .returning({ id: workspaceInvites.id });
  return updated.length;
}

export async function deleteTeam(
  executor: DbExecutor,
  tenantId: string,
  teamId: string,
): Promise<TeamRow | null> {
  const [row] = await executor
    .delete(teams)
    .where(and(eq(teams.tenantId, tenantId), eq(teams.id, teamId)))
    .returning();
  return row ?? null;
}

export async function listMembers(
  executor: DbExecutor,
  tenantId: string,
): Promise<MemberWithDetailsRow[]> {
  return executor
    .select({
      id: memberships.id,
      userId: memberships.userId,
      name: user.name,
      email: user.email,
      role: memberships.role,
      teamId: memberships.teamId,
      teamName: teams.name,
      status: memberships.status,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(user, eq(memberships.userId, user.id))
    .leftJoin(
      teams,
      and(
        eq(memberships.tenantId, teams.tenantId),
        eq(memberships.teamId, teams.id),
      ),
    )
    .where(eq(memberships.tenantId, tenantId))
    .orderBy(asc(memberships.createdAt), asc(memberships.id));
}

export async function findMemberWithDetailsById(
  executor: DbExecutor,
  tenantId: string,
  membershipId: string,
): Promise<MemberWithDetailsRow | null> {
  const [row] = await executor
    .select({
      id: memberships.id,
      userId: memberships.userId,
      name: user.name,
      email: user.email,
      role: memberships.role,
      teamId: memberships.teamId,
      teamName: teams.name,
      status: memberships.status,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(user, eq(memberships.userId, user.id))
    .leftJoin(
      teams,
      and(
        eq(memberships.tenantId, teams.tenantId),
        eq(memberships.teamId, teams.id),
      ),
    )
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.id, membershipId),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function findMembershipByIdForUpdate(
  executor: DbExecutor,
  tenantId: string,
  membershipId: string,
): Promise<MembershipRow | null> {
  const [row] = await executor
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.id, membershipId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findMembershipByUser(
  executor: DbExecutor,
  tenantId: string,
  userId: string,
): Promise<MembershipRow | null> {
  const [row] = await executor
    .select()
    .from(memberships)
    .where(
      and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId)),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Locks active OWNER rows for a tenant inside the current transaction so
 * concurrent demotions/suspensions/removals cannot drop the count to zero.
 */
export async function lockAndCountActiveOwners(
  executor: DbExecutor,
  tenantId: string,
): Promise<number> {
  const rows = await executor
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.role, "OWNER"),
        eq(memberships.status, "ACTIVE"),
      ),
    );
  return rows.length;
}

export async function updateMembership(
  executor: DbExecutor,
  tenantId: string,
  membershipId: string,
  patch: {
    role?: WorkspaceRole;
    teamId?: string | null;
    status?: MembershipStatus;
  },
): Promise<MembershipRow | null> {
  const [row] = await executor
    .update(memberships)
    .set({
      ...patch,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.id, membershipId),
      ),
    )
    .returning();
  return row ?? null;
}

export async function deleteMembership(
  executor: DbExecutor,
  tenantId: string,
  membershipId: string,
): Promise<MembershipRow | null> {
  const [row] = await executor
    .delete(memberships)
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.id, membershipId),
      ),
    )
    .returning();
  return row ?? null;
}

export async function insertMembership(
  executor: DbExecutor,
  input: {
    tenantId: string;
    userId: string;
    role: WorkspaceRole;
    teamId: string | null;
    status?: MembershipStatus;
    themePreference?: ThemePreference;
  },
): Promise<MembershipRow> {
  const [row] = await executor
    .insert(memberships)
    .values({
      tenantId: input.tenantId,
      userId: input.userId,
      role: input.role,
      teamId: input.teamId,
      status: input.status ?? "ACTIVE",
      themePreference: input.themePreference ?? "system",
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert membership");
  }
  return row;
}

export async function listInvites(
  executor: DbExecutor,
  tenantId: string,
): Promise<WorkspaceInviteRow[]> {
  return executor
    .select()
    .from(workspaceInvites)
    .where(eq(workspaceInvites.tenantId, tenantId))
    .orderBy(desc(workspaceInvites.createdAt), desc(workspaceInvites.id));
}

export async function findInviteById(
  executor: DbExecutor,
  tenantId: string,
  inviteId: string,
): Promise<WorkspaceInviteRow | null> {
  const [row] = await executor
    .select()
    .from(workspaceInvites)
    .where(
      and(
        eq(workspaceInvites.tenantId, tenantId),
        eq(workspaceInvites.id, inviteId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findInviteByTokenHash(
  executor: DbExecutor,
  tokenHash: string,
): Promise<WorkspaceInviteRow | null> {
  const [row] = await executor
    .select()
    .from(workspaceInvites)
    .where(eq(workspaceInvites.tokenHash, tokenHash))
    .limit(1);
  return row ?? null;
}

export async function insertInvite(
  executor: DbExecutor,
  input: {
    tenantId: string;
    emailNormalized: string;
    role: WorkspaceRole;
    teamId: string | null;
    tokenHash: string;
    invitedByUserId: string;
    expiresAt: Date;
  },
): Promise<WorkspaceInviteRow> {
  const [row] = await executor
    .insert(workspaceInvites)
    .values(input)
    .returning();
  if (!row) {
    throw new Error("Failed to insert workspace invite");
  }
  return row;
}

export async function revokeInvite(
  executor: DbExecutor,
  tenantId: string,
  inviteId: string,
  revokedAt: Date,
): Promise<WorkspaceInviteRow | null> {
  const [row] = await executor
    .update(workspaceInvites)
    .set({ revokedAt })
    .where(
      and(
        eq(workspaceInvites.tenantId, tenantId),
        eq(workspaceInvites.id, inviteId),
        isNull(workspaceInvites.acceptedAt),
        isNull(workspaceInvites.revokedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function consumeInviteAtomic(
  executor: DbExecutor,
  tokenHash: string,
  now: Date,
): Promise<WorkspaceInviteRow | null> {
  const [row] = await executor
    .update(workspaceInvites)
    .set({ acceptedAt: now })
    .where(
      and(
        eq(workspaceInvites.tokenHash, tokenHash),
        isNull(workspaceInvites.acceptedAt),
        isNull(workspaceInvites.revokedAt),
        gt(workspaceInvites.expiresAt, now),
      ),
    )
    .returning();
  return row ?? null;
}

export async function findUserByEmail(
  executor: DbExecutor,
  emailNormalized: string,
): Promise<{ id: string; name: string; email: string } | null> {
  const [row] = await executor
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
    })
    .from(user)
    .where(eq(user.email, emailNormalized))
    .limit(1);
  return row ?? null;
}

export async function insertUser(
  executor: DbExecutor,
  input: { id: string; name: string; email: string; emailVerified: boolean },
): Promise<{ id: string; name: string; email: string }> {
  const [row] = await executor
    .insert(user)
    .values({
      id: input.id,
      name: input.name,
      email: input.email,
      emailVerified: input.emailVerified,
    })
    .returning({
      id: user.id,
      name: user.name,
      email: user.email,
    });
  if (!row) {
    throw new Error("Failed to insert user");
  }
  return row;
}

export async function findCredentialAccount(
  executor: DbExecutor,
  userId: string,
): Promise<{ id: string } | null> {
  const [row] = await executor
    .select({ id: account.id })
    .from(account)
    .where(
      and(eq(account.userId, userId), eq(account.providerId, "credential")),
    )
    .limit(1);
  return row ?? null;
}

export async function insertCredentialAccount(
  executor: DbExecutor,
  input: { id: string; userId: string; passwordHash: string },
): Promise<void> {
  await executor.insert(account).values({
    id: input.id,
    accountId: input.userId,
    providerId: "credential",
    userId: input.userId,
    password: input.passwordHash,
  });
}
