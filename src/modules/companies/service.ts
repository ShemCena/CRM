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
import { getActiveDefinitionsForEntity } from "@/modules/custom-fields/service";
import { validateCustomFieldsForWrite } from "@/modules/custom-fields/validator";
import {
  COMPANY_AUDIT_FIELDS,
  toCompanyDto,
  type CompaniesSummaryDto,
  type CompanyDto,
  type CompanyPageDto,
  type CreateCompanyInput,
  type ListCompaniesQuery,
  type UpdateCompanyInput,
} from "./dto";
import {
  findActiveMemberInTenant,
  findCompanyByIdWithRelations,
  findCompanyRawById,
  findTeamInTenant,
  getCompaniesSummaryStats,
  getTenantDefaultCurrency,
  insertCompanyRow,
  listCompaniesRows,
  resolveAllowlistedCfFilters,
  restoreCompanyRow,
  softDeleteCompanyRow,
  updateCompanyRow,
} from "./repository";

const uuidSchema = z.uuid();

function mapCompanyUniqueError(err: unknown): never {
  if (
    isUniqueConstraintError(
      err,
      /UNIQUE constraint failed:[^\n]*(?:external_(?:source|id)|companies_tenant_external_uidx)/i,
    )
  ) {
    throw conflict(
      "A company with this externalSource and externalId already exists in this workspace",
      "COMPANY_EXTERNAL_KEY_EXISTS",
    );
  }
  if (
    isUniqueConstraintError(
      err,
      /UNIQUE constraint failed:[^\n]*(?:companies\.domain|lower\("?domain"?\)|companies_tenant_lower_domain_uidx)/i,
    )
  ) {
    throw conflict(
      "A company with this domain already exists in this workspace",
      "COMPANY_DOMAIN_EXISTS",
    );
  }
  const mapped = mapDbError(err, {
    unique: "A company with this unique value already exists",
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
        "Reps can only assign companies to themselves",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Reps cannot assign companies to another team",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    return {
      ownerUserId: actor.userId,
      teamId: actor.teamId,
    };
  }

  if (actor.role === "MANAGER") {
    if (!actor.teamId) {
      throw forbidden(
        "Manager must belong to a team to create companies",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Managers can only assign companies within their own team",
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
    return {
      ownerUserId,
      teamId: actor.teamId,
    };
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
        "Reps cannot reassign company ownership",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== existing.teamId) {
      throw forbidden(
        "Reps cannot reassign company team",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    return patch;
  }

  if (actor.role === "MANAGER") {
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Managers can only assign companies within their own team",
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

export async function listCompanies(
  actor: TenantActor,
  query: ListCompaniesQuery,
  db: Database = getDb(),
): Promise<CompanyPageDto> {
  if (
    query.includeDeleted &&
    actor.role !== "OWNER" &&
    actor.role !== "ADMIN"
  ) {
    throw forbidden(
      "Only owners and admins can view deleted companies",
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
      "company",
    );
    const resolved = resolveAllowlistedCfFilters(query.cf, activeDefs);
    if (!Array.isArray(resolved)) {
      throw badRequest(resolved.message, "VALIDATION_ERROR", {
        [resolved.errorKey]: [resolved.message],
      });
    }
    cfFilters = resolved;
  }

  const rows = await listCompaniesRows(db, {
    actor,
    limit: query.limit,
    cursor,
    q: query.q,
    domain: query.domain,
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
    items: page.items.map(toCompanyDto),
    nextCursor: page.nextCursor,
  };
}

export async function getCompaniesSummary(
  actor: TenantActor,
  db: Database = getDb(),
): Promise<CompaniesSummaryDto> {
  const defaultCurrency = await getTenantDefaultCurrency(db, actor.tenantId);
  const stats = await getCompaniesSummaryStats(db, actor);

  const primaryRevenue =
    stats.revenueByCurrency.find((entry) => entry.currency === defaultCurrency) ??
    stats.revenueByCurrency[0];

  const multiCurrencyCount = stats.revenueByCurrency.length;
  const revenueDeltaLabel =
    multiCurrencyCount > 1
      ? `${defaultCurrency} only · ${multiCurrencyCount} currencies`
      : primaryRevenue
        ? `${primaryRevenue.companyCount} reporting`
        : "No revenue reported";

  return {
    cards: [
      {
        key: "total",
        label: "Total Companies",
        value: stats.total,
        unit: "count",
      },
      {
        key: "with_domain",
        label: "With Domain",
        value: stats.withDomain,
        unit: "count",
      },
      {
        key: "annual_revenue",
        label: "Annual Revenue",
        value: primaryRevenue?.totalCents ?? 0,
        unit: "currency",
        currency: primaryRevenue?.currency ?? defaultCurrency,
        deltaLabel: revenueDeltaLabel,
      },
      {
        key: "unassigned",
        label: "Unassigned",
        value: stats.unassigned,
        unit: "count",
      },
    ],
    revenueByCurrency: stats.revenueByCurrency,
  };
}

export async function getCompanyById(
  actor: TenantActor,
  companyId: string,
  db: Database = getDb(),
): Promise<CompanyDto> {
  if (!uuidSchema.safeParse(companyId).success) {
    throw notFound("Company not found", "COMPANY_NOT_FOUND");
  }
  const row = await findCompanyByIdWithRelations(db, actor, companyId, {
    includeDeleted: false,
  });
  if (!row) {
    throw notFound("Company not found", "COMPANY_NOT_FOUND");
  }
  return toCompanyDto(row);
}

export async function createCompany(
  actor: TenantActor,
  input: CreateCompanyInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<CompanyDto> {
  try {
    const createdId = await db.transaction(async (tx) => {
      const assignment = await resolveAssignmentForCreate(tx, actor, {
        ownerUserId: input.ownerUserId,
        teamId: input.teamId,
      });

      const activeDefs = await getActiveDefinitionsForEntity(
        tx,
        actor.tenantId,
        "company",
      );
      const customFields = validateCustomFieldsForWrite(
        activeDefs,
        "create",
        input.customFields,
      );

      const currency =
        input.currency ?? (await getTenantDefaultCurrency(tx, actor.tenantId));

      const row = await insertCompanyRow(tx, {
        tenantId: actor.tenantId,
        name: input.name,
        domain: input.domain ?? null,
        industry: input.industry ?? null,
        employeeCount: input.employeeCount ?? null,
        annualRevenueCents: input.annualRevenueCents ?? null,
        currency,
        websiteUrl: input.websiteUrl ?? null,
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
        action: "company.created",
        entityType: "company",
        entityId: row.id,
        diffSummary: buildDiffSummary(
          null,
          row as unknown as Record<string, unknown>,
          COMPANY_AUDIT_FIELDS,
        ),
        correlationId,
        meta,
      });

      return row.id;
    });

    const full = await findCompanyByIdWithRelations(db, actor, createdId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Company not found", "COMPANY_NOT_FOUND");
    }
    return toCompanyDto(full);
  } catch (err) {
    mapCompanyUniqueError(err);
  }
}

export async function updateCompany(
  actor: TenantActor,
  companyId: string,
  input: UpdateCompanyInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<CompanyDto> {
  if (!uuidSchema.safeParse(companyId).success) {
    throw notFound("Company not found", "COMPANY_NOT_FOUND");
  }

  try {
    await db.transaction(async (tx) => {
      const existing = await findCompanyRawById(tx, actor.tenantId, companyId);
      if (!existing || existing.deletedAt !== null) {
        throw notFound("Company not found", "COMPANY_NOT_FOUND");
      }
      if (!canAccessRecord(actor, existing)) {
        throw notFound("Company not found", "COMPANY_NOT_FOUND");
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

      const patch: Parameters<typeof updateCompanyRow>[3] = {
        ...assignmentPatch,
      };
      if (input.name !== undefined) patch.name = input.name;
      if (input.domain !== undefined) patch.domain = input.domain;
      if (input.industry !== undefined) patch.industry = input.industry;
      if (input.employeeCount !== undefined) {
        patch.employeeCount = input.employeeCount;
      }
      if (input.annualRevenueCents !== undefined) {
        patch.annualRevenueCents = input.annualRevenueCents;
      }
      if (input.currency !== undefined) patch.currency = input.currency;
      if (input.websiteUrl !== undefined) patch.websiteUrl = input.websiteUrl;
      if (input.externalSource !== undefined) {
        patch.externalSource = input.externalSource;
      }
      if (input.externalId !== undefined) patch.externalId = input.externalId;

      if (input.customFields !== undefined) {
        const activeDefs = await getActiveDefinitionsForEntity(
          tx,
          actor.tenantId,
          "company",
        );
        patch.customFields = validateCustomFieldsForWrite(
          activeDefs,
          "update",
          input.customFields,
          existing.customFields,
        );
      }

      const row = await updateCompanyRow(tx, actor.tenantId, companyId, patch);
      if (!row) {
        throw notFound("Company not found", "COMPANY_NOT_FOUND");
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "company.updated",
        entityType: "company",
        entityId: row.id,
        diffSummary: buildDiffSummary(
          existing as unknown as Record<string, unknown>,
          row as unknown as Record<string, unknown>,
          COMPANY_AUDIT_FIELDS,
        ),
        correlationId,
        meta,
      });
    });

    const full = await findCompanyByIdWithRelations(db, actor, companyId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Company not found", "COMPANY_NOT_FOUND");
    }
    return toCompanyDto(full);
  } catch (err) {
    mapCompanyUniqueError(err);
  }
}

export async function deleteCompany(
  actor: TenantActor,
  companyId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<{ id: string; deletedAt: string }> {
  if (!uuidSchema.safeParse(companyId).success) {
    throw notFound("Company not found", "COMPANY_NOT_FOUND");
  }

  return db.transaction(async (tx) => {
    const existing = await findCompanyRawById(tx, actor.tenantId, companyId);
    if (!existing || existing.deletedAt !== null) {
      throw notFound("Company not found", "COMPANY_NOT_FOUND");
    }
    if (!canAccessRecord(actor, existing)) {
      throw notFound("Company not found", "COMPANY_NOT_FOUND");
    }

    const row = await softDeleteCompanyRow(
      tx,
      actor.tenantId,
      companyId,
      actor.userId,
    );
    if (!row || !row.deletedAt) {
      throw notFound("Company not found", "COMPANY_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "company.deleted",
      entityType: "company",
      entityId: row.id,
      diffSummary: {
        name: row.name,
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

export async function restoreCompany(
  actor: TenantActor,
  companyId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<CompanyDto> {
  if (actor.role !== "OWNER" && actor.role !== "ADMIN") {
    throw forbidden(
      "Only owners and admins can restore companies",
      "INSUFFICIENT_PERMISSION",
    );
  }
  if (!uuidSchema.safeParse(companyId).success) {
    throw notFound("Company not found", "COMPANY_NOT_FOUND");
  }

  try {
    await db.transaction(async (tx) => {
      const existing = await findCompanyRawById(tx, actor.tenantId, companyId);
      if (!existing || existing.deletedAt === null) {
        throw notFound("Deleted company not found", "COMPANY_NOT_FOUND");
      }

      const row = await restoreCompanyRow(tx, actor.tenantId, companyId);
      if (!row) {
        throw notFound("Deleted company not found", "COMPANY_NOT_FOUND");
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "company.restored",
        entityType: "company",
        entityId: row.id,
        diffSummary: {
          name: row.name,
          domain: row.domain,
          restored: true,
        },
        correlationId,
        meta,
      });
    });

    const full = await findCompanyByIdWithRelations(db, actor, companyId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Company not found", "COMPANY_NOT_FOUND");
    }
    return toCompanyDto(full);
  } catch (err) {
    mapCompanyUniqueError(err);
  }
}
