import { z } from "zod";
import { getDb, type Database } from "@/db";
import { isUniqueConstraintError, mapDbError } from "@/lib/db-errors";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { buildCursorPage, decodeCursor } from "@/lib/pagination";
import type { DbExecutor } from "@/modules/audit/repository";
import { buildDiffSummary } from "@/modules/audit/redactor";
import {
  recordAuditEvent,
  type RequestAuditMeta,
} from "@/modules/audit/service";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import { canAccessRecord } from "@/modules/auth-rbac/permissions";
import {
  findActiveMemberInTenant,
  findTeamInTenant,
  resolveAllowlistedCfFilters,
} from "@/modules/companies/repository";
import { getActiveDefinitionsForEntity } from "@/modules/custom-fields/service";
import { validateCustomFieldsForWrite } from "@/modules/custom-fields/validator";
import {
  CONTACT_AUDIT_FIELDS,
  toContactDto,
  type ContactDto,
  type ContactPageDto,
  type ContactsSummaryDto,
  type CreateContactInput,
  type ListContactsQuery,
  type UpdateContactInput,
} from "./dto";
import {
  findContactByIdWithRelations,
  findContactRawById,
  findScopedActiveCompanyId,
  getContactsSummaryStats,
  insertContactRow,
  listContactsRows,
  restoreContactRow,
  softDeleteContactRow,
  updateContactRow,
} from "./repository";

const uuidSchema = z.uuid();

function mapContactUniqueError(err: unknown): never {
  if (
    isUniqueConstraintError(
      err,
      /UNIQUE constraint failed:[^\n]*(?:external_(?:source|id)|contacts_tenant_external_uidx)/i,
    )
  ) {
    throw conflict(
      "A contact with this externalSource and externalId already exists in this workspace",
      "CONTACT_EXTERNAL_KEY_EXISTS",
    );
  }
  if (
    isUniqueConstraintError(
      err,
      /UNIQUE constraint failed:[^\n]*(?:contacts\.email|lower\("?email"?\)|contacts_tenant_lower_email_uidx)/i,
    )
  ) {
    throw conflict(
      "A contact with this email already exists in this workspace",
      "CONTACT_EMAIL_EXISTS",
    );
  }
  const mapped = mapDbError(err, {
    unique: "A contact with this unique value already exists",
  });
  if (mapped) {
    throw mapped;
  }
  throw err;
}

