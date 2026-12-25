import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { getDb, type Database } from "@/db";
import type { TeamRow, WorkspaceInviteRow } from "@/db/schema";
import { generateOpaqueToken, sha256Hex } from "@/lib/crypto";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { buildDiffSummary } from "@/modules/audit/redactor";
import {
  recordAuditEvent,
  type RequestAuditMeta,
} from "@/modules/audit/service";
import {
  requireCanManageRole,
  type SessionContext,
  type TenantActor,
} from "@/modules/auth-rbac/guards";
import { canReadTeam } from "@/modules/auth-rbac/permissions";
import type {
  AcceptInviteInput,
  AcceptInviteResultDto,
  CreateInviteInput,
  CreateInviteResultDto,
  CreateTeamInput,
  InviteDto,
  MemberDto,
  SwitchWorkspaceResultDto,
  TeamDto,
  UpdateMemberInput,
  UpdatePreferencesInput,
  UpdatePreferencesResultDto,
  UpdateTeamInput,
  UpdateWorkspaceSettingsInput,
  WorkspaceSummaryDto,
} from "./dto";
import {
  clearTeamFromInvites,
  clearTeamFromMemberships,
  consumeInviteAtomic,
  countActiveMembersInTeam,
  deleteMembership,
  deleteTeam,
  findInviteById,
  findMembershipByIdForUpdate,
  findMembershipByUser,
  findMemberWithDetailsById,
  findTeamById,
  findTenantById,
  findUserByEmail,
  findUserWorkspace,
  insertCredentialAccount,
  insertInvite,
  insertMembership,
  insertTeam,
  insertUser,
  listInvites,
  listMembers,
  listTeamsWithCounts,
  listUserWorkspaces,
  lockAndCountActiveOwners,
  revokeInvite,
  updateMembership,
  updateMembershipTheme,
  updateSessionActiveTenant,
  updateTeam,
  updateTenantSettings,
  type MemberWithDetailsRow,
  type WorkspaceSummaryRow,
} from "./repository";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const uuidSchema = z.uuid();

function isUniqueConstraintError(err: unknown): boolean {
  const candidates: unknown[] = [err];
  if (err && typeof err === "object" && "cause" in err && err.cause) {
    candidates.push(err.cause);
  }
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") {
      continue;
    }
    const record = candidate as {
      code?: unknown;
      errcode?: unknown;
      message?: unknown;
    };
    if (
      record.code === "SQLITE_CONSTRAINT_UNIQUE" ||
      record.code === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
      record.code === "23505"
    ) {
      return true;
    }
    if (record.errcode === 2067 || record.errcode === 1555) {
      return true;
    }
    if (
      typeof record.message === "string" &&
      /UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(
        record.message,
      )
    ) {
      return true;
    }
  }
  return false;
}

function assertUuidOrNotFound(value: string, message: string, code: string): void {
  if (!uuidSchema.safeParse(value).success) {
    throw notFound(message, code);
  }
}

function toWorkspaceSummaryDto(row: WorkspaceSummaryRow): WorkspaceSummaryDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    role: row.role,
    teamId: row.teamId,
    defaultCurrency: row.defaultCurrency.trim(),
    repCsvExportEnabled: row.repCsvExportEnabled,
    themePreference: row.themePreference,
  };
}

