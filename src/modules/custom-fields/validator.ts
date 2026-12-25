import { z } from "zod";
import type {
  CustomFieldDefinitionRow,
  CustomFieldOption,
  CustomFieldType,
} from "@/db/schema";
import { badRequest, type FieldErrors } from "@/lib/errors";
import { CURRENCY_CODE_RE, MAX_SAFE_MONEY_CENTS } from "@/lib/money";

export const MAX_ACTIVE_CUSTOM_FIELDS = 50;
const SCHEMA_CACHE_MAX_ENTRIES = 200;

export const currencyCustomFieldValueSchema = z.strictObject({
  amountCents: z
    .number()
    .int("amountCents must be an integer minor unit")
    .min(0)
    .max(MAX_SAFE_MONEY_CENTS),
  currency: z
    .string()
    .regex(CURRENCY_CODE_RE, "Currency must be a 3-letter uppercase ISO code"),
});

export const httpUrlSchema = z
  .url("Must be a valid URL")
  .refine((value) => /^https?:\/\//i.test(value), {
    message: "URL must start with http:// or https://",
  });

export interface CustomFieldSchemaSpec {
  fieldType: CustomFieldType;
  isRequired: boolean;
  options: readonly CustomFieldOption[];
}

export function buildFieldValueSchema(spec: CustomFieldSchemaSpec): z.ZodType {
  switch (spec.fieldType) {
    case "text":
      return spec.isRequired
        ? z.string().trim().min(1, "This field is required").max(1000)
        : z.string().trim().max(1000);
    case "number":
      return z.number().finite("Must be a finite number");
    case "currency":
      return currencyCustomFieldValueSchema;
    case "date":
      return z.iso.date("Must be an ISO date (YYYY-MM-DD)");
    case "boolean":
      return z.boolean();
    case "select": {
      const allowed = new Set(spec.options.map((opt) => opt.value));
      return z.string().refine((val) => allowed.has(val), {
        message: "Value is not an allowed option",
      });
    }
    case "multiselect": {
      const allowed = new Set(spec.options.map((opt) => opt.value));
      return z
        .array(
          z.string().refine((val) => allowed.has(val), {
            message: "Value is not an allowed option",
          }),
        )
        .max(50)
        .transform((values) => Array.from(new Set(values)));
    }
    case "url":
      return httpUrlSchema;
  }
}

export function validateCustomFieldDefaultValue(
  spec: CustomFieldSchemaSpec,
  defaultValue: unknown,
): unknown {
  if (defaultValue === undefined || defaultValue === null) {
    return null;
  }
  const valueSchema = buildFieldValueSchema({
    ...spec,
    isRequired: false,
  });
  const parsed = valueSchema.safeParse(defaultValue);
  if (!parsed.success) {
    const messages = parsed.error.issues.map((issue) => issue.message);
    throw badRequest("Invalid default value for field type", "VALIDATION_ERROR", {
      defaultValue: messages,
    });
  }
  return parsed.data;
}

const schemaCache = new Map<string, z.ZodType<Record<string, unknown>>>();

function buildCacheKey(
  activeDefs: readonly CustomFieldDefinitionRow[],
  mode: "create" | "update",
): string | null {
  const first = activeDefs[0];
  if (!first) {
    return null;
  }
  let maxUpdatedAtMs = 0;
  let fingerprint = "";
  for (const def of activeDefs) {
    const ts = def.updatedAt instanceof Date ? def.updatedAt.getTime() : Number(def.updatedAt);
    if (ts > maxUpdatedAtMs) {
      maxUpdatedAtMs = ts;
    }
    fingerprint += `${def.fieldKey}:${def.fieldType}:${def.isRequired ? 1 : 0}:${ts}:${def.options.map((o) => o.value).join(",")}|`;
  }
  return `${first.tenantId}:${first.entityType}:${maxUpdatedAtMs}:${activeDefs.length}:${mode}:${fingerprint}`;
}

