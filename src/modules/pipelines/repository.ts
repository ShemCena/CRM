import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  deals,
  pipelines,
  pipelineStages,
  tenants,
  type PipelineRow,
  type PipelineStageRow,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";

export async function getTenantDefaultCurrency(
  executor: DbExecutor,
  tenantId: string,
): Promise<string> {
  const [row] = await executor
    .select({ defaultCurrency: tenants.defaultCurrency })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return row?.defaultCurrency?.trim().toUpperCase() || "USD";
}

export async function listPipelines(
  executor: DbExecutor,
  tenantId: string,
  includeArchived = false,
): Promise<PipelineRow[]> {
  const conditions = [eq(pipelines.tenantId, tenantId)];
  if (!includeArchived) {
    conditions.push(isNull(pipelines.archivedAt));
  }
  return executor
    .select()
    .from(pipelines)
    .where(and(...conditions))
    .orderBy(sql`${pipelines.isDefault} DESC`, asc(pipelines.name), asc(pipelines.id));
}

export async function findPipelineById(
  executor: DbExecutor,
  tenantId: string,
  pipelineId: string,
): Promise<PipelineRow | null> {
  const [row] = await executor
    .select()
    .from(pipelines)
    .where(and(eq(pipelines.tenantId, tenantId), eq(pipelines.id, pipelineId)))
    .limit(1);
  return row ?? null;
}

export async function listStagesByPipelineIds(
  executor: DbExecutor,
  tenantId: string,
  pipelineIds: readonly string[],
): Promise<PipelineStageRow[]> {
  if (pipelineIds.length === 0) {
    return [];
  }
  return executor
    .select()
    .from(pipelineStages)
    .where(
      and(
        eq(pipelineStages.tenantId, tenantId),
        inArray(pipelineStages.pipelineId, [...pipelineIds]),
      ),
    )
    .orderBy(
      asc(pipelineStages.pipelineId),
      asc(pipelineStages.sortOrder),
      asc(pipelineStages.id),
    );
}

export async function listStagesForPipeline(
  executor: DbExecutor,
  tenantId: string,
  pipelineId: string,
): Promise<PipelineStageRow[]> {
  return executor
    .select()
    .from(pipelineStages)
    .where(
      and(
        eq(pipelineStages.tenantId, tenantId),
        eq(pipelineStages.pipelineId, pipelineId),
      ),
    )
    .orderBy(asc(pipelineStages.sortOrder), asc(pipelineStages.id));
}

export async function findStageInPipeline(
  executor: DbExecutor,
  tenantId: string,
  pipelineId: string,
  stageId: string,
): Promise<PipelineStageRow | null> {
  const [row] = await executor
    .select()
    .from(pipelineStages)
    .where(
      and(
        eq(pipelineStages.tenantId, tenantId),
        eq(pipelineStages.pipelineId, pipelineId),
        eq(pipelineStages.id, stageId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function clearDefaultPipeline(
  executor: DbExecutor,
  tenantId: string,
  excludePipelineId?: string,
): Promise<void> {
  const conditions = [
    eq(pipelines.tenantId, tenantId),
    eq(pipelines.isDefault, true),
    isNull(pipelines.archivedAt),
  ];
  if (excludePipelineId) {
    conditions.push(ne(pipelines.id, excludePipelineId));
  }
  await executor
    .update(pipelines)
    .set({ isDefault: false, updatedAt: new Date() })
    .where(and(...conditions));
}

export async function insertPipeline(
  executor: DbExecutor,
  input: {
    tenantId: string;
    name: string;
    description: string;
    isDefault: boolean;
    currency: string;
    createdByUserId: string;
  },
): Promise<PipelineRow> {
  const [row] = await executor
    .insert(pipelines)
    .values({
      tenantId: input.tenantId,
      name: input.name,
      description: input.description,
      isDefault: input.isDefault,
      currency: input.currency,
      createdByUserId: input.createdByUserId,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert pipeline");
  }
  return row;
}

export async function updatePipelineRow(
  executor: DbExecutor,
  tenantId: string,
  pipelineId: string,
  patch: {
    name?: string;
    description?: string;
    isDefault?: boolean;
    currency?: string;
    archivedAt?: Date | null;
  },
): Promise<PipelineRow | null> {
  const [row] = await executor
    .update(pipelines)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(pipelines.tenantId, tenantId), eq(pipelines.id, pipelineId)))
    .returning();
  return row ?? null;
}

export async function insertPipelineStage(
  executor: DbExecutor,
  input: {
    tenantId: string;
    pipelineId: string;
    name: string;
    sortOrder: number;
    probability: number;
    isWon: boolean;
    isLost: boolean;
    color: string;
  },
): Promise<PipelineStageRow> {
  const [row] = await executor
    .insert(pipelineStages)
    .values(input)
    .returning();
  if (!row) {
    throw new Error("Failed to insert pipeline stage");
  }
  return row;
}

export async function updatePipelineStage(
  executor: DbExecutor,
  tenantId: string,
  pipelineId: string,
  stageId: string,
  patch: {
    name: string;
    sortOrder: number;
    probability: number;
    isWon: boolean;
    isLost: boolean;
    color: string;
  },
): Promise<PipelineStageRow | null> {
  const [row] = await executor
    .update(pipelineStages)
    .set({ ...patch, updatedAt: new Date() })
    .where(
      and(
        eq(pipelineStages.tenantId, tenantId),
        eq(pipelineStages.pipelineId, pipelineId),
        eq(pipelineStages.id, stageId),
      ),
    )
    .returning();
  return row ?? null;
}

export async function deletePipelineStage(
  executor: DbExecutor,
  tenantId: string,
  pipelineId: string,
  stageId: string,
): Promise<PipelineStageRow | null> {
  const [row] = await executor
    .delete(pipelineStages)
    .where(
      and(
        eq(pipelineStages.tenantId, tenantId),
        eq(pipelineStages.pipelineId, pipelineId),
        eq(pipelineStages.id, stageId),
      ),
    )
    .returning();
  return row ?? null;
}

export async function countDealsInStage(
  executor: DbExecutor,
  tenantId: string,
  pipelineId: string,
  stageId: string,
): Promise<number> {
  const [row] = await executor
    .select({ count: sql<number>`count(*)` })
    .from(deals)
    .where(
      and(
        eq(deals.tenantId, tenantId),
        eq(deals.pipelineId, pipelineId),
        eq(deals.stageId, stageId),
      ),
    );
  return Number(row?.count ?? 0);
}