function toTeamDto(row: TeamRow, memberCount: number): TeamDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    memberCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toMemberDto(row: MemberWithDetailsRow): MemberDto {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    email: row.email,
    role: row.role,
    teamId: row.teamId,
    teamName: row.teamName ?? null,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

function toInviteDto(row: WorkspaceInviteRow): InviteDto {
  return {
    id: row.id,
    email: row.emailNormalized,
    role: row.role,
    teamId: row.teamId,
    expiresAt: row.expiresAt.toISOString(),
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listWorkspacesForUser(
  userId: string,
  db: Database = getDb(),
): Promise<WorkspaceSummaryDto[]> {
  const rows = await listUserWorkspaces(db, userId);
  return rows.map(toWorkspaceSummaryDto);
}

export async function switchWorkspace(
  session: SessionContext,
  targetTenantId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<SwitchWorkspaceResultDto> {
  assertUuidOrNotFound(targetTenantId, "Workspace not found", "WORKSPACE_NOT_FOUND");

  return db.transaction(async (tx) => {
    const workspace = await findUserWorkspace(tx, session.userId, targetTenantId);
    if (!workspace) {
      throw notFound("Workspace not found", "WORKSPACE_NOT_FOUND");
    }

    const updated = await updateSessionActiveTenant(
      tx,
      session.sessionId,
      session.userId,
      targetTenantId,
    );
    if (!updated) {
      throw notFound("Session not found", "SESSION_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: targetTenantId,
      actorUserId: session.userId,
      actorRole: workspace.role,
      actorTeamId: workspace.teamId,
      action: "workspace.switched",
      entityType: "session",
      entityId: session.sessionId,
      diffSummary: {
        previousTenantId: session.activeTenantId,
        activeTenantId: targetTenantId,
      },
      correlationId,
      meta,
    });

    return {
      activeTenantId: targetTenantId,
      workspace: toWorkspaceSummaryDto(workspace),
    };
  });
}

export async function getWorkspaceSettings(
  actor: TenantActor,
  db: Database = getDb(),
): Promise<WorkspaceSummaryDto> {
  const workspace = await findUserWorkspace(db, actor.userId, actor.tenantId);
  if (!workspace) {
    throw notFound("Workspace not found", "WORKSPACE_NOT_FOUND");
  }
  return toWorkspaceSummaryDto(workspace);
}

export async function updateWorkspaceSettings(
  actor: TenantActor,
  input: UpdateWorkspaceSettingsInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<WorkspaceSummaryDto> {
  return db.transaction(async (tx) => {
    const before = await findTenantById(tx, actor.tenantId);
    if (!before) {
      throw notFound("Workspace not found", "WORKSPACE_NOT_FOUND");
    }

    const patch: {
      name?: string;
      defaultCurrency?: string;
      repCsvExportEnabled?: boolean;
    } = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.defaultCurrency !== undefined) {
      patch.defaultCurrency = input.defaultCurrency;
    }
    if (input.repCsvExportEnabled !== undefined) {
      patch.repCsvExportEnabled = input.repCsvExportEnabled;
    }

    const after = await updateTenantSettings(tx, actor.tenantId, patch);
    if (!after) {
      throw notFound("Workspace not found", "WORKSPACE_NOT_FOUND");
    }

    const diffSummary = buildDiffSummary(
      {
        name: before.name,
        defaultCurrency: before.defaultCurrency.trim(),
        repCsvExportEnabled: before.repCsvExportEnabled,
      },
      {
        name: after.name,
        defaultCurrency: after.defaultCurrency.trim(),
        repCsvExportEnabled: after.repCsvExportEnabled,
      },
      ["name", "defaultCurrency", "repCsvExportEnabled"],
    );

    if (Object.keys(diffSummary).length > 0) {
      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "tenant.updated",
        entityType: "tenant",
        entityId: actor.tenantId,
        diffSummary,
        correlationId,
        meta,
      });
    }

    const summary = await findUserWorkspace(tx, actor.userId, actor.tenantId);
    if (!summary) {
      throw notFound("Workspace not found", "WORKSPACE_NOT_FOUND");
    }
    return toWorkspaceSummaryDto(summary);
  });
}

export async function updateUserPreferences(
  actor: TenantActor,
  input: UpdatePreferencesInput,
  db: Database = getDb(),
): Promise<UpdatePreferencesResultDto> {
  const updated = await updateMembershipTheme(
    db,
    actor.tenantId,
    actor.membershipId,
    input.themePreference,
  );
  if (!updated) {
    throw notFound("Workspace membership not found", "MEMBERSHIP_NOT_FOUND");
  }
  return {
    tenantId: updated.tenantId,
    themePreference: updated.themePreference,
  };
}

export async function listWorkspaceTeams(
  actor: TenantActor,
  db: Database = getDb(),
): Promise<TeamDto[]> {
  const rows = await listTeamsWithCounts(db, actor.tenantId);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    memberCount: canReadTeam(actor.role, actor.teamId, row.id)
      ? row.memberCount
      : 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function createTeam(
  actor: TenantActor,
  input: CreateTeamInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<TeamDto> {
  try {
    return await db.transaction(async (tx) => {
      const created = await insertTeam(tx, {
        tenantId: actor.tenantId,
        name: input.name,
        description: input.description ?? "",
      });

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "team.created",
        entityType: "team",
        entityId: created.id,
        diffSummary: {
          name: created.name,
          description: created.description,
        },
        correlationId,
        meta,
      });

      return toTeamDto(created, 0);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw conflict("A team with this name already exists", "TEAM_NAME_TAKEN");
    }
    throw err;
  }
}

export async function updateWorkspaceTeam(
  actor: TenantActor,
  teamId: string,
  input: UpdateTeamInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<TeamDto> {
  assertUuidOrNotFound(teamId, "Team not found", "TEAM_NOT_FOUND");

  try {
    return await db.transaction(async (tx) => {
      const before = await findTeamById(tx, actor.tenantId, teamId);
      if (!before) {
        throw notFound("Team not found", "TEAM_NOT_FOUND");
      }

      const patch: { name?: string; description?: string } = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.description !== undefined) patch.description = input.description;

      const after = await updateTeam(tx, actor.tenantId, teamId, patch);
      if (!after) {
        throw notFound("Team not found", "TEAM_NOT_FOUND");
      }

      const diffSummary = buildDiffSummary(
        { name: before.name, description: before.description },
        { name: after.name, description: after.description },
        ["name", "description"],
      );

      if (Object.keys(diffSummary).length > 0) {
        await recordAuditEvent(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorTeamId: actor.teamId,
          action: "team.updated",
          entityType: "team",
          entityId: teamId,
          diffSummary,
          correlationId,
          meta,
        });
      }

      const memberCount = await countActiveMembersInTeam(
        tx,
        actor.tenantId,
        teamId,
      );
      return toTeamDto(after, memberCount);
    });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw conflict("A team with this name already exists", "TEAM_NAME_TAKEN");
    }
    throw err;
  }
}

export async function deleteWorkspaceTeam(
  actor: TenantActor,
  teamId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<{ id: string; deleted: true }> {
  assertUuidOrNotFound(teamId, "Team not found", "TEAM_NOT_FOUND");

  return db.transaction(async (tx) => {
    const existing = await findTeamById(tx, actor.tenantId, teamId);
    if (!existing) {
      throw notFound("Team not found", "TEAM_NOT_FOUND");
    }

    const unassignedMembers = await clearTeamFromMemberships(
      tx,
      actor.tenantId,
      teamId,
    );
    const unassignedInvites = await clearTeamFromInvites(
      tx,
      actor.tenantId,
      teamId,
    );
    await deleteTeam(tx, actor.tenantId, teamId);

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "team.deleted",
      entityType: "team",
      entityId: teamId,
      diffSummary: {
        name: existing.name,
        unassignedMembers,
        unassignedInvites,
      },
      correlationId,
      meta,
    });

    return { id: teamId, deleted: true };
  });
}

