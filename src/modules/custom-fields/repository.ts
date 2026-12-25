import { and, asc, count, eq, isNull, sql, type SQL } from "drizzle-orm";
import {
  companies,
  contacts,
  customFieldDefinitions,
  deals,
  leads,
  type CustomFieldDefinitionRow,
  type CustomFieldEntity,
  type CustomFieldOption,
  type CustomFieldType,
} from "@/db/schema";
import type { DbExecutor } from "@/modules/audit/repository";

export async function listCustomFieldDefinitions(
  executor: DbExecutor,
  params: {
    tenantId: string;
    entityType?: CustomFieldEntity;
    includeArchived?: boolean;
  },
): Promise<CustomFieldDefinitionRow[]> {
  const conditions: SQL[] = [
    eq(customFieldDefinitions.tenantId, params.tenantId),
  ];
  if (params.entityType) {
    conditions.push(eq(customFieldDefinitions.entityType, params.entityType));
  }
  if (!params.includeArchived) {
    conditions.push(isNull(customFieldDefinitions.archivedAt));
  }

  return executor
    .select()
    .from(customFieldDefinitions)
    .where(and(...conditions))
    .orderBy(
      asc(customFieldDefinitions.sortOrder),
      asc(customFieldDefinitions.id),
    );
}

export async function findCustomFieldDefinitionById(
  executor: DbExecutor,
  tenantId: string,
  fieldId: string,
): Promise<CustomFieldDefinitionRow | null> {
  const [row] = await executor
    .select()
    .from(customFieldDefinitions)
    .where(
      and(
        eq(customFieldDefinitions.tenantId, tenantId),
        eq(customFieldDefinitions.id, fieldId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function countActiveCustomFieldDefinitions(
  executor: DbExecutor,
  tenantId: string,
  entityType: CustomFieldEntity,
): Promise<number> {
  const [row] = await executor
    .select({ value: count() })
    .from(customFieldDefinitions)
    .where(
      and(
        eq(customFieldDefinitions.tenantId, tenantId),
        eq(customFieldDefinitions.entityType, entityType),
        isNull(customFieldDefinitions.archivedAt),
      ),
    );
  return Number(row?.value ?? 0);
}

export async function insertCustomFieldDefinition(
  executor: DbExecutor,
  values: {
    tenantId: string;
    entityType: CustomFieldEntity;
    fieldKey: string;
    label: string;
    description: string;
    fieldType: CustomFieldType;
    isRequired: boolean;
    options: CustomFieldOption[];
    defaultValue: unknown;
    sortOrder: number;
    createdByUserId: string;
  },
): Promise<CustomFieldDefinitionRow> {
  const [row] = await executor
    .insert(customFieldDefinitions)
    .values({
      tenantId: values.tenantId,
      entityType: values.entityType,
      fieldKey: values.fieldKey,
      label: values.label,
      description: values.description,
      fieldType: values.fieldType,
      isRequired: values.isRequired,
      options: values.options,
      defaultValue: values.defaultValue,
      sortOrder: values.sortOrder,
      createdByUserId: values.createdByUserId,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert custom field definition");
  }
  return row;
}

export async function updateCustomFieldDefinitionRow(
  executor: DbExecutor,
  tenantId: string,
  fieldId: string,
  patch: Partial<{
    label: string;
    description: string;
    isRequired: boolean;
    options: CustomFieldOption[];
    defaultValue: unknown;
    sortOrder: number;
  }>,
): Promise<CustomFieldDefinitionRow | null> {
  const [row] = await executor
    .update(customFieldDefinitions)
    .set({
      ...patch,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(customFieldDefinitions.tenantId, tenantId),
        eq(customFieldDefinitions.id, fieldId),
        isNull(customFieldDefinitions.archivedAt),
      ),
    )
    .returning();
  return row ?? null;
}

export async function countCustomFieldUsage(
  executor: DbExecutor,
  tenantId: string,
  entityTypes: readonly CustomFieldEntity[],
): Promise<Map<string, number>> {
  const uniqueTypes = [...new Set(entityTypes)];
  const usageMap = new Map<string, number>();

  await Promise.all(
    uniqueTypes.map(async (entityType) => {
      const table =
        entityType === "company"
          ? companies
          : entityType === "contact"
            ? contacts
            : entityType === "lead"
              ? leads
              : deals;

      const rows = await executor
        .select({
          fieldKey: sql<string>`j.key`,
          total: sql<number>`count(*)`,
        })
        .from(sql`${table}, json_each(${table.customFields}) j`)
        .where(and(eq(table.tenantId, tenantId), isNull(table.deletedAt)))
        .groupBy(sql`j.key`);

      for (const row of rows) {
        usageMap.set(`${entityType}:${row.fieldKey}`, Number(row.total ?? 0));
      }
    }),
  );

  return usageMap;
}

export async function archiveCustomFieldDefinitionRow(
  executor: DbExecutor,
  tenantId: string,
  fieldId: string,
): Promise<CustomFieldDefinitionRow | null> {
  const [row] = await executor
    .update(customFieldDefinitions)
    .set({
      archivedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
      updatedAt: sql`(cast(unixepoch('subsecond') * 1000 as integer))`,
    })
    .where(
      and(
        eq(customFieldDefinitions.tenantId, tenantId),
        eq(customFieldDefinitions.id, fieldId),
        isNull(customFieldDefinitions.archivedAt),
      ),
    )
    .returning();
  return row ?? null;
}
