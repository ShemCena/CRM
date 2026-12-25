import { z } from "zod";
import { getDb, type Database } from "@/db";
import type { DealStatus } from "@/db/schema";
import { sha256Hex } from "@/lib/crypto";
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
import { COMPANY_AUDIT_FIELDS, toCompanyDto, type CompanyDto } from "@/modules/companies/dto";
import {
  findActiveMemberInTenant,
  findCompanyByIdWithRelations,
  findTeamInTenant,
  getTenantDefaultCurrency,
  insertCompanyRow,
  resolveAllowlistedCfFilters,
} from "@/modules/companies/repository";
import { CONTACT_AUDIT_FIELDS, toContactDto, type ContactDto } from "@/modules/contacts/dto";
import {
  findActiveContactByEmail,
  findContactByIdWithRelations,
  findContactRawById,
  findScopedActiveCompanyId,
  insertContactRow,
  updateContactRow,
} from "@/modules/contacts/repository";
import { getActiveDefinitionsForEntity } from "@/modules/custom-fields/service";
import { validateCustomFieldsForWrite } from "@/modules/custom-fields/validator";
import { getNextStagePosition, insertDeal } from "@/modules/deals/repository";
import {
  findPipelineById,
  findStageInPipeline,
  listStagesForPipeline,
} from "@/modules/pipelines/repository";
import {
  LEAD_AUDIT_FIELDS,
  toLeadDto,
  type ConvertedDealSummaryDto,
  type ConvertLeadInput,
  type CreateLeadInput,
  type LeadConversionResultDto,
  type LeadDto,
  type LeadPageDto,
  type LeadsSummaryDto,
  type ListLeadsQuery,
  type UpdateLeadInput,
} from "./dto";
import {
  findActiveCompanyByDomain,
  findDefaultOrFirstActivePipeline,
  findIdempotencyKey,
  findLeadByIdWithRelations,
  findLeadRawById,
  getLeadsSummaryStats,
  insertIdempotencyKey,
  insertLeadRow,
  listLeadsRows,
  markLeadConvertedAtomic,
  restoreLeadRow,
  softDeleteLeadRow,
  updateLeadRow,
} from "./repository";

const uuidSchema = z.uuid();

export const LEAD_CONVERT_OPERATION = "lead.convert";
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const IDEMPOTENCY_KEY_MIN_LEN = 8;
export const IDEMPOTENCY_KEY_MAX_LEN = 128;

export function parseIdempotencyKeyHeader(raw: string | null): string {
  const key = raw?.trim() ?? "";
  if (
    key.length < IDEMPOTENCY_KEY_MIN_LEN ||
    key.length > IDEMPOTENCY_KEY_MAX_LEN
  ) {
    throw badRequest(
      `Idempotency-Key header is required (${IDEMPOTENCY_KEY_MIN_LEN}..${IDEMPOTENCY_KEY_MAX_LEN} characters)`,
      "IDEMPOTENCY_KEY_REQUIRED",
    );
  }
  return key;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        out[key] = canonicalize(entry);
      }
    }
    return out;
  }
  return value;
}

export function computeConversionRequestHash(
  leadId: string,
  body: ConvertLeadInput,
): string {
  return sha256Hex(JSON.stringify(canonicalize({ leadId, body })));
}

function mapLeadUniqueError(err: unknown): never {
  if (
    isUniqueConstraintError(
      err,
      /UNIQUE constraint failed:[^\n]*(?:external_(?:source|id)|leads_tenant_external_uidx)/i,
    )
  ) {
    throw conflict(
      "A lead with this externalSource and externalId already exists in this workspace",
      "LEAD_EXTERNAL_KEY_EXISTS",
    );
  }
  const mapped = mapDbError(err, {
    unique: "A lead with this unique value already exists",
  });
  if (mapped) {
    throw mapped;
  }
  throw err;
}