export async function listWorkspaceMembers(
  actor: TenantActor,
  db: Database = getDb(),
): Promise<MemberDto[]> {
  const rows = await listMembers(db, actor.tenantId);
  return rows.map(toMemberDto);
}

export async function updateWorkspaceMember(
  actor: TenantActor,
  membershipId: string,
  input: UpdateMemberInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<MemberDto> {
  assertUuidOrNotFound(membershipId, "Member not found", "MEMBER_NOT_FOUND");

  return db.transaction(async (tx) => {
    const existing = await findMembershipByIdForUpdate(
      tx,
      actor.tenantId,
      membershipId,
    );
    if (!existing) {
      throw notFound("Member not found", "MEMBER_NOT_FOUND");
    }

    // ADMIN cannot modify or suspend an OWNER, nor promote anyone to OWNER.
    requireCanManageRole(actor, existing.role);
    if (input.role !== undefined) {
      requireCanManageRole(actor, input.role);
    }

    if (input.teamId !== undefined && input.teamId !== null) {
      const team = await findTeamById(tx, actor.tenantId, input.teamId);
      if (!team) {
        throw notFound("Team not found", "TEAM_NOT_FOUND");
      }
    }

    const nextRole = input.role ?? existing.role;
    const nextStatus = input.status ?? existing.status;

    const losesActiveOwner =
      existing.role === "OWNER" &&
      existing.status === "ACTIVE" &&
      (nextRole !== "OWNER" || nextStatus !== "ACTIVE");

    if (losesActiveOwner) {
      const activeOwnerCount = await lockAndCountActiveOwners(
        tx,
        actor.tenantId,
      );
      if (activeOwnerCount <= 1) {
        throw conflict(
          "Cannot demote or suspend the last active workspace owner",
          "LAST_OWNER_REQUIRED",
        );
      }
    }

    const patch: {
      role?: typeof nextRole;
      teamId?: string | null;
      status?: typeof nextStatus;
    } = {};
    if (input.role !== undefined) patch.role = input.role;
    if (input.teamId !== undefined) patch.teamId = input.teamId;
    if (input.status !== undefined) patch.status = input.status;

    const updated = await updateMembership(
      tx,
      actor.tenantId,
      membershipId,
      patch,
    );
    if (!updated) {
      throw notFound("Member not found", "MEMBER_NOT_FOUND");
    }

    const roleChanged = existing.role !== updated.role;
    const teamChanged = existing.teamId !== updated.teamId;
    const statusChanged = existing.status !== updated.status;

    if (roleChanged || (statusChanged && updated.status === "ACTIVE")) {
      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "member.role_updated",
        entityType: "membership",
        entityId: membershipId,
        diffSummary: buildDiffSummary(
          { role: existing.role, status: existing.status },
          { role: updated.role, status: updated.status },
          ["role", "status"],
        ),
        correlationId,
        meta,
      });
    }

    if (teamChanged) {
      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "member.team_updated",
        entityType: "membership",
        entityId: membershipId,
        diffSummary: buildDiffSummary(
          { teamId: existing.teamId },
          { teamId: updated.teamId },
          ["teamId"],
        ),
        correlationId,
        meta,
      });
    }

    if (statusChanged && updated.status === "SUSPENDED") {
      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "member.suspended",
        entityType: "membership",
        entityId: membershipId,
        diffSummary: buildDiffSummary(
          { status: existing.status },
          { status: updated.status },
          ["status"],
        ),
        correlationId,
        meta,
      });
    }

    const detailed = await findMemberWithDetailsById(
      tx,
      actor.tenantId,
      membershipId,
    );
    if (!detailed) {
      throw notFound("Member not found", "MEMBER_NOT_FOUND");
    }
    return toMemberDto(detailed);
  });
}

