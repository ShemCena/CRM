import { z } from "zod";
import { getDb, type Database } from "@/db";
import type { DealStatus, PipelineStageRow } from "@/db/schema";
import { isUniqueConstraintError } from "@/lib/db-errors";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { buildCursorPage, decodeCursor } from "@/lib/pagination";
import type { DbExecutor } from "@/modules/audit/repository";
import {
  recordAuditEvent,
  type RequestAuditMeta,
} from "@/modules/audit/service";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import {
  findPipelineById,
  findStageInPipeline,
} from "@/modules/pipelines/repository";
import type {
  CreateDealInput,
  DealDto,
  DealPageDto,
  DealsSummaryDto,
  DealsSummaryQueryInput,
  ListDealsQueryInput,
  MoveDealInput,
  UpdateDealInput,
} from "./dto";
import {
  findActiveMemberInTenant,
  findDealWithDetailsById,
  findRawDealById,
  findScopedCompanyById,
  findScopedContactById,
  findTeamInTenant,
  getNextStagePosition,
  insertDeal,
  listDeals,
  STALE_DEAL_DAYS,
  STALE_DEAL_MS,
  summarizeDealsByCurrency,
  updateDealRow,
  type DealWithDetailsRow,
} from "./repository";

const uuidSchema = z.uuid();

function assertUuidOrNotFound(value: string, message: string, code: string): void {
  if (!uuidSchema.safeParse(value).success) {
    throw notFound(message, code);
  }
}

function deriveStatusFromStage(stage: PipelineStageRow): DealStatus {
  if (stage.isWon) return "won";
  if (stage.isLost) return "lost";
  return "open";
}