function mapConversionUniqueError(err: unknown): never {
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
  if (
    isUniqueConstraintError(
      err,
      /UNIQUE constraint failed:[^\n]*(?:external_(?:source|id)|_tenant_external_uidx)/i,
    )
  ) {
    throw conflict(
      "A record with this externalSource and externalId already exists in this workspace",
      "EXTERNAL_KEY_EXISTS",
    );
  }
  const mapped = mapDbError(err, {
    unique: "Lead conversion conflicted with an existing unique record",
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
        "Reps can only assign leads to themselves",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Reps cannot assign leads to another team",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    return { ownerUserId: actor.userId, teamId: actor.teamId };
  }

  if (actor.role === "MANAGER") {
    if (!actor.teamId) {
      throw forbidden(
        "Manager must belong to a team to create leads",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Managers can only assign leads within their own team",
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
        "Reps cannot reassign lead ownership",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    if (input.teamId !== undefined && input.teamId !== existing.teamId) {
      throw forbidden(
        "Reps cannot reassign lead team",
        "ASSIGNMENT_SCOPE_FORBIDDEN",
      );
    }
    return patch;
  }

  if (actor.role === "MANAGER") {
    if (input.teamId !== undefined && input.teamId !== actor.teamId) {
      throw forbidden(
        "Managers can only assign leads within their own team",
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

export async function listLeads(
  actor: TenantActor,
  query: ListLeadsQuery,
  db: Database = getDb(),
): Promise<LeadPageDto> {
  if (
    query.includeDeleted &&
    actor.role !== "OWNER" &&
    actor.role !== "ADMIN"
  ) {
    throw forbidden(
      "Only owners and admins can view deleted leads",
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
      "lead",
    );
    const resolved = resolveAllowlistedCfFilters(query.cf, activeDefs);
    if (!Array.isArray(resolved)) {
      throw badRequest(resolved.message, "VALIDATION_ERROR", {
        [resolved.errorKey]: [resolved.message],
      });
    }
    cfFilters = resolved;
  }

  const rows = await listLeadsRows(db, {
    actor,
    limit: query.limit,
    cursor,
    q: query.q,
    status: query.status,
    source: query.source,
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
    items: page.items.map(toLeadDto),
    nextCursor: page.nextCursor,
  };
}

export async function getLeadsSummary(
  actor: TenantActor,
  db: Database = getDb(),
): Promise<LeadsSummaryDto> {
  const defaultCurrency = await getTenantDefaultCurrency(db, actor.tenantId);
  const stats = await getLeadsSummaryStats(db, actor);

  const primaryValue =
    stats.valueByCurrency.find((entry) => entry.currency === defaultCurrency) ??
    stats.valueByCurrency[0];

  const multiCurrencyCount = stats.valueByCurrency.length;
  const valueDeltaLabel =
    multiCurrencyCount > 1
      ? `${primaryValue?.currency ?? defaultCurrency} only · ${multiCurrencyCount} currencies`
      : primaryValue
        ? `${primaryValue.leadCount} open with value`
        : "No estimated value";

  const conversionRate =
    stats.total > 0 ? Math.round((stats.converted / stats.total) * 1000) / 10 : 0;

  return {
    totalCount: stats.total,
    cards: [
      {
        key: "open_leads",
        label: "Open Leads",
        value: stats.openLeads,
        unit: "count",
      },
      {
        key: "qualified",
        label: "Qualified",
        value: stats.qualified,
        unit: "count",
      },
      {
        key: "estimated_value",
        label: "Estimated Pipeline",
        value: primaryValue?.totalCents ?? 0,
        unit: "currency",
        currency: primaryValue?.currency ?? defaultCurrency,
        deltaLabel: valueDeltaLabel,
      },
      {
        key: "conversion_rate",
        label: "Conversion Rate",
        value: conversionRate,
        unit: "count",
        deltaLabel: `${stats.converted} of ${stats.total} converted`,
      },
    ],
    valueByCurrency: stats.valueByCurrency,
  };
}

export async function getLeadById(
  actor: TenantActor,
  leadId: string,
  db: Database = getDb(),
): Promise<LeadDto> {
  if (!uuidSchema.safeParse(leadId).success) {
    throw notFound("Lead not found", "LEAD_NOT_FOUND");
  }
  const row = await findLeadByIdWithRelations(db, actor, leadId, {
    includeDeleted: false,
  });
  if (!row) {
    throw notFound("Lead not found", "LEAD_NOT_FOUND");
  }
  return toLeadDto(row);
}

export async function createLead(
  actor: TenantActor,
  input: CreateLeadInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<LeadDto> {
  try {
    const createdId = await db.transaction(async (tx) => {
      const assignment = await resolveAssignmentForCreate(tx, actor, {
        ownerUserId: input.ownerUserId,
        teamId: input.teamId,
      });

      const activeDefs = await getActiveDefinitionsForEntity(
        tx,
        actor.tenantId,
        "lead",
      );
      const customFields = validateCustomFieldsForWrite(
        activeDefs,
        "create",
        input.customFields,
      );

      const currency =
        input.currency ?? (await getTenantDefaultCurrency(tx, actor.tenantId));

      const status = input.status ?? "new";
      const disqualifiedReason =
        status === "disqualified" ? (input.disqualifiedReason ?? null) : null;

      const row = await insertLeadRow(tx, {
        tenantId: actor.tenantId,
        status,
        firstName: input.firstName,
        lastName: input.lastName ?? "",
        email: input.email ?? null,
        phone: input.phone ?? null,
        companyName: input.companyName ?? null,
        companyDomain: input.companyDomain ?? null,
        jobTitle: input.jobTitle ?? null,
        source: input.source ?? null,
        estimatedValueCents: input.estimatedValueCents ?? null,
        currency,
        disqualifiedReason,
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
        action: "lead.created",
        entityType: "lead",
        entityId: row.id,
        diffSummary: buildDiffSummary(
          null,
          row as unknown as Record<string, unknown>,
          LEAD_AUDIT_FIELDS,
        ),
        correlationId,
        meta,
      });

      return row.id;
    });

    const full = await findLeadByIdWithRelations(db, actor, createdId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Lead not found", "LEAD_NOT_FOUND");
    }
    return toLeadDto(full);
  } catch (err) {
    mapLeadUniqueError(err);
  }
}

export async function updateLead(
  actor: TenantActor,
  leadId: string,
  input: UpdateLeadInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<LeadDto> {
  if (!uuidSchema.safeParse(leadId).success) {
    throw notFound("Lead not found", "LEAD_NOT_FOUND");
  }

  try {
    await db.transaction(async (tx) => {
      const existing = await findLeadRawById(tx, actor.tenantId, leadId);
      if (!existing || existing.deletedAt !== null) {
        throw notFound("Lead not found", "LEAD_NOT_FOUND");
      }
      if (!canAccessRecord(actor, existing)) {
        throw notFound("Lead not found", "LEAD_NOT_FOUND");
      }
      if (existing.status === "converted") {
        throw conflict(
          "Converted leads cannot be edited",
          "LEAD_ALREADY_CONVERTED",
        );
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

      const patch: Parameters<typeof updateLeadRow>[3] = {
        ...assignmentPatch,
      };
      if (input.status !== undefined) patch.status = input.status;
      if (input.firstName !== undefined) patch.firstName = input.firstName;
      if (input.lastName !== undefined) patch.lastName = input.lastName;
      if (input.email !== undefined) patch.email = input.email;
      if (input.phone !== undefined) patch.phone = input.phone;
      if (input.companyName !== undefined) patch.companyName = input.companyName;
      if (input.companyDomain !== undefined) {
        patch.companyDomain = input.companyDomain;
      }
      if (input.jobTitle !== undefined) patch.jobTitle = input.jobTitle;
      if (input.source !== undefined) patch.source = input.source;
      if (input.estimatedValueCents !== undefined) {
        patch.estimatedValueCents = input.estimatedValueCents;
      }
      if (input.currency !== undefined) patch.currency = input.currency;
      if (input.disqualifiedReason !== undefined) {
        patch.disqualifiedReason = input.disqualifiedReason;
      } else if (
        input.status !== undefined &&
        input.status !== "disqualified" &&
        existing.status === "disqualified"
      ) {
        patch.disqualifiedReason = null;
      }
      if (input.externalSource !== undefined) {
        patch.externalSource = input.externalSource;
      }
      if (input.externalId !== undefined) patch.externalId = input.externalId;

      if (input.customFields !== undefined) {
        const activeDefs = await getActiveDefinitionsForEntity(
          tx,
          actor.tenantId,
          "lead",
        );
        patch.customFields = validateCustomFieldsForWrite(
          activeDefs,
          "update",
          input.customFields,
          existing.customFields,
        );
      }

      const row = await updateLeadRow(tx, actor.tenantId, leadId, patch);
      if (!row) {
        throw conflict(
          "Converted leads cannot be edited",
          "LEAD_ALREADY_CONVERTED",
        );
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "lead.updated",
        entityType: "lead",
        entityId: row.id,
        diffSummary: buildDiffSummary(
          existing as unknown as Record<string, unknown>,
          row as unknown as Record<string, unknown>,
          LEAD_AUDIT_FIELDS,
        ),
        correlationId,
        meta,
      });
    });

    const full = await findLeadByIdWithRelations(db, actor, leadId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Lead not found", "LEAD_NOT_FOUND");
    }
    return toLeadDto(full);
  } catch (err) {
    mapLeadUniqueError(err);
  }
}

export async function deleteLead(
  actor: TenantActor,
  leadId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<{ id: string; deletedAt: string }> {
  if (!uuidSchema.safeParse(leadId).success) {
    throw notFound("Lead not found", "LEAD_NOT_FOUND");
  }

  return db.transaction(async (tx) => {
    const existing = await findLeadRawById(tx, actor.tenantId, leadId);
    if (!existing || existing.deletedAt !== null) {
      throw notFound("Lead not found", "LEAD_NOT_FOUND");
    }
    if (!canAccessRecord(actor, existing)) {
      throw notFound("Lead not found", "LEAD_NOT_FOUND");
    }

    const row = await softDeleteLeadRow(
      tx,
      actor.tenantId,
      leadId,
      actor.userId,
    );
    if (!row || !row.deletedAt) {
      throw notFound("Lead not found", "LEAD_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "lead.deleted",
      entityType: "lead",
      entityId: row.id,
      diffSummary: {
        firstName: row.firstName,
        lastName: row.lastName,
        status: row.status,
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

export async function restoreLead(
  actor: TenantActor,
  leadId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<LeadDto> {
  if (actor.role !== "OWNER" && actor.role !== "ADMIN") {
    throw forbidden(
      "Only owners and admins can restore leads",
      "INSUFFICIENT_PERMISSION",
    );
  }
  if (!uuidSchema.safeParse(leadId).success) {
    throw notFound("Lead not found", "LEAD_NOT_FOUND");
  }

  try {
    await db.transaction(async (tx) => {
      const existing = await findLeadRawById(tx, actor.tenantId, leadId);
      if (!existing || existing.deletedAt === null) {
        throw notFound("Deleted lead not found", "LEAD_NOT_FOUND");
      }

      const row = await restoreLeadRow(tx, actor.tenantId, leadId);
      if (!row) {
        throw notFound("Deleted lead not found", "LEAD_NOT_FOUND");
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "lead.restored",
        entityType: "lead",
        entityId: row.id,
        diffSummary: {
          firstName: row.firstName,
          lastName: row.lastName,
          status: row.status,
          restored: true,
        },
        correlationId,
        meta,
      });
    });

    const full = await findLeadByIdWithRelations(db, actor, leadId, {
      includeDeleted: false,
    });
    if (!full) {
      throw notFound("Lead not found", "LEAD_NOT_FOUND");
    }
    return toLeadDto(full);
  } catch (err) {
    mapLeadUniqueError(err);
  }
}

export interface ConvertLeadHttpResult {
  status: number;
  body: Record<string, unknown>;
  replayed: boolean;
}

export async function convertLead(
  actor: TenantActor,
  leadId: string,
  input: ConvertLeadInput,
  idempotencyKey: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<ConvertLeadHttpResult> {
  if (!uuidSchema.safeParse(leadId).success) {
    throw notFound("Lead not found", "LEAD_NOT_FOUND");
  }

  const requestHash = computeConversionRequestHash(leadId, input);

  try {
    return await db.transaction(async (tx) => {
      // Caller-scope replay gate: ALWAYS verify the target lead is active and
      // inside the caller's scope before reading or replaying any cached entry.
      const lead = await findLeadRawById(tx, actor.tenantId, leadId);
      if (!lead || lead.deletedAt !== null) {
        throw notFound("Lead not found", "LEAD_NOT_FOUND");
      }
      if (!canAccessRecord(actor, lead)) {
        throw notFound("Lead not found", "LEAD_NOT_FOUND");
      }

      const existingKey = await findIdempotencyKey(
        tx,
        actor.tenantId,
        LEAD_CONVERT_OPERATION,
        idempotencyKey,
      );
      if (existingKey) {
        if (existingKey.requestHash !== requestHash) {
          throw conflict(
            "Idempotency-Key was already used with a different request payload",
            "IDEMPOTENCY_KEY_REUSED",
          );
        }
        return {
          status: existingKey.responseStatus,
          body: existingKey.responseBody,
          replayed: true,
        };
      }

      if (lead.status === "converted") {
        throw conflict(
          "Lead has already been converted",
          "LEAD_ALREADY_CONVERTED",
        );
      }
      if (lead.status === "disqualified") {
        throw conflict(
          "Disqualified leads cannot be converted",
          "LEAD_DISQUALIFIED",
        );
      }

      const now = new Date();

      // 1. Resolve or create Company
      let resolvedCompanyId: string | null = null;
      let reusedCompany = false;

      if (input.existingCompanyId) {
        const company = await findScopedActiveCompanyId(
          tx,
          actor,
          input.existingCompanyId,
        );
        if (!company) {
          throw notFound("Company not found", "COMPANY_NOT_FOUND");
        }
        resolvedCompanyId = company.id;
        reusedCompany = true;
      } else if (input.createCompany !== false) {
        const desiredDomain =
          input.companyOverrides?.domain !== undefined
            ? input.companyOverrides.domain
            : lead.companyDomain;
        const desiredName =
          input.companyOverrides?.name ?? lead.companyName ?? desiredDomain;

        if (desiredDomain) {
          const existingByDomain = await findActiveCompanyByDomain(
            tx,
            actor.tenantId,
            desiredDomain,
          );
          if (existingByDomain) {
            if (!canAccessRecord(actor, existingByDomain)) {
              throw conflict(
                "A company with this domain already exists in this workspace",
                "COMPANY_DOMAIN_EXISTS",
              );
            }
            resolvedCompanyId = existingByDomain.id;
            reusedCompany = true;
          }
        }

        if (!resolvedCompanyId && desiredName) {
          const createdCompany = await insertCompanyRow(tx, {
            tenantId: actor.tenantId,
            name: desiredName,
            domain: desiredDomain ?? null,
            industry: input.companyOverrides?.industry ?? null,
            employeeCount: null,
            annualRevenueCents:
              input.companyOverrides?.annualRevenueCents ?? null,
            currency: input.companyOverrides?.currency ?? lead.currency,
            websiteUrl: null,
            ownerUserId: lead.ownerUserId,
            teamId: lead.teamId,
            customFields: {},
            externalSource: null,
            externalId: null,
            createdByUserId: actor.userId,
          });
          resolvedCompanyId = createdCompany.id;

          await recordAuditEvent(tx, {
            tenantId: actor.tenantId,
            actorUserId: actor.userId,
            actorRole: actor.role,
            actorTeamId: actor.teamId,
            action: "company.created",
            entityType: "company",
            entityId: createdCompany.id,
            diffSummary: buildDiffSummary(
              null,
              createdCompany as unknown as Record<string, unknown>,
              COMPANY_AUDIT_FIELDS,
            ),
            correlationId,
            meta,
          });
        }
      }

      // 2. Resolve or create Contact
      let resolvedContactId: string;
      let resolvedContactCompanyId: string | null = resolvedCompanyId;
      let reusedContact = false;

      if (input.existingContactId) {
        const existingContact = await findContactRawById(
          tx,
          actor.tenantId,
          input.existingContactId,
        );
        if (!existingContact || existingContact.deletedAt !== null) {
          throw notFound("Contact not found", "CONTACT_NOT_FOUND");
        }
        if (!canAccessRecord(actor, existingContact)) {
          throw notFound("Contact not found", "CONTACT_NOT_FOUND");
        }
        resolvedContactId = existingContact.id;
        resolvedContactCompanyId =
          existingContact.companyId ?? resolvedCompanyId;
        reusedContact = true;
      } else {
        const desiredEmail =
          input.contactOverrides?.email !== undefined
            ? input.contactOverrides.email
            : lead.email;

        const existingByEmail = desiredEmail
          ? await findActiveContactByEmail(tx, actor.tenantId, desiredEmail)
          : null;

        if (existingByEmail) {
          if (!canAccessRecord(actor, existingByEmail)) {
            throw conflict(
              "A contact with this email already exists in this workspace",
              "CONTACT_EMAIL_EXISTS",
            );
          }
          resolvedContactId = existingByEmail.id;
          resolvedContactCompanyId =
            existingByEmail.companyId ?? resolvedCompanyId;
          reusedContact = true;

          if (!existingByEmail.companyId && resolvedCompanyId) {
            const updatedContact = await updateContactRow(
              tx,
              actor.tenantId,
              existingByEmail.id,
              { companyId: resolvedCompanyId },
            );
            if (updatedContact) {
              await recordAuditEvent(tx, {
                tenantId: actor.tenantId,
                actorUserId: actor.userId,
                actorRole: actor.role,
                actorTeamId: actor.teamId,
                action: "contact.updated",
                entityType: "contact",
                entityId: updatedContact.id,
                diffSummary: buildDiffSummary(
                  existingByEmail as unknown as Record<string, unknown>,
                  updatedContact as unknown as Record<string, unknown>,
                  CONTACT_AUDIT_FIELDS,
                ),
                correlationId,
                meta,
              });
            }
          }
        } else {
          const createdContact = await insertContactRow(tx, {
            tenantId: actor.tenantId,
            companyId: resolvedCompanyId,
            firstName: input.contactOverrides?.firstName ?? lead.firstName,
            lastName: input.contactOverrides?.lastName ?? lead.lastName,
            email: desiredEmail ?? null,
            phone:
              input.contactOverrides?.phone !== undefined
                ? input.contactOverrides.phone
                : lead.phone,
            jobTitle:
              input.contactOverrides?.jobTitle !== undefined
                ? input.contactOverrides.jobTitle
                : lead.jobTitle,
            lifecycleStatus:
              input.contactOverrides?.lifecycleStatus ??
              (input.createDeal ? "opportunity" : "sql"),
            ownerUserId: lead.ownerUserId,
            teamId: lead.teamId,
            customFields: {},
            externalSource: null,
            externalId: null,
            createdByUserId: actor.userId,
          });
          resolvedContactId = createdContact.id;

          await recordAuditEvent(tx, {
            tenantId: actor.tenantId,
            actorUserId: actor.userId,
            actorRole: actor.role,
            actorTeamId: actor.teamId,
            action: "contact.created",
            entityType: "contact",
            entityId: createdContact.id,
            diffSummary: buildDiffSummary(
              null,
              createdContact as unknown as Record<string, unknown>,
              CONTACT_AUDIT_FIELDS,
            ),
            correlationId,
            meta,
          });
        }
      }

      // 3. Optionally create Deal
      let createdDealDto: ConvertedDealSummaryDto | null = null;
      if (input.createDeal) {
        const dealOpts = input.deal;
        const pipeline = dealOpts?.pipelineId
          ? await findPipelineById(tx, actor.tenantId, dealOpts.pipelineId)
          : await findDefaultOrFirstActivePipeline(tx, actor.tenantId);

        if (!pipeline || pipeline.archivedAt !== null) {
          throw dealOpts?.pipelineId
            ? notFound("Pipeline not found", "PIPELINE_NOT_FOUND")
            : badRequest(
                "No active pipeline available to create a deal",
                "PIPELINE_REQUIRED",
              );
        }

        let stage = dealOpts?.stageId
          ? await findStageInPipeline(
              tx,
              actor.tenantId,
              pipeline.id,
              dealOpts.stageId,
            )
          : null;

        if (dealOpts?.stageId && !stage) {
          throw notFound("Pipeline stage not found", "STAGE_NOT_FOUND");
        }
        if (!stage) {
          const stages = await listStagesForPipeline(
            tx,
            actor.tenantId,
            pipeline.id,
          );
          stage =
            stages.find((s) => !s.isWon && !s.isLost) ?? stages[0] ?? null;
          if (!stage) {
            throw badRequest(
              "Selected pipeline has no stages",
              "STAGE_REQUIRED",
            );
          }
        }

        const dealStatus: DealStatus = stage.isWon
          ? "won"
          : stage.isLost
            ? "lost"
            : "open";
        const position = await getNextStagePosition(
          tx,
          actor.tenantId,
          pipeline.id,
          stage.id,
        );

        const fullName = [lead.firstName, lead.lastName]
          .filter(Boolean)
          .join(" ")
          .trim();
        const dealTitle =
          dealOpts?.title ??
          `${lead.companyName ?? (fullName || "Lead")} Deal`;

        const insertedDeal = await insertDeal(tx, {
          tenantId: actor.tenantId,
          pipelineId: pipeline.id,
          stageId: stage.id,
          companyId: resolvedContactCompanyId,
          primaryContactId: resolvedContactId,
          title: dealTitle,
          valueCents: dealOpts?.valueCents ?? lead.estimatedValueCents ?? 0,
          currency: dealOpts?.currency ?? lead.currency,
          status: dealStatus,
          position,
          expectedCloseDate: dealOpts?.expectedCloseDate ?? null,
          stageEnteredAt: now,
          closedAt: dealStatus === "open" ? null : now,
          lostReason: null,
          ownerUserId: lead.ownerUserId,
          teamId: lead.teamId,
          customFields: {},
          externalSource: null,
          externalId: null,
          createdByUserId: actor.userId,
        });

        createdDealDto = {
          id: insertedDeal.id,
          pipelineId: insertedDeal.pipelineId,
          stageId: insertedDeal.stageId,
          companyId: insertedDeal.companyId,
          primaryContactId: insertedDeal.primaryContactId,
          title: insertedDeal.title,
          valueCents: insertedDeal.valueCents,
          currency: insertedDeal.currency,
          status: insertedDeal.status,
          expectedCloseDate: insertedDeal.expectedCloseDate,
        };

        await recordAuditEvent(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorTeamId: actor.teamId,
          action: "deal.created",
          entityType: "deal",
          entityId: insertedDeal.id,
          diffSummary: {
            title: insertedDeal.title,
            pipelineId: insertedDeal.pipelineId,
            stageId: insertedDeal.stageId,
            companyId: insertedDeal.companyId,
            primaryContactId: insertedDeal.primaryContactId,
            valueCents: insertedDeal.valueCents,
            currency: insertedDeal.currency,
            status: insertedDeal.status,
            sourceLeadId: lead.id,
          },
          correlationId,
          meta,
        });
      }

      // 4. Atomic conditional UPDATE on leads (race-safe conversion guard)
      const convertedLeadRow = await markLeadConvertedAtomic(tx, actor, lead.id, {
        convertedAt: now,
        convertedByUserId: actor.userId,
        convertedCompanyId: resolvedCompanyId,
        convertedContactId: resolvedContactId,
        convertedDealId: createdDealDto?.id ?? null,
      });

      if (!convertedLeadRow) {
        throw conflict(
          "Lead has already been converted or disqualified",
          "LEAD_ALREADY_CONVERTED",
        );
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "lead.converted",
        entityType: "lead",
        entityId: lead.id,
        diffSummary: {
          status: { before: lead.status, after: "converted" },
          convertedCompanyId: resolvedCompanyId,
          convertedContactId: resolvedContactId,
          convertedDealId: createdDealDto?.id ?? null,
          reusedCompany,
          reusedContact,
          createdDeal: createdDealDto !== null,
        },
        correlationId,
        meta,
      });

      const fullLead = await findLeadByIdWithRelations(tx, actor, lead.id, {
        includeDeleted: false,
      });
      if (!fullLead) {
        throw notFound("Lead not found", "LEAD_NOT_FOUND");
      }

      let fullCompanyDto: CompanyDto | null = null;
      if (resolvedCompanyId) {
        const fullCompany = await findCompanyByIdWithRelations(
          tx,
          actor,
          resolvedCompanyId,
          { includeDeleted: false },
        );
        fullCompanyDto = fullCompany ? toCompanyDto(fullCompany) : null;
      }

      const fullContact = await findContactByIdWithRelations(
        tx,
        actor,
        resolvedContactId,
        { includeDeleted: false },
      );
      if (!fullContact) {
        throw notFound("Contact not found", "CONTACT_NOT_FOUND");
      }
      const fullContactDto: ContactDto = toContactDto(fullContact);

      const data: LeadConversionResultDto = {
        lead: toLeadDto(fullLead),
        company: fullCompanyDto,
        contact: fullContactDto,
        deal: createdDealDto,
        dealId: createdDealDto?.id ?? null,
        reusedCompany,
        reusedContact,
      };

      const responseBody: Record<string, unknown> = {
        data,
        correlationId,
      };

      await insertIdempotencyKey(tx, {
        tenantId: actor.tenantId,
        operation: LEAD_CONVERT_OPERATION,
        idempotencyKey,
        requestHash,
        responseStatus: 200,
        responseBody,
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      });

      return {
        status: 200,
        body: responseBody,
        replayed: false,
      };
    });
  } catch (err) {
    if (
      isUniqueConstraintError(
        err,
        /UNIQUE constraint failed:[^\n]*(?:idempotency_keys|idempotency_key|idempotency_keys_tenant_op_key_uidx)/i,
      )
    ) {
      // Concurrent request inserted the same idempotency key; enforce scope gate
      // again before replaying.
      const lead = await findLeadRawById(db, actor.tenantId, leadId);
      if (!lead || lead.deletedAt !== null || !canAccessRecord(actor, lead)) {
        throw notFound("Lead not found", "LEAD_NOT_FOUND");
      }
      const existingKey = await findIdempotencyKey(
        db,
        actor.tenantId,
        LEAD_CONVERT_OPERATION,
        idempotencyKey,
      );
      if (existingKey) {
        if (existingKey.requestHash !== requestHash) {
          throw conflict(
            "Idempotency-Key was already used with a different request payload",
            "IDEMPOTENCY_KEY_REUSED",
          );
        }
        return {
          status: existingKey.responseStatus,
          body: existingKey.responseBody,
          replayed: true,
        };
      }
    }
    mapConversionUniqueError(err);
  }
}