export async function removeWorkspaceMember(
  actor: TenantActor,
  membershipId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<{ id: string; removed: true }> {
  assertUuidOrNotFound(membershipId, "Member not found", "MEMBER_NOT_FOUND");

  return db.transaction(async (tx) => {
    const existing = await findMembershipByIdForUpdate(
      tx,
      actor.tenantId,
      membershipId,
    );
    if (!existing) {
      throw notFound("Member not found", "MEMBER_NOT_FOUND");
    }

    requireCanManageRole(actor, existing.role);

    if (existing.role === "OWNER" && existing.status === "ACTIVE") {
      const activeOwnerCount = await lockAndCountActiveOwners(
        tx,
        actor.tenantId,
      );
      if (activeOwnerCount <= 1) {
        throw conflict(
          "Cannot remove the last active workspace owner",
          "LAST_OWNER_REQUIRED",
        );
      }
    }

    await deleteMembership(tx, actor.tenantId, membershipId);

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "member.removed",
      entityType: "membership",
      entityId: membershipId,
      diffSummary: {
        targetUserId: existing.userId,
        role: existing.role,
        teamId: existing.teamId,
      },
      correlationId,
      meta,
    });

    return { id: membershipId, removed: true };
  });
}

export async function listWorkspaceInvites(
  actor: TenantActor,
  db: Database = getDb(),
): Promise<InviteDto[]> {
  const rows = await listInvites(db, actor.tenantId);
  return rows.map(toInviteDto);
}

export async function createWorkspaceInvite(
  actor: TenantActor,
  input: CreateInviteInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<CreateInviteResultDto> {
  requireCanManageRole(actor, input.role);

  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  const teamId = input.teamId ?? null;

  try {
    const invite = await db.transaction(async (tx) => {
      if (teamId !== null) {
        const team = await findTeamById(tx, actor.tenantId, teamId);
        if (!team) {
          throw notFound("Team not found", "TEAM_NOT_FOUND");
        }
      }

      const existingUser = await findUserByEmail(tx, input.email);
      if (existingUser) {
        const existingMembership = await findMembershipByUser(
          tx,
          actor.tenantId,
          existingUser.id,
        );
        if (existingMembership) {
          throw conflict(
            "User is already a member of this workspace",
            "ALREADY_MEMBER",
          );
        }
      }

      const created = await insertInvite(tx, {
        tenantId: actor.tenantId,
        emailNormalized: input.email,
        role: input.role,
        teamId,
        tokenHash,
        invitedByUserId: actor.userId,
        expiresAt,
      });

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "invite.created",
        entityType: "invite",
        entityId: created.id,
        diffSummary: {
          role: created.role,
          teamId: created.teamId,
          expiresAt: created.expiresAt.toISOString(),
        },
        correlationId,
        meta,
      });

      return toInviteDto(created);
    });

    return {
      invite,
      invitePath: `/accept-invite?token=${encodeURIComponent(rawToken)}`,
    };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw conflict(
        "A pending invite already exists for this email",
        "INVITE_ALREADY_PENDING",
      );
    }
    throw err;
  }
}

