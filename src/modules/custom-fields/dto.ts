import { z } from "zod";
import {
  customFieldEntityValues,
  customFieldTypeValues,
  type CustomFieldDefinitionRow,
  type CustomFieldEntity,
  type CustomFieldOption,
  type CustomFieldType,
} from "@/db/schema";

const FIELD_KEY_RE = /^[a-z][a-z0-9_]{1,62}$/;
const OPTION_VALUE_RE = /^[a-z0-9_-]{1,64}$/;
const OPTION_COLOR_RE = /^[a-z]{3,16}$/;

const hasAtLeastOneField = (value: Record<string, unknown>): boolean =>
  Object.values(value).some((entry) => entry !== undefined);

function parseBooleanQueryParam(value: unknown): unknown {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return value;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return value;
}

export const customFieldKeySchema = z
  .string()
  .trim()
  .regex(
    FIELD_KEY_RE,
    "Field key must start with a lowercase letter and contain only lowercase letters, numbers, or underscores (2-63 chars)",
  );

export const customFieldOptionSchema = z.strictObject({
  value: z
    .string()
    .trim()
    .regex(
      OPTION_VALUE_RE,
      "Option value must contain only lowercase letters, numbers, hyphens, or underscores (1-64 chars)",
    ),
  label: z.string().trim().min(1).max(80),
  color: z
    .string()
    .trim()
    .regex(OPTION_COLOR_RE, "Option color must be 3-16 lowercase letters")
    .optional(),
});

function validateOptionsUniqueValues(
  options: readonly CustomFieldOption[],
  ctx: z.RefinementCtx,
  path: (string | number)[],
): void {
  const seen = new Set<string>();
  for (let i = 0; i < options.length; i += 1) {
    const opt = options[i];
    if (!opt) continue;
    if (seen.has(opt.value)) {
      ctx.addIssue({
        code: "custom",
        message: `Duplicate option value: ${opt.value}`,
        path: [...path, i, "value"],
      });
    }
    seen.add(opt.value);
  }
}

export const createCustomFieldSchema = z
  .strictObject({
    entityType: z.enum(customFieldEntityValues),
    fieldKey: customFieldKeySchema,
    label: z.string().trim().min(1).max(80),
    description: z.string().trim().max(240).optional().default(""),
    fieldType: z.enum(customFieldTypeValues),
    isRequired: z.boolean().optional().default(false),
    options: z.array(customFieldOptionSchema).max(100).optional().default([]),
    defaultValue: z.unknown().optional(),
    sortOrder: z.number().int().min(0).max(9999).optional().default(0),
  })
  .superRefine((data, ctx) => {
    const isChoice =
      data.fieldType === "select" || data.fieldType === "multiselect";
    if (isChoice) {
      if (data.options.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "Select and multiselect fields require at least one option",
          path: ["options"],
        });
      }
      validateOptionsUniqueValues(data.options, ctx, ["options"]);
    } else if (data.options.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: "Options are only allowed for select and multiselect fields",
        path: ["options"],
      });
    }
  });

export const updateCustomFieldSchema = z
  .strictObject({
    label: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(240).optional(),
    isRequired: z.boolean().optional(),
    options: z.array(customFieldOptionSchema).max(100).optional(),
    defaultValue: z.unknown().nullable().optional(),
    sortOrder: z.number().int().min(0).max(9999).optional(),
  })
  .refine(hasAtLeastOneField, {
    message: "At least one field must be provided",
  })
  .superRefine((data, ctx) => {
    if (data.options !== undefined) {
      validateOptionsUniqueValues(data.options, ctx, ["options"]);
    }
  });

export const listCustomFieldsQuerySchema = z.strictObject({
  entityType: z.enum(customFieldEntityValues).optional(),
  includeArchived: z
    .preprocess(parseBooleanQueryParam, z.boolean())
    .optional()
    .default(false),
});

export type CreateCustomFieldInput = z.infer<typeof createCustomFieldSchema>;
export type UpdateCustomFieldInput = z.infer<typeof updateCustomFieldSchema>;
export type ListCustomFieldsQuery = z.infer<typeof listCustomFieldsQuerySchema>;

export interface CustomFieldDefinitionDto {
  id: string;
  entityType: CustomFieldEntity;
  fieldKey: string;
  label: string;
  description: string;
  fieldType: CustomFieldType;
  isRequired: boolean;
  options: CustomFieldOption[];
  defaultValue: unknown;
  sortOrder: number;
  usageCount: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toCustomFieldDefinitionDto(
  row: CustomFieldDefinitionRow,
  usageCount = 0,
): CustomFieldDefinitionDto {
  return {
    id: row.id,
    entityType: row.entityType,
    fieldKey: row.fieldKey,
    label: row.label,
    description: row.description,
    fieldType: row.fieldType,
    isRequired: row.isRequired,
    options: Array.isArray(row.options) ? row.options : [],
    defaultValue: row.defaultValue ?? null,
    sortOrder: row.sortOrder,
    usageCount,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
