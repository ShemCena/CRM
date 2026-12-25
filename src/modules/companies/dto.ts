import { z } from "zod";
import { CURRENCY_CODE_RE, MAX_SAFE_MONEY_CENTS } from "@/lib/money";
import type { CursorPage } from "@/lib/pagination";

const DOMAIN_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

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

export function normalizeDomain(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Domain must not be empty");
  }
  const withScheme = trimmed.includes("://") ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error("Must be a valid domain name");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Must be a valid domain name");
  }
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (host.length > 253 || !DOMAIN_HOSTNAME_RE.test(host)) {
    throw new Error("Must be a valid domain name (e.g. acme.com)");
  }
  return host;
}

export const companyDomainSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .transform((value, ctx) => {
    try {
      return normalizeDomain(value);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        message: err instanceof Error ? err.message : "Invalid domain",
      });
      return z.NEVER;
    }
  });

export const companyWebsiteUrlSchema = z
  .url("Must be a valid URL")
  .refine((value) => /^https?:\/\//i.test(value), {
    message: "Website URL must start with http:// or https://",
  });

export const companyCurrencySchema = z
  .string()
  .trim()
  .regex(CURRENCY_CODE_RE, "Currency must be a 3-letter uppercase ISO code");

export const createCompanySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(160),
    domain: companyDomainSchema.nullable().optional(),
    industry: z.string().trim().max(80).nullable().optional(),
    employeeCount: z.number().int().min(0).max(10_000_000).nullable().optional(),
    annualRevenueCents: z
      .number()
      .int("annualRevenueCents must be an integer minor unit")
      .min(0)
      .max(MAX_SAFE_MONEY_CENTS)
      .nullable()
      .optional(),
    currency: companyCurrencySchema.optional(),
    websiteUrl: companyWebsiteUrlSchema.nullable().optional(),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: z.uuid().nullable().optional(),
    customFields: z.record(z.string(), z.unknown()).optional(),
    externalSource: z.string().trim().min(1).max(64).nullable().optional(),
    externalId: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    const hasSource = data.externalSource !== undefined && data.externalSource !== null;
    const hasId = data.externalId !== undefined && data.externalId !== null;
    if (hasSource !== hasId) {
      ctx.addIssue({
        code: "custom",
        message: "externalSource and externalId must both be provided or both omitted",
        path: [hasSource ? "externalId" : "externalSource"],
      });
    }
  });

export const updateCompanySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(160).optional(),
    domain: companyDomainSchema.nullable().optional(),
    industry: z.string().trim().max(80).nullable().optional(),
    employeeCount: z.number().int().min(0).max(10_000_000).nullable().optional(),
    annualRevenueCents: z
      .number()
      .int("annualRevenueCents must be an integer minor unit")
      .min(0)
      .max(MAX_SAFE_MONEY_CENTS)
      .nullable()
      .optional(),
    currency: companyCurrencySchema.optional(),
    websiteUrl: companyWebsiteUrlSchema.nullable().optional(),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: z.uuid().nullable().optional(),
    customFields: z.record(z.string(), z.unknown()).optional(),
    externalSource: z.string().trim().min(1).max(64).nullable().optional(),
    externalId: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .refine(hasAtLeastOneField, {
    message: "At least one field must be provided",
  });

export const listCompaniesQuerySchema = z.strictObject({
  cursor: z.string().trim().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(120).optional(),
  domain: companyDomainSchema.optional(),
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

export function parseCompanyListSearchParams(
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

export type CreateCompanyInput = z.infer<typeof createCompanySchema>;
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;
export type ListCompaniesQuery = z.infer<typeof listCompaniesQuerySchema>;

export interface CompanyDto {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  employeeCount: number | null;
  annualRevenueCents: number | null;
  currency: string;
  websiteUrl: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  teamId: string | null;
  teamName: string | null;
  contactCount: number;
  dealCount: number;
  activityCount: number;
  customFields: Record<string, unknown>;
  externalSource: string | null;
  externalId: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CompanyPageDto = CursorPage<CompanyDto>;

export interface SummaryCardDto {
  key: string;
  label: string;
  value: number;
  unit: "count" | "currency";
  currency?: string;
  deltaLabel?: string;
}

export interface CurrencyRevenueTotalDto {
  currency: string;
  totalCents: number;
  companyCount: number;
}

export interface CompaniesSummaryDto {
  cards: SummaryCardDto[];
  revenueByCurrency: CurrencyRevenueTotalDto[];
}

export const COMPANY_AUDIT_FIELDS = [
  "name",
  "domain",
  "industry",
  "employeeCount",
  "annualRevenueCents",
  "currency",
  "websiteUrl",
  "ownerUserId",
  "teamId",
  "customFields",
  "externalSource",
  "externalId",
] as const;

export interface CompanyWithRelationsRow {
  id: string;
  tenantId: string;
  name: string;
  domain: string | null;
  industry: string | null;
  employeeCount: number | null;
  annualRevenueCents: number | null;
  currency: string;
  websiteUrl: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  teamId: string | null;
  teamName: string | null;
  contactCount: number;
  dealCount: number;
  activityCount: number;
  customFields: Record<string, unknown>;
  externalSource: string | null;
  externalId: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toCompanyDto(row: CompanyWithRelationsRow): CompanyDto {
  return {
    id: row.id,
    name: row.name,
    domain: row.domain,
    industry: row.industry,
    employeeCount: row.employeeCount,
    annualRevenueCents: row.annualRevenueCents,
    currency: row.currency,
    websiteUrl: row.websiteUrl,
    ownerUserId: row.ownerUserId,
    ownerName: row.ownerName ?? null,
    teamId: row.teamId,
    teamName: row.teamName ?? null,
    contactCount: Number(row.contactCount ?? 0),
    dealCount: Number(row.dealCount ?? 0),
    activityCount: Number(row.activityCount ?? 0),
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
