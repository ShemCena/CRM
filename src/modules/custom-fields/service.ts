import { z } from "zod";
import { getDb, type Database } from "@/db";
import type { CustomFieldEntity } from "@/db/schema";
import { isUniqueConstraintError, mapDbError } from "@/lib/db-errors";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { buildDiffSummary } from "@/modules/audit/redactor";
import {
  recordAuditEvent,
  type RequestAuditMeta,
} from "@/modules/audit/service";
import type { TenantActor } from "@/modules/auth-rbac/guards";
import {
  toCustomFieldDefinitionDto,
  type CreateCustomFieldInput,
  type CustomFieldDefinitionDto,
  type ListCustomFieldsQuery,
  type UpdateCustomFieldInput,
} from "./dto";
import {
  archiveCustomFieldDefinitionRow,
  countActiveCustomFieldDefinitions,
  countCustomFieldUsage,
  findCustomFieldDefinitionById,
  insertCustomFieldDefinition,
  listCustomFieldDefinitions,
  updateCustomFieldDefinitionRow,
} from "./repository";
import {
  MAX_ACTIVE_CUSTOM_FIELDS,
  validateCustomFieldDefaultValue,
} from "./validator";

const uuidSchema = z.uuid();

const CUSTOM_FIELD_AUDIT_FIELDS = [
  "label",
  "description",
  "isRequired",
  "options",
  "defaultValue",
  "sortOrder",
] as const;

export async function listCustomFields(
  actor: TenantActor,
  query: ListCustomFieldsQuery,
  db: Database = getDb(),
): Promise<CustomFieldDefinitionDto[]> {
  const rows = await listCustomFieldDefinitions(db, {
    tenantId: actor.tenantId,
    entityType: query.entityType,
    includeArchived: query.includeArchived,
  });
  if (rows.length === 0) {
    return [];
  }
  const usageMap = await countCustomFieldUsage(
    db,
    actor.tenantId,
    rows.map((row) => row.entityType),
  );
  return rows.map((row) =>
    toCustomFieldDefinitionDto(
      row,
      usageMap.get(`${row.entityType}:${row.fieldKey}`) ?? 0,
    ),
  );
}

export async function createCustomField(
  actor: TenantActor,
  input: CreateCustomFieldInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<CustomFieldDefinitionDto> {
  const validatedDefault = validateCustomFieldDefaultValue(
    {
      fieldType: input.fieldType,
      isRequired: input.isRequired,
      options: input.options,
    },
    input.defaultValue,
  );

  try {
    const created = await db.transaction(async (tx) => {
      const activeCount = await countActiveCustomFieldDefinitions(
        tx,
        actor.tenantId,
        input.entityType,
      );
      if (activeCount >= MAX_ACTIVE_CUSTOM_FIELDS) {
        throw conflict(
          `Maximum of ${MAX_ACTIVE_CUSTOM_FIELDS} active custom fields per entity reached`,
          "LIMIT_EXCEEDED",
        );
      }

      const row = await insertCustomFieldDefinition(tx, {
        tenantId: actor.tenantId,
        entityType: input.entityType,
        fieldKey: input.fieldKey,
        label: input.label,
        description: input.description,
        fieldType: input.fieldType,
        isRequired: input.isRequired,
        options: input.options,
        defaultValue: validatedDefault,
        sortOrder: input.sortOrder,
        createdByUserId: actor.userId,
      });

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "custom_field.created",
        entityType: "custom_field_definition",
        entityId: row.id,
        diffSummary: buildDiffSummary(null, {
          entityType: row.entityType,
          fieldKey: row.fieldKey,
          label: row.label,
          fieldType: row.fieldType,
          isRequired: row.isRequired,
          sortOrder: row.sortOrder,
        }, ["entityType", "fieldKey", "label", "fieldType", "isRequired", "sortOrder"]),
        correlationId,
        meta,
      });

      return row;
    });

    return toCustomFieldDefinitionDto(created);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw conflict(
        `A custom field with key "${input.fieldKey}" already exists for ${input.entityType}`,
        "CUSTOM_FIELD_KEY_EXISTS",
      );
    }
    const mapped = mapDbError(err);
    if (mapped) throw mapped;
    throw err;
  }
}