function toIsoOrNull(raw: number | Date | null | undefined): string | null {
  if (raw == null) return null;
  if (raw instanceof Date) return raw.toISOString();
  const date = new Date(Number(raw));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toDealDto(row: DealWithDetailsRow, nowMs: number): DealDto {
  const { deal } = row;
  const fullContactName = [
    row.primaryContactFirstName,
    row.primaryContactLastName,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();

  const isStale =
    deal.status === "open" &&
    deal.stageEnteredAt.getTime() < nowMs - STALE_DEAL_MS;
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const isPastClose =
    deal.status === "open" &&
    deal.expectedCloseDate !== null &&
    deal.expectedCloseDate < todayStr;

  return {
    id: deal.id,
    pipelineId: deal.pipelineId,
    pipelineName: row.pipelineName,
    stageId: deal.stageId,
    stageName: row.stageName,
    stageProbability: row.stageProbability,
    companyId: deal.companyId,
    companyName: row.companyName,
    primaryContactId: deal.primaryContactId,
    primaryContactName: fullContactName || null,
    title: deal.title,
    valueCents: deal.valueCents,
    currency: deal.currency.trim(),
    status: deal.status,
    position: deal.position,
    expectedCloseDate: deal.expectedCloseDate,
    snoozedUntil: deal.snoozedUntil ? deal.snoozedUntil.toISOString() : null,
    stageEnteredAt: deal.stageEnteredAt.toISOString(),
    isStale,
    health: isStale || isPastClose ? "at_risk" : "healthy",
    lastActivityAt: toIsoOrNull(row.lastActivityAt),
    closedAt: deal.closedAt ? deal.closedAt.toISOString() : null,
    lostReason: deal.lostReason,
    ownerUserId: deal.ownerUserId,
    ownerName: row.ownerName,
    teamId: deal.teamId,
    teamName: row.teamName,
    customFields: deal.customFields ?? {},
    externalSource: deal.externalSource,
    externalId: deal.externalId,
    deletedAt: deal.deletedAt ? deal.deletedAt.toISOString() : null,
    createdAt: deal.createdAt.toISOString(),
    updatedAt: deal.updatedAt.toISOString(),
  };
}

async function resolveOwnerAndTeamForCreate(
  tx: DbExecutor,
  actor: TenantActor,
  requestedOwnerUserId: string | null | undefined,
  requestedTeamId: string | null | undefined,
): Promise<{ ownerUserId: string | null; teamId: string | null }> {
  if (actor.role === "REP") {
    if (
      requestedOwnerUserId !== undefined &&
      requestedOwnerUserId !== actor.userId
    ) {
      throw forbidden(
        "Sales reps may only create deals owned by themselves",
        "OWNER_SCOPE_FORBIDDEN",
      );
    }
    if (requestedTeamId !== undefined && requestedTeamId !== actor.teamId) {
      throw forbidden(
        "Sales reps may only create deals in their own team",
        "TEAM_SCOPE_FORBIDDEN",
      );
    }
    return { ownerUserId: actor.userId, teamId: actor.teamId };
  }

  if (actor.role === "MANAGER") {
    if (!actor.teamId) {
      throw forbidden(
        "Managers must belong to a team to create deals",
        "MANAGER_TEAM_REQUIRED",
      );
    }
    if (requestedTeamId !== undefined && requestedTeamId !== actor.teamId) {
      throw forbidden(
        "Managers may only assign deals to their own team",
        "TEAM_SCOPE_FORBIDDEN",
      );
    }
    const ownerUserId =
      requestedOwnerUserId === undefined ? actor.userId : requestedOwnerUserId;
    if (ownerUserId) {
      const member = await findActiveMemberInTenant(
        tx,
        actor.tenantId,
        ownerUserId,
      );
      if (!member) {
        throw notFound("Owner not found in workspace", "OWNER_NOT_FOUND");
      }
      if (member.teamId !== actor.teamId) {
        throw forbidden(
          "Managers may only assign owners in their own team",
          "OWNER_SCOPE_FORBIDDEN",
        );
      }
    }
    return { ownerUserId, teamId: actor.teamId };
  }

  // OWNER | ADMIN
  const ownerUserId =
    requestedOwnerUserId === undefined ? actor.userId : requestedOwnerUserId;
  let teamId = requestedTeamId === undefined ? actor.teamId : requestedTeamId;

  if (ownerUserId) {
    const member = await findActiveMemberInTenant(
      tx,
      actor.tenantId,
      ownerUserId,
    );
    if (!member) {
      throw notFound("Owner not found in workspace", "OWNER_NOT_FOUND");
    }
    if (requestedTeamId === undefined) {
      teamId = member.teamId;
    }
  }
  if (teamId) {
    const team = await findTeamInTenant(tx, actor.tenantId, teamId);
    if (!team) {
      throw notFound("Team not found in workspace", "TEAM_NOT_FOUND");
    }
  }
  return { ownerUserId, teamId };
}

async function resolveOwnerAndTeamForUpdate(
  tx: DbExecutor,
  actor: TenantActor,
  existing: { ownerUserId: string | null; teamId: string | null },
  requestedOwnerUserId: string | null | undefined,
  requestedTeamId: string | null | undefined,
): Promise<{ ownerUserId: string | null; teamId: string | null }> {
  if (requestedOwnerUserId === undefined && requestedTeamId === undefined) {
    return existing;
  }

  if (actor.role === "REP") {
    if (
      requestedOwnerUserId !== undefined &&
      requestedOwnerUserId !== existing.ownerUserId
    ) {
      throw forbidden(
        "Sales reps cannot reassign deal ownership",
        "OWNER_SCOPE_FORBIDDEN",
      );
    }
    if (
      requestedTeamId !== undefined &&
      requestedTeamId !== existing.teamId
    ) {
      throw forbidden(
        "Sales reps cannot reassign deal team",
        "TEAM_SCOPE_FORBIDDEN",
      );
    }
    return existing;
  }

  if (actor.role === "MANAGER") {
    if (requestedTeamId !== undefined && requestedTeamId !== actor.teamId) {
      throw forbidden(
        "Managers may only assign deals to their own team",
        "TEAM_SCOPE_FORBIDDEN",
      );
    }
    const nextOwner =
      requestedOwnerUserId === undefined
        ? existing.ownerUserId
        : requestedOwnerUserId;
    if (nextOwner) {
      const member = await findActiveMemberInTenant(
        tx,
        actor.tenantId,
        nextOwner,
      );
      if (!member) {
        throw notFound("Owner not found in workspace", "OWNER_NOT_FOUND");
      }
      if (member.teamId !== actor.teamId) {
        throw forbidden(
          "Managers may only assign owners in their own team",
          "OWNER_SCOPE_FORBIDDEN",
        );
      }
    }
    return {
      ownerUserId: nextOwner,
      teamId: requestedTeamId === undefined ? existing.teamId : requestedTeamId,
    };
  }

  const nextOwner =
    requestedOwnerUserId === undefined
      ? existing.ownerUserId
      : requestedOwnerUserId;
  const nextTeam =
    requestedTeamId === undefined ? existing.teamId : requestedTeamId;

  if (nextOwner) {
    const member = await findActiveMemberInTenant(
      tx,
      actor.tenantId,
      nextOwner,
    );
    if (!member) {
      throw notFound("Owner not found in workspace", "OWNER_NOT_FOUND");
    }
  }
  if (nextTeam) {
    const team = await findTeamInTenant(tx, actor.tenantId, nextTeam);
    if (!team) {
      throw notFound("Team not found in workspace", "TEAM_NOT_FOUND");
    }
  }
  return { ownerUserId: nextOwner, teamId: nextTeam };
}

export async function listWorkspaceDeals(
  actor: TenantActor,
  query: ListDealsQueryInput,
  db: Database = getDb(),
): Promise<DealPageDto> {
  const canIncludeDeleted =
    Boolean(query.includeDeleted) &&
    (actor.role === "OWNER" || actor.role === "ADMIN");

  let cursor: { createdAt: Date; id: string } | undefined;
  if (query.cursor) {
    const decoded = decodeCursor(query.cursor);
    if (!uuidSchema.safeParse(decoded.id).success) {
      throw badRequest("Malformed cursor", "INVALID_CURSOR");
    }
    cursor = { createdAt: new Date(decoded.createdAt), id: decoded.id };
  }

  const nowMs = Date.now();
  const rows = await listDeals(db, {
    actor,
    limit: query.limit,
    cursor,
    pipelineId: query.pipelineId,
    stageId: query.stageId,
    status: query.status,
    companyId: query.companyId,
    ownerUserId: query.ownerUserId,
    teamId: query.teamId,
    staleOnly: query.staleOnly,
    includeDeleted: canIncludeDeleted,
    externalSource: query.externalSource,
    q: query.q,
    nowMs,
  });

  const page = buildCursorPage(rows, query.limit, (row) => ({
    createdAt: row.deal.createdAt,
    id: row.deal.id,
  }));

  return {
    items: page.items.map((row) => toDealDto(row, nowMs)),
    nextCursor: page.nextCursor,
  };
}

export async function getDealsSummary(
  actor: TenantActor,
  query: DealsSummaryQueryInput,
  db: Database = getDb(),
): Promise<DealsSummaryDto> {
  const nowMs = Date.now();
  const buckets = await summarizeDealsByCurrency(db, {
    actor,
    pipelineId: query.pipelineId,
    stageId: query.stageId,
    status: query.status,
    ownerUserId: query.ownerUserId,
    teamId: query.teamId,
    staleOnly: query.staleOnly,
    nowMs,
  });

  let dealCount = 0;
  let openCount = 0;
  let wonCount = 0;
  let lostCount = 0;
  let staleOpenCount = 0;

  for (const b of buckets) {
    dealCount += b.dealCount;
    openCount += b.openCount;
    wonCount += b.wonCount;
    lostCount += b.lostCount;
    staleOpenCount += b.staleOpenCount;
  }

  return {
    staleThresholdDays: STALE_DEAL_DAYS,
    currencies: buckets,
    totals: {
      dealCount,
      openCount,
      wonCount,
      lostCount,
      staleOpenCount,
    },
  };
}

export async function getWorkspaceDeal(
  actor: TenantActor,
  dealId: string,
  db: Database = getDb(),
): Promise<DealDto> {
  assertUuidOrNotFound(dealId, "Deal not found", "DEAL_NOT_FOUND");
  const row = await findDealWithDetailsById(db, actor, dealId);
  if (!row) {
    throw notFound("Deal not found", "DEAL_NOT_FOUND");
  }
  return toDealDto(row, Date.now());
}

export async function createDeal(
  actor: TenantActor,
  input: CreateDealInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<DealDto> {
  try {
    const createdId = await db.transaction(async (tx) => {
      const pipeline = await findPipelineById(
        tx,
        actor.tenantId,
        input.pipelineId,
      );
      if (!pipeline || pipeline.archivedAt) {
        throw notFound("Pipeline not found", "PIPELINE_NOT_FOUND");
      }

      const stage = await findStageInPipeline(
        tx,
        actor.tenantId,
        pipeline.id,
        input.stageId,
      );
      if (!stage) {
        throw notFound("Pipeline stage not found", "STAGE_NOT_FOUND");
      }

      if (input.companyId) {
        const company = await findScopedCompanyById(tx, actor, input.companyId);
        if (!company) {
          throw notFound("Company not found", "COMPANY_NOT_FOUND");
        }
      }
      if (input.primaryContactId) {
        const contact = await findScopedContactById(
          tx,
          actor,
          input.primaryContactId,
        );
        if (!contact) {
          throw notFound("Contact not found", "CONTACT_NOT_FOUND");
        }
      }

      const { ownerUserId, teamId } = await resolveOwnerAndTeamForCreate(
        tx,
        actor,
        input.ownerUserId,
        input.teamId,
      );

      const now = new Date();
      const status = deriveStatusFromStage(stage);
      const closedAt = status === "open" ? null : now;
      const position =
        input.position ??
        (await getNextStagePosition(tx, actor.tenantId, pipeline.id, stage.id));
      const currency = input.currency ?? pipeline.currency.trim();

      const inserted = await insertDeal(tx, {
        tenantId: actor.tenantId,
        pipelineId: pipeline.id,
        stageId: stage.id,
        companyId: input.companyId ?? null,
        primaryContactId: input.primaryContactId ?? null,
        title: input.title,
        valueCents: input.valueCents,
        currency,
        status,
        position,
        expectedCloseDate: input.expectedCloseDate ?? null,
        stageEnteredAt: now,
        closedAt,
        lostReason: status === "lost" ? (input.lostReason ?? null) : null,
        ownerUserId,
        teamId,
        customFields: input.customFields ?? {},
        externalSource: input.externalSource ?? null,
        externalId: input.externalId ?? null,
        createdByUserId: actor.userId,
      });

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "deal.created",
        entityType: "deal",
        entityId: inserted.id,
        diffSummary: {
          pipelineId: inserted.pipelineId,
          stageId: inserted.stageId,
          title: inserted.title,
          valueCents: inserted.valueCents,
          currency: inserted.currency,
          status: inserted.status,
          companyId: inserted.companyId,
          primaryContactId: inserted.primaryContactId,
          ownerUserId: inserted.ownerUserId,
          teamId: inserted.teamId,
          ...(inserted.lostReason ? { hasLostReason: true } : {}),
        },
        correlationId,
        meta,
      });

      return inserted.id;
    });

    const loaded = await findDealWithDetailsById(db, actor, createdId);
    if (!loaded) {
      throw notFound("Deal not found", "DEAL_NOT_FOUND");
    }
    return toDealDto(loaded, Date.now());
  } catch (err) {
    if (isUniqueConstraintError(err, "deals_tenant_external_uidx")) {
      throw conflict(
        "A deal with this external source and ID already exists",
        "EXTERNAL_ID_CONFLICT",
      );
    }
    throw err;
  }
}

export async function updateDeal(
  actor: TenantActor,
  dealId: string,
  input: UpdateDealInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<DealDto> {
  assertUuidOrNotFound(dealId, "Deal not found", "DEAL_NOT_FOUND");

  try {
    await db.transaction(async (tx) => {
      const existing = await findRawDealById(tx, actor, dealId);
      if (!existing) {
        throw notFound("Deal not found", "DEAL_NOT_FOUND");
      }

      if (input.companyId) {
        const company = await findScopedCompanyById(tx, actor, input.companyId);
        if (!company) {
          throw notFound("Company not found", "COMPANY_NOT_FOUND");
        }
      }
      if (input.primaryContactId) {
        const contact = await findScopedContactById(
          tx,
          actor,
          input.primaryContactId,
        );
        if (!contact) {
          throw notFound("Contact not found", "CONTACT_NOT_FOUND");
        }
      }

      const nextExternalSource =
        input.externalSource === undefined
          ? existing.externalSource
          : input.externalSource;
      const nextExternalId =
        input.externalId === undefined ? existing.externalId : input.externalId;
      if ((nextExternalSource === null) !== (nextExternalId === null)) {
        throw badRequest(
          "externalSource and externalId must both be set or both be null",
          "INVALID_EXTERNAL_PAIR",
        );
      }

      const { ownerUserId, teamId } = await resolveOwnerAndTeamForUpdate(
        tx,
        actor,
        existing,
        input.ownerUserId,
        input.teamId,
      );

      const mergedCustomFields =
        input.customFields === undefined
          ? undefined
          : { ...(existing.customFields ?? {}), ...input.customFields };

      const currentStage = await findStageInPipeline(
        tx,
        actor.tenantId,
        existing.pipelineId,
        existing.stageId,
      );
      const effectiveValueCents =
        input.valueCents !== undefined ? input.valueCents : existing.valueCents;
      const effectiveLostReason =
        input.lostReason !== undefined ? input.lostReason : existing.lostReason;

      if (currentStage?.isWon && effectiveValueCents <= 0) {
        throw badRequest(
          "Closing a deal as Won requires a value greater than 0",
          "CLOSE_WON_REQUIRES_VALUE",
        );
      }
      if (currentStage?.isLost && !effectiveLostReason?.trim()) {
        throw badRequest(
          "Closing a deal as Lost requires a lost reason",
          "CLOSE_LOST_REQUIRES_REASON",
        );
      }

      const nextSnoozedUntil =
        input.snoozedUntil === undefined
          ? undefined
          : input.snoozedUntil
            ? new Date(input.snoozedUntil)
            : null;

      const updated = await updateDealRow(tx, actor.tenantId, existing.id, {
        ...(input.companyId !== undefined ? { companyId: input.companyId } : {}),
        ...(input.primaryContactId !== undefined
          ? { primaryContactId: input.primaryContactId }
          : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.valueCents !== undefined
          ? { valueCents: input.valueCents }
          : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
        ...(input.expectedCloseDate !== undefined
          ? { expectedCloseDate: input.expectedCloseDate }
          : {}),
        ...(nextSnoozedUntil !== undefined
          ? { snoozedUntil: nextSnoozedUntil }
          : {}),
        ...(input.lostReason !== undefined
          ? { lostReason: input.lostReason }
          : {}),
        ...(input.ownerUserId !== undefined || input.teamId !== undefined
          ? { ownerUserId, teamId }
          : {}),
        ...(mergedCustomFields !== undefined
          ? { customFields: mergedCustomFields }
          : {}),
        ...(input.externalSource !== undefined
          ? { externalSource: nextExternalSource }
          : {}),
        ...(input.externalId !== undefined
          ? { externalId: nextExternalId }
          : {}),
      });
      if (!updated) {
        throw notFound("Deal not found", "DEAL_NOT_FOUND");
      }

      const diff: Record<string, unknown> = {};
      if (existing.title !== updated.title) {
        diff.title = { before: existing.title, after: updated.title };
      }
      if (existing.valueCents !== updated.valueCents) {
        diff.valueCents = {
          before: existing.valueCents,
          after: updated.valueCents,
        };
      }
      if (existing.currency !== updated.currency) {
        diff.currency = { before: existing.currency, after: updated.currency };
      }
      if (existing.companyId !== updated.companyId) {
        diff.companyId = {
          before: existing.companyId,
          after: updated.companyId,
        };
      }
      if (existing.primaryContactId !== updated.primaryContactId) {
        diff.primaryContactId = {
          before: existing.primaryContactId,
          after: updated.primaryContactId,
        };
      }
      if (existing.position !== updated.position) {
        diff.position = { before: existing.position, after: updated.position };
      }
      if (existing.expectedCloseDate !== updated.expectedCloseDate) {
        diff.expectedCloseDate = {
          before: existing.expectedCloseDate,
          after: updated.expectedCloseDate,
        };
      }
      if (
        (existing.snoozedUntil?.getTime() ?? null) !==
        (updated.snoozedUntil?.getTime() ?? null)
      ) {
        diff.snoozedUntil = {
          before: existing.snoozedUntil ? existing.snoozedUntil.toISOString() : null,
          after: updated.snoozedUntil ? updated.snoozedUntil.toISOString() : null,
        };
      }
      if (existing.ownerUserId !== updated.ownerUserId) {
        diff.ownerUserId = {
          before: existing.ownerUserId,
          after: updated.ownerUserId,
        };
      }
      if (existing.teamId !== updated.teamId) {
        diff.teamId = { before: existing.teamId, after: updated.teamId };
      }
      if (existing.lostReason !== updated.lostReason) {
        diff.lostReasonUpdated = true;
      }
      if (mergedCustomFields !== undefined) {
        diff.customFieldKeysUpdated = Object.keys(input.customFields ?? {});
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "deal.updated",
        entityType: "deal",
        entityId: updated.id,
        diffSummary: diff,
        correlationId,
        meta,
      });
    });

    const loaded = await findDealWithDetailsById(db, actor, dealId);
    if (!loaded) {
      throw notFound("Deal not found", "DEAL_NOT_FOUND");
    }
    return toDealDto(loaded, Date.now());
  } catch (err) {
    if (isUniqueConstraintError(err, "deals_tenant_external_uidx")) {
      throw conflict(
        "A deal with this external source and ID already exists",
        "EXTERNAL_ID_CONFLICT",
      );
    }
    throw err;
  }
}

export async function moveDeal(
  actor: TenantActor,
  dealId: string,
  input: MoveDealInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<DealDto> {
  assertUuidOrNotFound(dealId, "Deal not found", "DEAL_NOT_FOUND");

  await db.transaction(async (tx) => {
    const existing = await findRawDealById(tx, actor, dealId);
    if (!existing) {
      throw notFound("Deal not found", "DEAL_NOT_FOUND");
    }

    // Must belong to same tenant AND same pipeline!
    const targetStage = await findStageInPipeline(
      tx,
      actor.tenantId,
      existing.pipelineId,
      input.stageId,
    );
    if (!targetStage) {
      throw badRequest(
        "Target stage does not belong to this deal's pipeline",
        "INVALID_STAGE_FOR_PIPELINE",
      );
    }

    const stageChanged = targetStage.id !== existing.stageId;
    const nextStatus = deriveStatusFromStage(targetStage);
    const now = new Date();
    const nextStageEnteredAt = stageChanged ? now : existing.stageEnteredAt;

    let nextClosedAt: Date | null;
    if (nextStatus === "open") {
      nextClosedAt = null;
    } else if (existing.status === nextStatus && existing.closedAt) {
      nextClosedAt = existing.closedAt;
    } else {
      nextClosedAt = now;
    }

    if (targetStage.isWon && existing.valueCents <= 0) {
      throw badRequest(
        "Closing a deal as Won requires a value greater than 0",
        "CLOSE_WON_REQUIRES_VALUE",
      );
    }

    const nextLostReason =
      nextStatus === "lost"
        ? input.lostReason !== undefined
          ? input.lostReason
          : existing.lostReason
        : null;

    if (targetStage.isLost && !nextLostReason?.trim()) {
      throw badRequest(
        "Closing a deal as Lost requires a lost reason",
        "CLOSE_LOST_REQUIRES_REASON",
      );
    }

    const nextPosition =
      input.position ??
      (stageChanged
        ? await getNextStagePosition(
            tx,
            actor.tenantId,
            existing.pipelineId,
            targetStage.id,
          )
        : existing.position);

    const updated = await updateDealRow(tx, actor.tenantId, existing.id, {
      stageId: targetStage.id,
      status: nextStatus,
      position: nextPosition,
      stageEnteredAt: nextStageEnteredAt,
      closedAt: nextClosedAt,
      lostReason: nextLostReason,
    });
    if (!updated) {
      throw notFound("Deal not found", "DEAL_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "deal.stage_moved",
      entityType: "deal",
      entityId: updated.id,
      diffSummary: {
        pipelineId: updated.pipelineId,
        fromStageId: existing.stageId,
        toStageId: updated.stageId,
        fromStatus: existing.status,
        toStatus: updated.status,
        position: { before: existing.position, after: updated.position },
        stageChanged,
        ...(existing.lostReason !== updated.lostReason
          ? { lostReasonUpdated: true }
          : {}),
      },
      correlationId,
      meta,
    });
  });

  const loaded = await findDealWithDetailsById(db, actor, dealId);
  if (!loaded) {
    throw notFound("Deal not found", "DEAL_NOT_FOUND");
  }
  return toDealDto(loaded, Date.now());
}

export async function softDeleteDeal(
  actor: TenantActor,
  dealId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<{ id: string; deletedAt: string }> {
  assertUuidOrNotFound(dealId, "Deal not found", "DEAL_NOT_FOUND");

  return db.transaction(async (tx) => {
    const existing = await findRawDealById(tx, actor, dealId);
    if (!existing) {
      throw notFound("Deal not found", "DEAL_NOT_FOUND");
    }

    const now = new Date();
    const updated = await updateDealRow(tx, actor.tenantId, existing.id, {
      deletedAt: now,
      deletedByUserId: actor.userId,
    });
    if (!updated || !updated.deletedAt) {
      throw notFound("Deal not found", "DEAL_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "deal.deleted",
      entityType: "deal",
      entityId: updated.id,
      diffSummary: {
        pipelineId: updated.pipelineId,
        stageId: updated.stageId,
        status: updated.status,
      },
      correlationId,
      meta,
    });

    return { id: updated.id, deletedAt: updated.deletedAt.toISOString() };
  });
}

export async function restoreDeal(
  actor: TenantActor,
  dealId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<DealDto> {
  if (actor.role !== "OWNER" && actor.role !== "ADMIN") {
    throw forbidden(
      "Only workspace owners and admins can restore deleted deals",
      "RESTORE_FORBIDDEN",
    );
  }
  assertUuidOrNotFound(dealId, "Deal not found", "DEAL_NOT_FOUND");

  await db.transaction(async (tx) => {
    const existing = await findRawDealById(tx, actor, dealId, {
      includeDeleted: true,
    });
    if (!existing) {
      throw notFound("Deal not found", "DEAL_NOT_FOUND");
    }
    if (!existing.deletedAt) {
      throw conflict("Deal is not deleted", "DEAL_NOT_DELETED");
    }

    const updated = await updateDealRow(tx, actor.tenantId, existing.id, {
      deletedAt: null,
      deletedByUserId: null,
    });
    if (!updated) {
      throw notFound("Deal not found", "DEAL_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "deal.restored",
      entityType: "deal",
      entityId: updated.id,
      diffSummary: {
        pipelineId: updated.pipelineId,
        stageId: updated.stageId,
        status: updated.status,
      },
      correlationId,
      meta,
    });
  });

  const loaded = await findDealWithDetailsById(db, actor, dealId);
  if (!loaded) {
    throw notFound("Deal not found", "DEAL_NOT_FOUND");
  }
  return toDealDto(loaded, Date.now());
}
