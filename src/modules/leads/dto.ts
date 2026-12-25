import { z } from "zod";
import { leadStatusValues, type LeadStatus } from "@/db/schema/enums";
import { CURRENCY_CODE_RE, MAX_SAFE_MONEY_CENTS } from "@/lib/money";
import type { CursorPage } from "@/lib/pagination";
import {
  companyCurrencySchema,
  companyDomainSchema,
  type CompanyDto,
} from "@/modules/companies/dto";
import {
  contactEmailSchema,
  contactLifecycleStatusSchema,
  type ContactDto,
} from "@/modules/contacts/dto";

export const MAX_CUSTOM_FIELD_FILTERS = 5;

const editableLeadStatusValues = [
  "new",
  "working",
  "qualified",
  "disqualified",
] as const;

export const editableLeadStatusSchema = z.enum(editableLeadStatusValues);
export const leadStatusFilterSchema = z.enum(leadStatusValues);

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

export const leadCurrencySchema = z
  .string()
  .trim()
  .regex(CURRENCY_CODE_RE, "Currency must be a 3-letter uppercase ISO code");

export const createLeadSchema = z
  .strictObject({
    status: editableLeadStatusSchema.optional().default("new"),
    firstName: z.string().trim().min(1, "First name is required").max(80),
    lastName: z.string().trim().max(80).optional().default(""),
    email: contactEmailSchema.nullable().optional(),
    phone: z.string().trim().min(1).max(40).nullable().optional(),
    companyName: z.string().trim().min(1).max(160).nullable().optional(),
    companyDomain: companyDomainSchema.nullable().optional(),
    jobTitle: z.string().trim().max(120).nullable().optional(),
    source: z.string().trim().min(1).max(64).nullable().optional(),
    estimatedValueCents: z
      .number()
      .int("estimatedValueCents must be an integer minor unit")
      .min(0)
      .max(MAX_SAFE_MONEY_CENTS)
      .nullable()
      .optional(),
    currency: leadCurrencySchema.optional(),
    disqualifiedReason: z.string().trim().max(240).nullable().optional(),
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

export const updateLeadSchema = z
  .strictObject({
    status: editableLeadStatusSchema.optional(),
    firstName: z.string().trim().min(1, "First name is required").max(80).optional(),
    lastName: z.string().trim().max(80).optional(),
    email: contactEmailSchema.nullable().optional(),
    phone: z.string().trim().min(1).max(40).nullable().optional(),
    companyName: z.string().trim().min(1).max(160).nullable().optional(),
    companyDomain: companyDomainSchema.nullable().optional(),
    jobTitle: z.string().trim().max(120).nullable().optional(),
    source: z.string().trim().min(1).max(64).nullable().optional(),
    estimatedValueCents: z
      .number()
      .int("estimatedValueCents must be an integer minor unit")
      .min(0)
      .max(MAX_SAFE_MONEY_CENTS)
      .nullable()
      .optional(),
    currency: leadCurrencySchema.optional(),
    disqualifiedReason: z.string().trim().max(240).nullable().optional(),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: z.uuid().nullable().optional(),
    customFields: z.record(z.string(), z.unknown()).optional(),
    externalSource: z.string().trim().min(1).max(64).nullable().optional(),
    externalId: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .refine(hasAtLeastOneField, {
    message: "At least one field must be provided",
  });

export const convertLeadSchema = z.strictObject({
  existingCompanyId: z.uuid().nullable().optional(),
  createCompany: z.boolean().optional().default(true),
  companyOverrides: z
    .strictObject({
      name: z.string().trim().min(1).max(160).optional(),
      domain: companyDomainSchema.nullable().optional(),
      industry: z.string().trim().max(80).nullable().optional(),
      annualRevenueCents: z
        .number()
        .int("annualRevenueCents must be an integer minor unit")
        .min(0)
        .max(MAX_SAFE_MONEY_CENTS)
        .nullable()
        .optional(),
      currency: companyCurrencySchema.optional(),
    })
    .optional(),
  existingContactId: z.uuid().nullable().optional(),
  contactOverrides: z
    .strictObject({
      firstName: z.string().trim().min(1).max(80).optional(),
      lastName: z.string().trim().max(80).optional(),
      email: contactEmailSchema.nullable().optional(),
      phone: z.string().trim().min(1).max(40).nullable().optional(),
      jobTitle: z.string().trim().max(120).nullable().optional(),
      lifecycleStatus: contactLifecycleStatusSchema.optional(),
    })
    .optional(),
  createDeal: z.boolean().optional().default(false),
  deal: z
    .strictObject({
      title: z.string().trim().min(1).max(160).optional(),
      pipelineId: z.uuid().optional(),
      stageId: z.uuid().optional(),
      valueCents: z
        .number()
        .int("valueCents must be an integer minor unit")
        .min(0)
        .max(MAX_SAFE_MONEY_CENTS)
        .nullable()
        .optional(),
      currency: leadCurrencySchema.optional(),
      expectedCloseDate: z.iso.date().nullable().optional(),
    })
    .optional(),
});

export const listLeadsQuerySchema = z.strictObject({
  cursor: z.string().trim().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(120).optional(),
  status: leadStatusFilterSchema.optional(),
  source: z.string().trim().min(1).max(64).optional(),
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

export function parseLeadListSearchParams(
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

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;
export type ConvertLeadInput = z.infer<typeof convertLeadSchema>;
export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>;

export interface LeadDto {
  id: string;
  status: LeadStatus;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  companyDomain: string | null;
  jobTitle: string | null;
  source: string | null;
  estimatedValueCents: number | null;
  currency: string;
  disqualifiedReason: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  teamId: string | null;
  teamName: string | null;
  customFields: Record<string, unknown>;
  externalSource: string | null;
  externalId: string | null;
  convertedAt: string | null;
  convertedByUserId: string | null;
  convertedCompanyId: string | null;
  convertedContactId: string | null;
  convertedDealId: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type LeadPageDto = CursorPage<LeadDto>;

export interface ConvertedDealSummaryDto {
  id: string;
  pipelineId: string;
  stageId: string;
  companyId: string | null;
  primaryContactId: string | null;
  title: string;
  valueCents: number;
  currency: string;
  status: string;
  expectedCloseDate: string | null;
}

export interface LeadConversionResultDto {
  lead: LeadDto;
  company: CompanyDto | null;
  contact: ContactDto;
  deal: ConvertedDealSummaryDto | null;
  dealId: string | null;
  reusedCompany: boolean;
  reusedContact: boolean;
}

export interface SummaryCardDto {
  key: string;
  label: string;
  value: number;
  unit: "count" | "currency";
  currency?: string;
  deltaLabel?: string;
}

export interface CurrencyValueTotalDto {
  currency: string;
  totalCents: number;
  leadCount: number;
}

export interface LeadsSummaryDto {
  totalCount: number;
  cards: SummaryCardDto[];
  valueByCurrency: CurrencyValueTotalDto[];
}

export const LEAD_AUDIT_FIELDS = [
  "status",
  "firstName",
  "lastName",
  "email",
  "phone",
  "companyName",
  "companyDomain",
  "jobTitle",
  "source",
  "estimatedValueCents",
  "currency",
  "disqualifiedReason",
  "ownerUserId",
  "teamId",
  "customFields",
  "externalSource",
  "externalId",
] as const;

export interface LeadWithRelationsRow {
  id: string;
  tenantId: string;
  status: LeadStatus;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  companyDomain: string | null;
  jobTitle: string | null;
  source: string | null;
  estimatedValueCents: number | null;
  currency: string;
  disqualifiedReason: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  teamId: string | null;
  teamName: string | null;
  customFields: Record<string, unknown>;
  externalSource: string | null;
  externalId: string | null;
  convertedAt: Date | null;
  convertedByUserId: string | null;
  convertedCompanyId: string | null;
  convertedContactId: string | null;
  convertedDealId: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toLeadDto(row: LeadWithRelationsRow): LeadDto {
  return {
    id: row.id,
    status: row.status,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    companyName: row.companyName,
    companyDomain: row.companyDomain,
    jobTitle: row.jobTitle,
    source: row.source,
    estimatedValueCents: row.estimatedValueCents,
    currency: row.currency,
    disqualifiedReason: row.disqualifiedReason,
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
    convertedAt: row.convertedAt ? row.convertedAt.toISOString() : null,
    convertedByUserId: row.convertedByUserId,
    convertedCompanyId: row.convertedCompanyId,
    convertedContactId: row.convertedContactId,
    convertedDealId: row.convertedDealId,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