async function resolveAssignmentForCreate(
  executor: DbExecutor,
  actor: TenantActor,
  input: { ownerUserId?: string | null; teamId?: string | null },
): Promise<{ ownerUserId: string | null; teamId: string | null }> {
  if (actor.role === "REP") {
    if (input.ownerUserId !== undefined && input.ownerUserId !== actor.userId) {
      throw forbidden(
        "Reps can only assign contacts to themselves",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Reps cannot assign contacts to another team",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    return { ownerUserId: actor.userId, teamId: actor.teamId };
  }

  if (actor.role === "MANAGER") {
    if (!actor.teamId) {
      throw forbidden(
        "Manager must belong to a team to create contacts",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Managers can only assign contacts within their own team",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    let ownerUserId: string | null = input.ownerUserId ?? null;
    if (ownerUserId !== null) {
      const member = await findActiveMemberInTenant(
        executor,
        actor.tenantId,
        ownerUserId,
      );
      if (!member) {
        throw notFound("Owner not found in workspace", "OWNER_NOT_FOUND");
      }
      if (member.teamId !== actor.teamId) {
        throw forbidden(
          "Managers can only assign owners within their own team",
          "ASSIGNMENT_SCOPE_FORBIDDEN",
        );
      }
      ownerUserId = member.userId;
    }
    return { ownerUserId, teamId: actor.teamId };
  }

  // OWNER | ADMIN
  const ownerUserId = input.ownerUserId ?? null;
  if (ownerUserId !== null) {
    const member = await findActiveMemberInTenant(
      executor,
      actor.tenantId,
      ownerUserId,
    );
    if (!member) {
      throw notFound("Owner not found in workspace", "OWNER_NOT_FOUND");
    }
  }
  const teamId = input.teamId ?? null;
  if (teamId !== null) {
    const team = await findTeamInTenant(executor, actor.tenantId, teamId);
    if (!team) {
      throw notFound("Team not found in workspace", "TEAM_NOT_FOUND");
    }
  }
  return { ownerUserId, teamId };
}

async function resolveAssignmentForUpdate(
  executor: DbExecutor,
  actor: TenantActor,
  existing: { ownerUserId: string | null; teamId: string | null },
  input: { ownerUserId?: string | null; teamId?: string | null },
): Promise<{ ownerUserId?: string | null; teamId?: string | null }> {
  const patch: { ownerUserId?: string | null; teamId?: string | null } = {};
  if (input.ownerUserId === undefined && input.teamId === undefined) {
    return patch;
  }

  if (actor.role === "REP") {
    if (
      input.ownerUserId !== undefined &&
      input.ownerUserId !== existing.ownerUserId
    ) {
      throw forbidden(
        "Reps cannot reassign contact ownership",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== existing.teamId) {
      throw forbidden(
        "Reps cannot reassign contact team",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    return patch;
  }

  if (actor.role === "MANAGER") {
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Managers can only assign contacts within their own team",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.ownerUserId !== undefined) {
      if (input.ownerUserId !== null) {
        const member = await findActiveMemberInTenant(
          executor,
          actor.tenantId,
          input.ownerUserId,
        );
        if (!member) {
          throw notFound("Owner not found in workspace", "OWNER_NOT_FOUND");
        }
        if (member.teamId !== actor.teamId) {
          throw forbidden(
            "Managers can only assign owners within their own team",
            "ASSIGNMENT_SCOPE_FORBIDDEN",
          );
        }
      }
      patch.ownerUserId = input.ownerUserId;
    }
    if (input.teamId !== undefined) {
      patch.teamId = input.teamId;
    }
    return patch;
  }

  // OWNER | ADMIN
  if (input.ownerUserId !== undefined) {
    if (input.ownerUserId !== null) {
      const member = await findActiveMemberInTenant(
        executor,
        actor.tenantId,
        input.ownerUserId,
      );
      if (!member) {
        throw notFound("Owner not found in workspace", "OWNER_NOT_FOUND");
      }
    }
    patch.ownerUserId = input.ownerUserId;
  }
  if (input.teamId !== undefined) {
    if (input.teamId !== null) {
      const team = await findTeamInTenant(executor, actor.tenantId, input.teamId);
      if (!team) {
        throw notFound("Team not found in workspace", "TEAM_NOT_FOUND");
      }
    }
    patch.teamId = input.teamId;
  }
  return patch;
}

export async function listContacts(
  actor: TenantActor,
  query: ListContactsQuery,
  db: Database = getDb(),
): Promise<ContactPageDto> {
  if (
    query.includeDeleted &&
    actor.role !== "OWNER" &&
    actor.role !== "ADMIN"
  ) {
    throw forbidden(
      "Only owners and admins can view deleted contacts",
      "INSUFFICIENT_PERMISSION",
    );
  }

  let cursor: { createdAt: Date; id: string } | undefined;
  if (query.cursor) {
    const decoded = decodeCursor(query.cursor);
    if (!uuidSchema.safeParse(decoded.id).success) {
      throw badRequest("Malformed cursor", "INVALID_CURSOR");
    }
    cursor = {
      createdAt: new Date(decoded.createdAt),
      id: decoded.id,
    };
  }

  let cfFilters = undefined;
  if (query.cf && Object.keys(query.cf).length > 0) {
    const activeDefs = await getActiveDefinitionsForEntity(
      db,
      actor.tenantId,
      "contact",
    );
    const resolved = resolveAllowlistedCfFilters(query.cf, activeDefs);
    if (!Array.isArray(resolved)) {
      throw badRequest(resolved.message, "VALIDATION_ERROR", {
        [resolved.errorKey]: [resolved.message],
      });
    }
    cfFilters = resolved;
  }

  const rows = await listContactsRows(db, {
    actor,
    limit: query.limit,
    cursor,
    q: query.q,
    email: query.email,
    companyId: query.companyId,
    lifecycleStatus: query.lifecycleStatus,
    ownerUserId: query.ownerUserId,
    teamId: query.teamId,
    includeDeleted: query.includeDeleted,
    externalSource: query.externalSource,
    cfFilters,
  });

  const page = buildCursorPage(rows, query.limit, (row) => ({
    createdAt: row.createdAt,
    id: row.id,
  }));

  return {
    items: page.items.map(toContactDto),
    nextCursor: page.nextCursor,
  };
}

export async function getContactsSummary(
  actor: TenantActor,
  db: Database = getDb(),
): Promise<ContactsSummaryDto> {
  const stats = await getContactsSummaryStats(db, actor);
  return {
    cards: [
      {
        key: "total",
        label: "Total Contacts",
        value: stats.total,
        unit: "count",
      },
      {
        key: "mql_sql",
        label: "MQL / SQL",
        value: stats.mqlSql,
        unit: "count",
      },
      {
        key: "customers",
        label: "Customers",
        value: stats.customers,
        unit: "count",
      },
      {
        key: "unlinked",
        label: "Unlinked",
        value: stats.unlinked,
        unit: "count",
      },
    ],
  };
}

export async function getContactById(
  actor: TenantActor,
  contactId: string,
  db: Database = getDb(),
): Promise<ContactDto> {
  if (!uuidSchema.safeParse(contactId).success) {
    throw notFound("Contact not found", "CONTACT_NOT_FOUND");
  }
  const row = await findContactByIdWithRelations(db, actor, contactId, {
    includeDeleted: false,
  });
  if (!row) {
    throw notFound("Contact not found", "CONTACT_NOT_FOUND");
  }
  return toContactDto(row);
}

export async function createContact(
  actor: TenantActor,
  input: CreateContactInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<ContactDto> {
  try {
    const createdId = await db.transaction(async (tx) => {
      if (input.companyId) {
        const company = await findScopedActiveCompanyId(
          tx,
          actor,
          input.companyId,
        );
        if (!company) {
          throw notFound("Company not found", "COMPANY_NOT_FOUND");
        }
      }

      const assignment = await resolveAssignmentForCreate(tx, actor, {
        ownerUserId: input.ownerUserId,
        teamId: input.teamId,
      });

      const activeDefs = await getActiveDefinitionsForEntity(
        tx,
        actor.tenantId,
        "contact",
      );
      const customFields = validateCustomFieldsForWrite(
        activeDefs,
        "create",
        input.customFields,
      );

      const row = await insertContactRow(tx, {
        tenantId: actor.tenantId,
        companyId: input.companyId ?? null,
        firstName: input.firstName,
        lastName: input.lastName ?? "",
        email: input.email ?? null,
        phone: input.phone ?? null,
        jobTitle: input.jobTitle ?? null,
        lifecycleStatus: input.lifecycleStatus ?? "lead",
        ownerUserId: assignment.ownerUserId,
        teamId: assignment.teamId,
        customFields,
        externalSource: input.externalSource ?? null,
        externalId: input.externalId ?? null,
        createdByUserId: actor.userId,
      });

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "contact.created",
        entityType: "contact",
        entityId: row.id,
        diffSummary: buildDiffSummary(
          null,
          row as unknown as Record<string, unknown>,
          CONTACT_AUDIT_FIELDS,
        ),
        correlationId,
        meta,
      });

      return row.id;
    });

    const full = await findContactByIdWithRelations(db, actor, createdId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Contact not found", "CONTACT_NOT_FOUND");
    }
    return toContactDto(full);
  } catch (err) {
    mapContactUniqueError(err);
  }
}

export async function updateContact(
  actor: TenantActor,
  contactId: string,
  input: UpdateContactInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<ContactDto> {
  if (!uuidSchema.safeParse(contactId).success) {
    throw notFound("Contact not found", "CONTACT_NOT_FOUND");
  }

  try {
    await db.transaction(async (tx) => {
      const existing = await findContactRawById(tx, actor.tenantId, contactId);
      if (!existing || existing.deletedAt !== null) {
        throw notFound("Contact not found", "CONTACT_NOT_FOUND");
      }
      if (!canAccessRecord(actor, existing)) {
        throw notFound("Contact not found", "CONTACT_NOT_FOUND");
      }

      if (input.companyId !== undefined && input.companyId !== null) {
        const company = await findScopedActiveCompanyId(
          tx,
          actor,
          input.companyId,
        );
        if (!company) {
          throw notFound("Company not found", "COMPANY_NOT_FOUND");
        }
      }

      const assignmentPatch = await resolveAssignmentForUpdate(
        tx,
        actor,
        existing,
        {
          ownerUserId: input.ownerUserId,
          teamId: input.teamId,
        },
      );

      const nextExternalSource =
        input.externalSource !== undefined
          ? input.externalSource
          : existing.externalSource;
      const nextExternalId =
        input.externalId !== undefined ? input.externalId : existing.externalId;
      if ((nextExternalSource === null) !== (nextExternalId === null)) {
        throw badRequest(
          "externalSource and externalId must both be set or both be null",
          "VALIDATION_ERROR",
          {
            [nextExternalSource === null ? "externalSource" : "externalId"]: [
              "Must be paired with its counterpart",
            ],
          },
        );
      }

      const patch: Parameters<typeof updateContactRow>[3] = {
        ...assignmentPatch,
      };
      if (input.companyId !== undefined) patch.companyId = input.companyId;
      if (input.firstName !== undefined) patch.firstName = input.firstName;
      if (input.lastName !== undefined) patch.lastName = input.lastName;
      if (input.email !== undefined) patch.email = input.email;
      if (input.phone !== undefined) patch.phone = input.phone;
      if (input.jobTitle !== undefined) patch.jobTitle = input.jobTitle;
      if (input.lifecycleStatus !== undefined) {
        patch.lifecycleStatus = input.lifecycleStatus;
      }
      if (input.externalSource !== undefined) {
        patch.externalSource = input.externalSource;
      }
      if (input.externalId !== undefined) patch.externalId = input.externalId;

      if (input.customFields !== undefined) {
        const activeDefs = await getActiveDefinitionsForEntity(
          tx,
          actor.tenantId,
          "contact",
        );
        patch.customFields = validateCustomFieldsForWrite(
          activeDefs,
          "update",
          input.customFields,
          existing.customFields,
        );
      }

      const row = await updateContactRow(tx, actor.tenantId, contactId, patch);
      if (!row) {
        throw notFound("Contact not found", "CONTACT_NOT_FOUND");
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "contact.updated",
        entityType: "contact",
        entityId: row.id,
        diffSummary: buildDiffSummary(
          existing as unknown as Record<string, unknown>,
          row as unknown as Record<string, unknown>,
          CONTACT_AUDIT_FIELDS,
        ),
        correlationId,
        meta,
      });
    });

    const full = await findContactByIdWithRelations(db, actor, contactId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Contact not found", "CONTACT_NOT_FOUND");
    }
    return toContactDto(full);
  } catch (err) {
    mapContactUniqueError(err);
  }
}

export async function deleteContact(
  actor: TenantActor,
  contactId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<{ id: string; deletedAt: string }> {
  if (!uuidSchema.safeParse(contactId).success) {
    throw notFound("Contact not found", "CONTACT_NOT_FOUND");
  }

  return db.transaction(async (tx) => {
    const existing = await findContactRawById(tx, actor.tenantId, contactId);
    if (!existing || existing.deletedAt !== null) {
      throw notFound("Contact not found", "CONTACT_NOT_FOUND");
    }
    if (!canAccessRecord(actor, existing)) {
      throw notFound("Contact not found", "CONTACT_NOT_FOUND");
    }

    const row = await softDeleteContactRow(
      tx,
      actor.tenantId,
      contactId,
      actor.userId,
    );
    if (!row || !row.deletedAt) {
      throw notFound("Contact not found", "CONTACT_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "contact.deleted",
      entityType: "contact",
      entityId: row.id,
      diffSummary: {
        firstName: row.firstName,
        lastName: row.lastName,
        deletedAt: row.deletedAt.toISOString(),
      },
      correlationId,
      meta,
    });

    return {
      id: row.id,
      deletedAt: row.deletedAt.toISOString(),
    };
  });
}

export async function restoreContact(
  actor: TenantActor,
  contactId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<ContactDto> {
  if (actor.role !== "OWNER" && actor.role !== "ADMIN") {
    throw forbidden(
      "Only owners and admins can restore contacts",
      "INSUFFICIENT_PERMISSION",
    );
  }
  if (!uuidSchema.safeParse(contactId).success) {
    throw notFound("Contact not found", "CONTACT_NOT_FOUND");
  }

  try {
    await db.transaction(async (tx) => {
      const existing = await findContactRawById(tx, actor.tenantId, contactId);
      if (!existing || existing.deletedAt === null) {
        throw notFound("Deleted contact not found", "CONTACT_NOT_FOUND");
      }

      const row = await restoreContactRow(tx, actor.tenantId, contactId);
      if (!row) {
        throw notFound("Deleted contact not found", "CONTACT_NOT_FOUND");
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "contact.restored",
        entityType: "contact",
        entityId: row.id,
        diffSummary: {
          firstName: row.firstName,
          lastName: row.lastName,
          restored: true,
        },
        correlationId,
        meta,
      });
    });

    const full = await findContactByIdWithRelations(db, actor, contactId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Contact not found", "CONTACT_NOT_FOUND");
    }
    return toContactDto(full);
  } catch (err) {
    mapContactUniqueError(err);
  }
}
