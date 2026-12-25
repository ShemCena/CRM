import { z } from "zod";
import { getDb, type Database } from "@/db";
import type { PipelineRow, PipelineStageRow } from "@/db/schema";
import { isForeignKeyConstraintError, isUniqueConstraintError } from "@/lib/db-errors";
import { conflict, notFound } from "@/lib/errors";
import {
  recordAuditEvent,
  type RequestAuditMeta,
} from "@/modules/audit/service";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import type {
  CreatePipelineInput,
  PipelineDto,
  PipelineStageDto,
  UpdatePipelineInput,
} from "./dto";
import {
  clearDefaultPipeline,
  countDealsInStage,
  deletePipelineStage,
  findPipelineById,
  getTenantDefaultCurrency,
  insertPipeline,
  insertPipelineStage,
  listPipelines,
  listStagesByPipelineIds,
  listStagesForPipeline,
  updatePipelineRow,
  updatePipelineStage,
} from "./repository";

const uuidSchema = z.uuid();

function assertUuidOrNotFound(value: string, message: string, code: string): void {
  if (!uuidSchema.safeParse(value).success) {
    throw notFound(message, code);
  }
}

function toStageDto(row: PipelineStageRow): PipelineStageDto {
  return {
    id: row.id,
    pipelineId: row.pipelineId,
    name: row.name,
    sortOrder: row.sortOrder,
    probability: row.probability,
    isWon: row.isWon,
    isLost: row.isLost,
    color: row.color,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPipelineDto(
  row: PipelineRow,
  stages: readonly PipelineStageRow[],
): PipelineDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isDefault: row.isDefault,
    currency: row.currency.trim(),
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    stages: stages.map(toStageDto),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listWorkspacePipelines(
  actor: TenantActor,
  options?: { includeArchived?: boolean },
  db: Database = getDb(),
): Promise<PipelineDto[]> {
  const rows = await listPipelines(
    db,
    actor.tenantId,
    options?.includeArchived ?? false,
  );
  const stageRows = await listStagesByPipelineIds(
    db,
    actor.tenantId,
    rows.map((r) => r.id),
  );
  const stagesByPipeline = new Map<string, PipelineStageRow[]>();
  for (const stage of stageRows) {
    const bucket = stagesByPipeline.get(stage.pipelineId) ?? [];
    bucket.push(stage);
    stagesByPipeline.set(stage.pipelineId, bucket);
  }
  return rows.map((row) => toPipelineDto(row, stagesByPipeline.get(row.id) ?? []));
}

export async function getWorkspacePipeline(
  actor: TenantActor,
  pipelineId: string,
  db: Database = getDb(),
): Promise<PipelineDto> {
  assertUuidOrNotFound(pipelineId, "Pipeline not found", "PIPELINE_NOT_FOUND");
  const row = await findPipelineById(db, actor.tenantId, pipelineId);
  if (!row) {
    throw notFound("Pipeline not found", "PIPELINE_NOT_FOUND");
  }
  const stages = await listStagesForPipeline(db, actor.tenantId, row.id);
  return toPipelineDto(row, stages);
}

export async function createPipeline(
  actor: TenantActor,
  input: CreatePipelineInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<PipelineDto> {
  try {
    return await db.transaction(async (tx) => {
      const currency =
        input.currency ?? (await getTenantDefaultCurrency(tx, actor.tenantId));

      if (input.isDefault) {
        await clearDefaultPipeline(tx, actor.tenantId);
      }

      const pipeline = await insertPipeline(tx, {
        tenantId: actor.tenantId,
        name: input.name,
        description: input.description,
        isDefault: input.isDefault,
        currency,
        createdByUserId: actor.userId,
      });

      const createdStages: PipelineStageRow[] = [];
      for (let i = 0; i < input.stages.length; i += 1) {
        const s = input.stages[i]!;
        const stage = await insertPipelineStage(tx, {
          tenantId: actor.tenantId,
          pipelineId: pipeline.id,
          name: s.name,
          sortOrder: s.sortOrder ?? i,
          probability: s.probability,
          isWon: s.isWon,
          isLost: s.isLost,
          color: s.color,
        });
        createdStages.push(stage);

        await recordAuditEvent(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorTeamId: actor.teamId,
          action: "pipeline_stage.created",
          entityType: "pipeline_stage",
          entityId: stage.id,
          diffSummary: {
            pipelineId: pipeline.id,
            name: stage.name,
            sortOrder: stage.sortOrder,
            probability: stage.probability,
            isWon: stage.isWon,
            isLost: stage.isLost,
          },
          correlationId,
          meta,
        });
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "pipeline.created",
        entityType: "pipeline",
        entityId: pipeline.id,
        diffSummary: {
          name: pipeline.name,
          currency: pipeline.currency,
          isDefault: pipeline.isDefault,
          stageCount: createdStages.length,
        },
        correlationId,
        meta,
      });

      createdStages.sort(
        (a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id),
      );
      return toPipelineDto(pipeline, createdStages);
    });
  } catch (err) {
    if (isUniqueConstraintError(err, "pipelines_tenant_lower_name_uidx")) {
      throw conflict("A pipeline with this name already exists", "PIPELINE_NAME_CONFLICT");
    }
    if (isUniqueConstraintError(err, "pipeline_stages_tenant_pipeline_lower_name_uidx")) {
      throw conflict("Duplicate stage name in pipeline", "STAGE_NAME_CONFLICT");
    }
    if (isUniqueConstraintError(err, "pipelines_tenant_default_uidx")) {
      throw conflict("Another default pipeline is already active", "DEFAULT_PIPELINE_CONFLICT");
    }
    throw err;
  }
}

export async function updatePipeline(
  actor: TenantActor,
  pipelineId: string,
  input: UpdatePipelineInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<PipelineDto> {
  assertUuidOrNotFound(pipelineId, "Pipeline not found", "PIPELINE_NOT_FOUND");

  try {
    return await db.transaction(async (tx) => {
      const existing = await findPipelineById(tx, actor.tenantId, pipelineId);
      if (!existing) {
        throw notFound("Pipeline not found", "PIPELINE_NOT_FOUND");
      }

      const nextArchivedAt =
        input.archived === undefined
          ? existing.archivedAt
          : input.archived
            ? existing.archivedAt ?? new Date()
            : null;
      const nextIsDefault =
        input.archived === true
          ? false
          : (input.isDefault ?? existing.isDefault);

      if (nextIsDefault && !nextArchivedAt) {
        await clearDefaultPipeline(tx, actor.tenantId, existing.id);
      }

      const updated = await updatePipelineRow(tx, actor.tenantId, existing.id, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        isDefault: nextIsDefault,
        archivedAt: nextArchivedAt,
      });
      if (!updated) {
        throw notFound("Pipeline not found", "PIPELINE_NOT_FOUND");
      }

      let finalStages: PipelineStageRow[];
      if (input.stages) {
        const existingStages = await listStagesForPipeline(
          tx,
          actor.tenantId,
          existing.id,
        );
        const existingById = new Map(existingStages.map((s) => [s.id, s]));
        const retainedIds = new Set<string>();

        for (const s of input.stages) {
          if (s.id) {
            if (!existingById.has(s.id)) {
              throw notFound("Pipeline stage not found", "STAGE_NOT_FOUND");
            }
            retainedIds.add(s.id);
          }
        }

        const removedStages = existingStages.filter((s) => !retainedIds.has(s.id));
        for (const stage of removedStages) {
          const dealCount = await countDealsInStage(
            tx,
            actor.tenantId,
            existing.id,
            stage.id,
          );
          if (dealCount > 0) {
            throw conflict(
              `Cannot remove stage "${stage.name}" while ${dealCount} deal(s) reference it`,
              "STAGE_IN_USE",
            );
          }
          await deletePipelineStage(tx, actor.tenantId, existing.id, stage.id);
          await recordAuditEvent(tx, {
            tenantId: actor.tenantId,
            actorUserId: actor.userId,
            actorRole: actor.role,
            actorTeamId: actor.teamId,
            action: "pipeline_stage.deleted",
            entityType: "pipeline_stage",
            entityId: stage.id,
            diffSummary: {
              pipelineId: existing.id,
              name: stage.name,
            },
            correlationId,
            meta,
          });
        }

        // Rename/reorder existing stages to temporary unique names first? Only
        // necessary if two stages swap names; simple in-place update works for
        // non-swapping updates, and unique conflicts bubble as 409.
        const stageResults: PipelineStageRow[] = [];
        for (let i = 0; i < input.stages.length; i += 1) {
          const s = input.stages[i]!;
          const sortOrder = s.sortOrder ?? i;
          if (s.id) {
            const prev = existingById.get(s.id)!;
            const saved = await updatePipelineStage(
              tx,
              actor.tenantId,
              existing.id,
              s.id,
              {
                name: s.name,
                sortOrder,
                probability: s.probability,
                isWon: s.isWon,
                isLost: s.isLost,
                color: s.color,
              },
            );
            if (!saved) {
              throw notFound("Pipeline stage not found", "STAGE_NOT_FOUND");
            }
            stageResults.push(saved);

            const changed =
              prev.name !== saved.name ||
              prev.sortOrder !== saved.sortOrder ||
              prev.probability !== saved.probability ||
              prev.isWon !== saved.isWon ||
              prev.isLost !== saved.isLost ||
              prev.color !== saved.color;
            if (changed) {
              await recordAuditEvent(tx, {
                tenantId: actor.tenantId,
                actorUserId: actor.userId,
                actorRole: actor.role,
                actorTeamId: actor.teamId,
                action: "pipeline_stage.updated",
                entityType: "pipeline_stage",
                entityId: saved.id,
                diffSummary: {
                  pipelineId: existing.id,
                  name: { before: prev.name, after: saved.name },
                  sortOrder: { before: prev.sortOrder, after: saved.sortOrder },
                  probability: {
                    before: prev.probability,
                    after: saved.probability,
                  },
                  isWon: { before: prev.isWon, after: saved.isWon },
                  isLost: { before: prev.isLost, after: saved.isLost },
                },
                correlationId,
                meta,
              });
            }
          } else {
            const created = await insertPipelineStage(tx, {
              tenantId: actor.tenantId,
              pipelineId: existing.id,
              name: s.name,
              sortOrder,
              probability: s.probability,
              isWon: s.isWon,
              isLost: s.isLost,
              color: s.color,
            });
            stageResults.push(created);

            await recordAuditEvent(tx, {
              tenantId: actor.tenantId,
              actorUserId: actor.userId,
              actorRole: actor.role,
              actorTeamId: actor.teamId,
              action: "pipeline_stage.created",
              entityType: "pipeline_stage",
              entityId: created.id,
              diffSummary: {
                pipelineId: existing.id,
                name: created.name,
                sortOrder: created.sortOrder,
                probability: created.probability,
                isWon: created.isWon,
                isLost: created.isLost,
              },
              correlationId,
              meta,
            });
          }
        }
        finalStages = stageResults.sort(
          (a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id),
        );
      } else {
        finalStages = await listStagesForPipeline(
          tx,
          actor.tenantId,
          existing.id,
        );
      }

      const diff: Record<string, unknown> = {};
      if (existing.name !== updated.name) {
        diff.name = { before: existing.name, after: updated.name };
      }
      if (existing.description !== updated.description) {
        diff.descriptionUpdated = true;
      }
      if (existing.currency !== updated.currency) {
        diff.currency = { before: existing.currency, after: updated.currency };
      }
      if (existing.isDefault !== updated.isDefault) {
        diff.isDefault = {
          before: existing.isDefault,
          after: updated.isDefault,
        };
      }
      if (Boolean(existing.archivedAt) !== Boolean(updated.archivedAt)) {
        diff.archived = {
          before: Boolean(existing.archivedAt),
          after: Boolean(updated.archivedAt),
        };
      }
      if (input.stages) {
        diff.stageCount = finalStages.length;
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "pipeline.updated",
        entityType: "pipeline",
        entityId: updated.id,
        diffSummary: diff,
        correlationId,
        meta,
      });

      return toPipelineDto(updated, finalStages);
    });
  } catch (err) {
    if (isForeignKeyConstraintError(err)) {
      throw conflict("Cannot remove a stage that is referenced by deals", "STAGE_IN_USE");
    }
    if (isUniqueConstraintError(err, "pipelines_tenant_lower_name_uidx")) {
      throw conflict("A pipeline with this name already exists", "PIPELINE_NAME_CONFLICT");
    }
    if (isUniqueConstraintError(err, "pipeline_stages_tenant_pipeline_lower_name_uidx")) {
      throw conflict("Duplicate stage name in pipeline", "STAGE_NAME_CONFLICT");
    }
    if (isUniqueConstraintError(err, "pipelines_tenant_default_uidx")) {
      throw conflict("Another default pipeline is already active", "DEFAULT_PIPELINE_CONFLICT");
    }
    throw err;
  }
}