export async function revokeWorkspaceInvite(
  actor: TenantActor,
  inviteId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<InviteDto> {
  assertUuidOrNotFound(inviteId, "Invite not found", "INVITE_NOT_FOUND");

  return db.transaction(async (tx) => {
    const existing = await findInviteById(tx, actor.tenantId, inviteId);
    if (!existing) {
      throw notFound("Invite not found", "INVITE_NOT_FOUND");
    }
    requireCanManageRole(actor, existing.role);
    if (existing.acceptedAt || existing.revokedAt) {
      throw conflict("Invite can no longer be revoked", "INVITE_NOT_PENDING");
    }

    const revoked = await revokeInvite(tx, actor.tenantId, inviteId, new Date());
    if (!revoked) {
      throw conflict("Invite can no longer be revoked", "INVITE_NOT_PENDING");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "invite.revoked",
      entityType: "invite",
      entityId: inviteId,
      diffSummary: {
        role: revoked.role,
        teamId: revoked.teamId,
      },
      correlationId,
      meta,
    });

    return toInviteDto(revoked);
  });
}

export interface AuthenticatedInviteUser {
  id: string;
  email: string;
}

export async function acceptWorkspaceInvite(
  input: AcceptInviteInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
  authenticatedUser?: AuthenticatedInviteUser | null,
): Promise<AcceptInviteResultDto> {
  const tokenHash = sha256Hex(input.token);
  const now = new Date();

  return db.transaction(async (tx) => {
    // Atomic single-use check: unknown, expired, revoked, and replayed tokens
    // all fail with the same generic 400 error.
    const invite = await consumeInviteAtomic(tx, tokenHash, now);
    if (!invite) {
      throw badRequest("Invalid or expired invitation", "INVALID_INVITE");
    }

    const tenant = await findTenantById(tx, invite.tenantId);
    if (!tenant) {
      throw badRequest("Invalid or expired invitation", "INVALID_INVITE");
    }

    let userRecord = await findUserByEmail(tx, invite.emailNormalized);
    let isNewUser = false;

    if (!userRecord) {
      if (!input.name || !input.password) {
        // Return neutral INVALID_INVITE to avoid exposing whether the email
        // already belongs to an existing account before authentication.
        throw badRequest("Invalid or expired invitation", "INVALID_INVITE");
      }
      isNewUser = true;
      userRecord = await insertUser(tx, {
        id: randomUUID(),
        name: input.name,
        email: invite.emailNormalized,
        emailVerified: true,
      });

      const passwordHash = await hashPassword(input.password);
      await insertCredentialAccount(tx, {
        id: randomUUID(),
        userId: userRecord.id,
        passwordHash,
      });
    } else {
      // Never attach credentials or auto-enroll an existing user without an
      // active session matching the invited email. Return a neutral 400 so
      // account existence is not leaked pre-auth and rollback preserves the token.
      const sessionEmail = authenticatedUser?.email.trim().toLowerCase();
      if (
        !authenticatedUser ||
        authenticatedUser.id !== userRecord.id ||
        sessionEmail !== invite.emailNormalized
      ) {
        throw badRequest("Invalid or expired invitation", "INVALID_INVITE");
      }
    }

    const existingMembership = await findMembershipByUser(
      tx,
      invite.tenantId,
      userRecord.id,
    );
    if (existingMembership) {
      throw conflict(
        "User is already a member of this workspace",
        "ALREADY_MEMBER",
      );
    }

    await insertMembership(tx, {
      tenantId: invite.tenantId,
      userId: userRecord.id,
      role: invite.role,
      teamId: invite.teamId,
      status: "ACTIVE",
      themePreference: "system",
    });

    await recordAuditEvent(tx, {
      tenantId: invite.tenantId,
      actorUserId: userRecord.id,
      actorRole: invite.role,
      actorTeamId: invite.teamId,
      action: "invite.accepted",
      entityType: "invite",
      entityId: invite.id,
      diffSummary: {
        role: invite.role,
        teamId: invite.teamId,
        newUser: isNewUser,
      },
      correlationId,
      meta,
    });

    return {
      tenantId: tenant.id,
      tenantName: tenant.name,
      role: invite.role,
      teamId: invite.teamId,
      requiresSignIn: isNewUser,
    };
  });
}
