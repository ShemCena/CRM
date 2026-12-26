import { z } from "zod";
import { dealStatusValues, type DealStatus } from "@/db/schema/enums";
import { CURRENCY_CODE_RE, MAX_SAFE_MONEY_CENTS } from "@/lib/money";

const FORBIDDEN_CF_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const CF_KEY_RE = /^[a-zA-Z0-9_.-]{1,64}$/;
const MAX_CF_KEYS = 50;
const MAX_CF_JSON_BYTES = 16_384;

const customFieldCurrencySchema = z.strictObject({
  amountCents: z.number().int().min(0).max(MAX_SAFE_MONEY_CENTS),
  currency: z.string().regex(CURRENCY_CODE_RE),
});

const customFieldValueSchema = z.union([
  z.string().max(1000),
  z.number().finite(),
  z.boolean(),
  z.null(),
  z.array(z.string().max(120)).max(50),
  customFieldCurrencySchema,
]);

export const flatCustomFieldsSchema = z
  .unknown()
  .superRefine((raw, ctx) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      ctx.addIssue({
        code: "custom",
        message: "customFields must be a JSON object",
      });
      return;
    }
    for (const key of Object.getOwnPropertyNames(raw)) {
      if (FORBIDDEN_CF_KEYS.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Invalid custom field key",
        });
      }
    }
  })
  .pipe(z.record(z.string(), customFieldValueSchema))
  .superRefine((obj, ctx) => {
    const keys = Object.keys(obj);
    if (keys.length > MAX_CF_KEYS) {
      ctx.addIssue({
        code: "custom",
        message: `customFields may contain at most ${MAX_CF_KEYS} keys`,
      });
      return;
    }
    for (const key of keys) {
      if (FORBIDDEN_CF_KEYS.has(key) || !CF_KEY_RE.test(key)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Invalid custom field key",
        });
      }
    }
    if (JSON.stringify(obj).length > MAX_CF_JSON_BYTES) {
      ctx.addIssue({
        code: "custom",
        message: "customFields payload exceeds 16KB limit",
      });
    }
  });

const externalSourceSchema = z.string().trim().min(1).max(64);
const externalIdSchema = z.string().trim().min(1).max(128);

export const createDealSchema = z
  .strictObject({
    pipelineId: z.uuid(),
    stageId: z.uuid(),
    companyId: z.uuid().nullable().optional(),
    primaryContactId: z.uuid().nullable().optional(),
    title: z.string().trim().min(1, "Deal title is required").max(160),
    valueCents: z
      .number()
      .int("valueCents must be an integer")
      .min(0, "valueCents must be non-negative")
      .max(MAX_SAFE_MONEY_CENTS)
      .default(0),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(CURRENCY_CODE_RE, "Currency must be a 3-letter ISO 4217 code")
      .optional(),
    position: z.number().int().min(0).max(1_000_000).optional(),
    expectedCloseDate: z.iso.date().nullable().optional(),
    lostReason: z.string().trim().max(500).nullable().optional(),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: z.uuid().nullable().optional(),
    customFields: flatCustomFieldsSchema.optional(),
    externalSource: externalSourceSchema.nullable().optional(),
    externalId: externalIdSchema.nullable().optional(),
  })
  .refine(
    (v) =>
      (v.externalSource == null && v.externalId == null) ||
      (v.externalSource != null && v.externalId != null),
    {
      message: "externalSource and externalId must both be provided or both omitted",
      path: ["externalId"],
    },
  );

export const updateDealSchema = z
  .strictObject({
    companyId: z.uuid().nullable().optional(),
    primaryContactId: z.uuid().nullable().optional(),
    title: z.string().trim().min(1).max(160).optional(),
    valueCents: z
      .number()
      .int("valueCents must be an integer")
      .min(0, "valueCents must be non-negative")
      .max(MAX_SAFE_MONEY_CENTS)
      .optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(CURRENCY_CODE_RE, "Currency must be a 3-letter ISO 4217 code")
      .optional(),
    position: z.number().int().min(0).max(1_000_000).optional(),
    expectedCloseDate: z.iso.date().nullable().optional(),
    snoozedUntil: z.iso.datetime({ offset: true }).nullable().optional(),
    lostReason: z.string().trim().max(500).nullable().optional(),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: z.uuid().nullable().optional(),
    customFields: flatCustomFieldsSchema.optional(),
    externalSource: externalSourceSchema.nullable().optional(),
    externalId: externalIdSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field must be provided",
  });

export const moveDealSchema = z.strictObject({
  stageId: z.uuid(),
  position: z.number().int().min(0).max(1_000_000).optional(),
  lostReason: z.string().trim().max(500).nullable().optional(),
});

export const listDealsQuerySchema = z.strictObject({
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(250).default(25),
  pipelineId: z.uuid().optional(),
  stageId: z.uuid().optional(),
  status: z.enum(dealStatusValues).optional(),
  companyId: z.uuid().optional(),
  ownerUserId: z.string().trim().min(1).max(128).optional(),
  teamId: z.uuid().optional(),
  staleOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  includeDeleted: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  externalSource: externalSourceSchema.optional(),
  q: z.string().trim().max(120).optional(),
});

export const dealsSummaryQuerySchema = z.strictObject({
  pipelineId: z.uuid().optional(),
  stageId: z.uuid().optional(),
  status: z.enum(dealStatusValues).optional(),
  ownerUserId: z.string().trim().min(1).max(128).optional(),
  teamId: z.uuid().optional(),
  staleOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export type CreateDealInput = z.infer<typeof createDealSchema>;
export type UpdateDealInput = z.infer<typeof updateDealSchema>;
export type MoveDealInput = z.infer<typeof moveDealSchema>;
export type ListDealsQueryInput = z.infer<typeof listDealsQuerySchema>;
export type DealsSummaryQueryInput = z.infer<typeof dealsSummaryQuerySchema>;

export interface DealDto {
  id: string;
  pipelineId: string;
  pipelineName: string | null;
  stageId: string;
  stageName: string | null;
  stageProbability: number | null;
  companyId: string | null;
  companyName: string | null;
  primaryContactId: string | null;
  primaryContactName: string | null;
  title: string;
  valueCents: number;
  currency: string;
  status: DealStatus;
  position: number;
  expectedCloseDate: string | null;
  snoozedUntil: string | null;
  stageEnteredAt: string;
  isStale: boolean;
  health: "healthy" | "at_risk";
  lastActivityAt: string | null;
  closedAt: string | null;
  lostReason: string | null;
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

export interface DealPageDto {
  items: DealDto[];
  nextCursor: string | null;
}

export interface DealCurrencySummaryDto {
  currency: string;
  dealCount: number;
  openCount: number;
  wonCount: number;
  lostCount: number;
  staleOpenCount: number;
  openValueCents: number;
  weightedOpenValueCents: number;
  wonValueCents: number;
  lostValueCents: number;
  totalValueCents: number;
}

export interface DealsSummaryDto {
  staleThresholdDays: number;
  currencies: DealCurrencySummaryDto[];
  totals: {
    dealCount: number;
    openCount: number;
    wonCount: number;
    lostCount: number;
    staleOpenCount: number;
  };
}