function getCachedSchema(
  key: string,
): z.ZodType<Record<string, unknown>> | undefined {
  const existing = schemaCache.get(key);
  if (!existing) return undefined;
  // Refresh insertion order for LRU eviction.
  schemaCache.delete(key);
  schemaCache.set(key, existing);
  return existing;
}

function setCachedSchema(
  key: string,
  schema: z.ZodType<Record<string, unknown>>,
): void {
  if (schemaCache.has(key)) {
    schemaCache.delete(key);
  } else if (schemaCache.size >= SCHEMA_CACHE_MAX_ENTRIES) {
    const oldestKey = schemaCache.keys().next().value;
    if (oldestKey !== undefined) {
      schemaCache.delete(oldestKey);
    }
  }
  schemaCache.set(key, schema);
}

const emptyCustomFieldsSchema = z.strictObject({});

/**
 * Compiles a strict Zod v4 validator for tenant custom field definitions.
 * Archived definitions are excluded from new writes; bounded LRU cached by
 * tenant, entity, max updatedAt, count, mode, and definition fingerprint.
 */
export function compileCustomFieldsSchema(
  definitions: readonly CustomFieldDefinitionRow[],
  mode: "create" | "update",
): z.ZodType<Record<string, unknown>> {
  const activeDefs = definitions.filter((def) => def.archivedAt === null);
  if (activeDefs.length === 0) {
    return emptyCustomFieldsSchema;
  }

  const cacheKey = buildCacheKey(activeDefs, mode);
  if (cacheKey) {
    const cached = getCachedSchema(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const shape: Record<string, z.ZodType> = {};
  for (const def of activeDefs) {
    const base = buildFieldValueSchema({
      fieldType: def.fieldType,
      isRequired: def.isRequired,
      options: Array.isArray(def.options) ? def.options : [],
    });
    const hasDefault =
      def.defaultValue !== null && def.defaultValue !== undefined;

    if (mode === "create") {
      if (def.isRequired) {
        shape[def.fieldKey] = hasDefault ? base.default(def.defaultValue) : base;
      } else {
        shape[def.fieldKey] = hasDefault
          ? base.nullable().default(def.defaultValue)
          : base.nullable().optional();
      }
    } else if (def.isRequired) {
      shape[def.fieldKey] = base.optional();
    } else {
      shape[def.fieldKey] = base.nullable().optional();
    }
  }

  const compiled = z.strictObject(shape) as unknown as z.ZodType<
    Record<string, unknown>
  >;
  if (cacheKey) {
    setCachedSchema(cacheKey, compiled);
  }
  return compiled;
}

export function clearCustomFieldsSchemaCache(): void {
  schemaCache.clear();
}

export function validateCustomFieldsForWrite(
  definitions: readonly CustomFieldDefinitionRow[],
  mode: "create" | "update",
  input: Record<string, unknown> | undefined,
  existing: Record<string, unknown> = {},
): Record<string, unknown> {
  const schema = compileCustomFieldsSchema(definitions, mode);
  const parsed = schema.safeParse(input ?? {});

  if (!parsed.success) {
    const fieldErrors: FieldErrors = {};
    for (const issue of parsed.error.issues) {
      const pathStr = issue.path.length > 0 ? issue.path.join(".") : "_root";
      const key =
        issue.code === "unrecognized_keys" && "keys" in issue && Array.isArray(issue.keys)
          ? `customFields.${String(issue.keys[0] ?? pathStr)}`
          : `customFields.${pathStr}`;
      const list = fieldErrors[key] ?? [];
      list.push(issue.message);
      fieldErrors[key] = list;
    }
    throw badRequest(
      "Invalid custom field values",
      "VALIDATION_ERROR",
      fieldErrors,
    );
  }

  if (mode === "create") {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(parsed.data)) {
      if (value !== undefined && value !== null) {
        result[key] = value;
      }
    }
    return result;
  }

  // On update, preserve existing values (including archived keys) unless explicitly overwritten or cleared.
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value === undefined) {
      continue;
    }
    if (value === null) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}