export async function updateCustomField(
  actor: TenantActor,
  fieldId: string,
  input: UpdateCustomFieldInput,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<CustomFieldDefinitionDto> {
  if (!uuidSchema.safeParse(fieldId).success) {
    throw notFound("Custom field not found", "CUSTOM_FIELD_NOT_FOUND");
  }

  try {
    const updated = await db.transaction(async (tx) => {
      const existing = await findCustomFieldDefinitionById(
        tx,
        actor.tenantId,
        fieldId,
      );
      if (!existing || existing.archivedAt !== null) {
        throw notFound("Custom field not found", "CUSTOM_FIELD_NOT_FOUND");
      }

      const isChoice =
        existing.fieldType === "select" || existing.fieldType === "multiselect";
      if (input.options !== undefined) {
        if (isChoice && input.options.length === 0) {
          throw badRequest(
            "Select and multiselect fields require at least one option",
            "VALIDATION_ERROR",
            { options: ["At least one option is required"] },
          );
        }
        if (!isChoice && input.options.length > 0) {
          throw badRequest(
            "Options are only allowed for select and multiselect fields",
            "VALIDATION_ERROR",
            { options: ["Options are not allowed for this field type"] },
          );
        }
      }

      const effectiveOptions = input.options ?? existing.options;
      const effectiveRequired = input.isRequired ?? existing.isRequired;

      let validatedDefault: unknown | undefined;
      if (input.defaultValue !== undefined) {
        validatedDefault = validateCustomFieldDefaultValue(
          {
            fieldType: existing.fieldType,
            isRequired: effectiveRequired,
            options: effectiveOptions,
          },
          input.defaultValue,
        );
      }

      const patch: Parameters<typeof updateCustomFieldDefinitionRow>[3] = {};
      if (input.label !== undefined) patch.label = input.label;
      if (input.description !== undefined) patch.description = input.description;
      if (input.isRequired !== undefined) patch.isRequired = input.isRequired;
      if (input.options !== undefined) patch.options = input.options;
      if (validatedDefault !== undefined) patch.defaultValue = validatedDefault;
      if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;

      const row = await updateCustomFieldDefinitionRow(
        tx,
        actor.tenantId,
        fieldId,
        patch,
      );
      if (!row) {
        throw notFound("Custom field not found", "CUSTOM_FIELD_NOT_FOUND");
      }

      await recordAuditEvent(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorTeamId: actor.teamId,
        action: "custom_field.updated",
        entityType: "custom_field_definition",
        entityId: row.id,
        diffSummary: buildDiffSummary(
          existing as unknown as Record<string, unknown>,
          row as unknown as Record<string, unknown>,
          CUSTOM_FIELD_AUDIT_FIELDS as unknown as readonly string[],
        ),
        correlationId,
        meta,
      });

      return row;
    });

    return toCustomFieldDefinitionDto(updated);
  } catch (err) {
    const mapped = mapDbError(err);
    if (mapped) throw mapped;
    throw err;
  }
}

export async function archiveCustomField(
  actor: TenantActor,
  fieldId: string,
  correlationId: string,
  meta?: RequestAuditMeta,
  db: Database = getDb(),
): Promise<CustomFieldDefinitionDto> {
  if (!uuidSchema.safeParse(fieldId).success) {
    throw notFound("Custom field not found", "CUSTOM_FIELD_NOT_FOUND");
  }

  const archived = await db.transaction(async (tx) => {
    const existing = await findCustomFieldDefinitionById(
      tx,
      actor.tenantId,
      fieldId,
    );
    if (!existing || existing.archivedAt !== null) {
      throw notFound("Custom field not found", "CUSTOM_FIELD_NOT_FOUND");
    }

    const row = await archiveCustomFieldDefinitionRow(
      tx,
      actor.tenantId,
      fieldId,
    );
    if (!row) {
      throw notFound("Custom field not found", "CUSTOM_FIELD_NOT_FOUND");
    }

    await recordAuditEvent(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actorTeamId: actor.teamId,
      action: "custom_field.archived",
      entityType: "custom_field_definition",
      entityId: row.id,
      diffSummary: {
        entityType: row.entityType,
        fieldKey: row.fieldKey,
        archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      },
      correlationId,
      meta,
    });

    return row;
  });

  return toCustomFieldDefinitionDto(archived);
}

export async function getActiveDefinitionsForEntity(
  db: Parameters<typeof listCustomFieldDefinitions>[0],
  tenantId: string,
  entityType: CustomFieldEntity,
) {
  return listCustomFieldDefinitions(db, {
    tenantId,
    entityType,
    includeArchived: false,
  });
}
