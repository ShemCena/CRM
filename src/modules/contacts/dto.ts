import { z } from "zod";
import {
  contactLifecycleStatusValues,
  type ContactLifecycleStatus,
} from "@/db/schema/enums";
import type { CursorPage } from "@/lib/pagination";

export const MAX_CUSTOM_FIELD_FILTERS = 5;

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

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

export const contactEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Must be a valid email address").max(254));

export const contactLifecycleStatusSchema = z.enum(contactLifecycleStatusValues);

export const createContactSchema = z
  .strictObject({
    companyId: z.uuid().nullable().optional(),
    firstName: z.string().trim().min(1, "First name is required").max(80),
    lastName: z.string().trim().max(80).optional().default(""),
    email: contactEmailSchema.nullable().optional(),
    phone: z.string().trim().min(1).max(40).nullable().optional(),
    jobTitle: z.string().trim().max(120).nullable().optional(),
    lifecycleStatus: contactLifecycleStatusSchema.optional().default("lead"),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: z.uuid().nullable().optional(),
    customFields: z.record(z.string(), z.unknown()).optional(),
    externalSource: z.string().trim().min(1).max(64).nullable().optional(),
    externalId: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    const hasSource =
      data.externalSource !== undefined && data.externalSource !== null;
    const hasId = data.externalId !== undefined && data.externalId !== null;
    if (hasSource !== hasId) {
      ctx.addIssue({
        code: "custom",
        message:
          "externalSource and externalId must both be provided or both omitted",
        path: [hasSource ? "externalId" : "externalSource"],
      });
    }
  });

export const updateContactSchema = z
  .strictObject({
    companyId: z.uuid().nullable().optional(),
    firstName: z.string().trim().min(1, "First name is required").max(80).optional(),
    lastName: z.string().trim().max(80).optional(),
    email: contactEmailSchema.nullable().optional(),
    phone: z.string().trim().min(1).max(40).nullable().optional(),
    jobTitle: z.string().trim().max(120).nullable().optional(),
    lifecycleStatus: contactLifecycleStatusSchema.optional(),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: z.uuid().nullable().optional(),
    customFields: z.record(z.string(), z.unknown()).optional(),
    externalSource: z.string().trim().min(1).max(64).nullable().optional(),
    externalId: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .refine(hasAtLeastOneField, {
    message: "At least one field must be provided",
  });

export const listContactsQuerySchema = z.strictObject({
  cursor: z.string().trim().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(120).optional(),
  email: contactEmailSchema.optional(),
  companyId: z.uuid().optional(),
  lifecycleStatus: contactLifecycleStatusSchema.optional(),
  ownerUserId: z.string().trim().min(1).max(128).optional(),
  teamId: z.uuid().optional(),
  includeDeleted: z
    .preprocess(parseBooleanQueryParam, z.boolean())
    .optional()
    .default(false),
  externalSource: z.string().trim().min(1).max(64).optional(),
  cf: z
    .record(z.string(), z.string().max(240))
    .refine(
      (record) => Object.keys(record).length <= MAX_CUSTOM_FIELD_FILTERS,
      `At most ${MAX_CUSTOM_FIELD_FILTERS} custom field filters are allowed`,
    )
    .optional(),
});

export function parseContactListSearchParams(
  searchParams: URLSearchParams,
): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  const cf: Record<string, string> = {};
  let hasCf = false;

  for (const [key, value] of searchParams.entries()) {
    if (key.startsWith("cf.")) {
      const cfKey = key.slice(3);
      if (cfKey) {
        cf[cfKey] = value;
        hasCf = true;
      }
      continue;
    }
    const bracketMatch = /^cf\[([^\]]+)\]$/.exec(key);
    if (bracketMatch && bracketMatch[1]) {
      cf[bracketMatch[1]] = value;
      hasCf = true;
      continue;
    }
    raw[key] = value;
  }

  if (hasCf) {
    raw.cf = cf;
  }
  return raw;
}

export type CreateContactInput = z.infer<typeof createContactSchema>;
export type UpdateContactInput = z.infer<typeof updateContactSchema>;
export type ListContactsQuery = z.infer<typeof listContactsQuerySchema>;

export interface ContactDto {
  id: string;
  companyId: string | null;
  companyName: string | null;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  lifecycleStatus: ContactLifecycleStatus;
  ownerUserId: string | null;
  ownerName: string | null;
  teamId: string | null;
  teamName: string | null;
  customFields: Record<string, unknown>;
  externalSource: string | null;
  externalId: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ContactPageDto = CursorPage<ContactDto>;

export interface SummaryCardDto {
  key: string;
  label: string;
  value: number;
  unit: "count" | "currency";
  currency?: string;
  deltaLabel?: string;
}

export interface ContactsSummaryDto {
  cards: SummaryCardDto[];
}

export const CONTACT_AUDIT_FIELDS = [
  "companyId",
  "firstName",
  "lastName",
  "email",
  "phone",
  "jobTitle",
  "lifecycleStatus",
  "ownerUserId",
  "teamId",
  "customFields",
  "externalSource",
  "externalId",
] as const;

export interface ContactWithRelationsRow {
  id: string;
  tenantId: string;
  companyId: string | null;
  companyName: string | null;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  lifecycleStatus: ContactLifecycleStatus;
  ownerUserId: string | null;
  ownerName: string | null;
  teamId: string | null;
  teamName: string | null;
  customFields: Record<string, unknown>;
  externalSource: string | null;
  externalId: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toContactDto(row: ContactWithRelationsRow): ContactDto {
  return {
    id: row.id,
    companyId: row.companyId,
    companyName: row.companyName ?? null,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    jobTitle: row.jobTitle,
    lifecycleStatus: row.lifecycleStatus,
    ownerUserId: row.ownerUserId,
    ownerName: row.ownerName ?? null,
    teamId: row.teamId,
    teamName: row.teamName ?? null,
    customFields:
      row.customFields && typeof row.customFields === "object"
        ? row.customFields
        : {},
    externalSource: row.externalSource,
    externalId: row.externalId,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
