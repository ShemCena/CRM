import { createHmac } from "node:crypto";
import { z } from "zod";
import { sha256Hex, timingSafeEqualHex } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import type { DatabaseSync } from "node:sqlite";

const uuidSchema = z.string().uuid();
const isoDateTimeSchema = z.string().datetime({ offset: true });
const eventIdSchema = z.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/);
const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/);
const minorUnitExponentSchema = z.union([z.literal(0), z.literal(2), z.literal(3)]);
const minorUnitsStringSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,15})$/)
  .refine((v) => BigInt(v) <= BigInt("9007199254740991"), "out of safe int range");

const accountStatusSchema = z.enum(["draft", "pending", "active", "frozen", "closed"]);
const kycStatusSchema = z.enum([
  "draft",
  "submitted",
  "under_review",
  "approved",
  "action_required",
  "rejected",
]);
const kycTierSchema = z.enum(["unverified", "basic", "verified", "enhanced"]);

function envelopeOf<TEvent extends string, TData extends z.ZodTypeAny>(
  eventType: TEvent,
  data: TData,
) {
  return z.strictObject({
    event_id: eventIdSchema,
    event_type: z.literal(eventType),
    schema_version: z.literal("1"),
    occurred_at: isoDateTimeSchema,
    source: z.literal("fintech"),
    tenant_id: uuidSchema,
    crm_tenant_id: uuidSchema,
    aggregate_type: z.enum([
      "fintech_account",
      "kyc_application",
      "account_volume",
      "account_milestone",
    ]),
    aggregate_id: z.string().min(1).max(128),
    aggregate_version: z.number().int().positive(),
    correlation_id: uuidSchema,
    data,
  });
}

export const fintechToCrmEventSchema = z.union([
  envelopeOf(
    "fintech.account.created",
    z.strictObject({
      fintech_account_id: uuidSchema,
      crm_company_id: uuidSchema.nullable(),
      crm_deal_id: uuidSchema.nullable(),
      external_source: z.literal("fintech"),
      status: accountStatusSchema,
      primary_currency: currencyCodeSchema,
      minor_unit_exponent: minorUnitExponentSchema,
      masked_payout_hint: z.string().regex(/^[A-Z]{2,10} ••[0-9]{4}$/).nullable().optional(),
      opened_at: isoDateTimeSchema.nullable(),
    }),
  ),
  envelopeOf(
    "fintech.account.status_changed",
    z.strictObject({
      fintech_account_id: uuidSchema,
      crm_company_id: uuidSchema,
      previous_status: accountStatusSchema,
      status: accountStatusSchema,
      reason_code: z.enum([
        "kyc_approved",
        "manual_hold",
        "compliance_review",
        "user_requested_close",
        "reinstated",
        "sandbox_simulation",
      ]),
      changed_at: isoDateTimeSchema,
    }),
  ),
  envelopeOf(
    "fintech.kyc.status_changed",
    z.strictObject({
      fintech_account_id: uuidSchema,
      crm_company_id: uuidSchema,
      application_id: uuidSchema,
      kyc_status: kycStatusSchema,
      kyc_tier: kycTierSchema,
      reason_code: z
        .enum([
          "none",
          "doc_expired",
          "doc_mismatch",
          "ubo_incomplete",
          "sanctions_hit_review",
          "policy_ineligible",
          "sandbox_override",
        ])
        .nullable(),
      updated_at: isoDateTimeSchema,
    }),
  ),
  envelopeOf(
    "fintech.volume.rolled_up",
    z.strictObject({
      fintech_account_id: uuidSchema,
      crm_company_id: uuidSchema,
      period_key: z.string().regex(/^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$/),
      period_start: isoDateTimeSchema,
      period_end: isoDateTimeSchema,
      currency: currencyCodeSchema,
      minor_unit_exponent: minorUnitExponentSchema,
      settled_volume_minor: minorUnitsStringSchema,
      settled_payout_volume_minor: minorUnitsStringSchema,
      tx_count: z.number().int().nonnegative(),
      computed_at: isoDateTimeSchema,
    }),
  ),
  envelopeOf(
    "fintech.milestone.reached",
    z.strictObject({
      fintech_account_id: uuidSchema,
      crm_company_id: uuidSchema,
      milestone_code: z.enum([
        "first_deposit",
        "first_payout",
        "volume_10k_usd_eq",
        "volume_100k_usd_eq",
        "volume_1m_usd_eq",
      ]),
      currency: currencyCodeSchema,
      minor_unit_exponent: minorUnitExponentSchema,
      amount_minor: minorUnitsStringSchema,
      reached_at: isoDateTimeSchema,
    }),
  ),
]);

export type FintechToCrmEvent = z.infer<typeof fintechToCrmEventSchema>;

export function verifyFintechHmac(params: {
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  secret: string;
  previousSecret?: string | null;
  previousSecretExpiresAt?: number | null;
  nowEpochSeconds?: number;
  maxSkewSeconds?: number;
}): void {
  const maxSkew = params.maxSkewSeconds ?? 300;
  const nowSec = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (!params.timestampHeader || !params.signatureHeader) {
    throw new AppError("UNAUTHENTICATED", "Missing signature headers.", 401);
  }
  if (!/^\d{10}$/.test(params.timestampHeader)) {
    throw new AppError("UNAUTHENTICATED", "Invalid signature timestamp.", 401);
  }
  const tsSec = Number(params.timestampHeader);
  if (Math.abs(nowSec - tsSec) > maxSkew) {
    throw new AppError("UNAUTHENTICATED", "Webhook timestamp expired.", 401);
  }

  const rawSig = params.signatureHeader.trim();
  const hexMatch = /^(?:sha256|v1)=([0-9a-f]{64})$/.exec(rawSig);
  if (!hexMatch?.[1]) {
    throw new AppError("UNAUTHENTICATED", "Invalid signature format.", 401);
  }
  const provided = hexMatch[1];
  const signedPayload = `${params.timestampHeader}.${params.rawBody}`;
  const expected = createHmac("sha256", params.secret)
    .update(signedPayload, "utf8")
    .digest("hex");
  if (timingSafeEqualHex(expected, provided)) {
    return;
  }

  if (
    params.previousSecret &&
    params.previousSecretExpiresAt !== null &&
    params.previousSecretExpiresAt !== undefined &&
    nowSec * 1000 < params.previousSecretExpiresAt
  ) {
    const prevExpected = createHmac("sha256", params.previousSecret)
      .update(signedPayload, "utf8")
      .digest("hex");
    if (timingSafeEqualHex(prevExpected, provided)) {
      return;
    }
  }

  throw new AppError("UNAUTHENTICATED", "Invalid webhook HMAC signature.", 401);
}

/**
 * Pure local SQLite transaction helper for AutoApply's Fintech ingest seam.
 * Guarantees idempotency, monotonic `aggregate_version` ordering, immutable
 * `external_id` binding (`409` on rebind conflict), zero core revenue mutation,
 * and failed-sync Attention alerts scoped exclusively to `OWNER|ADMIN|FINANCE`.
 */
export function applyFintechEventOnSqlite(
  client: DatabaseSync,
  params: {
    tenantId: string;
    event: FintechToCrmEvent;
    rawBody: string;
    nowMs?: number;
  },
):
  | { status: "applied"; eventId: string }
  | { status: "duplicate"; eventId: string }
  | { status: "ignored_stale"; eventId: string } {
  const { tenantId, event } = params;
  const nowMs = params.nowMs ?? Date.now();
  const payloadHash = sha256Hex(params.rawBody);

  if (event.crm_tenant_id !== tenantId) {
    throw new AppError("NOT_FOUND", "Workspace binding mismatch.", 404);
  }

  client.exec("BEGIN IMMEDIATE;");
  let committed = false;
  try {
    const existingInbox = client
      .prepare(
        `SELECT "id" FROM "inbox_events" WHERE "tenant_id" = ? AND "source" = 'fintech' AND "event_id" = ? LIMIT 1`,
      )
      .get(tenantId, event.event_id);
    if (existingInbox) {
      client.exec("COMMIT;");
      return { status: "duplicate", eventId: event.event_id };
    }

    const cursor = client
      .prepare(
        `SELECT "last_applied_version" FROM "sync_aggregate_cursors"
         WHERE "tenant_id" = ? AND "source" = 'fintech' AND "aggregate_type" = ? AND "aggregate_id" = ? LIMIT 1`,
      )
      .get(tenantId, event.aggregate_type, event.aggregate_id) as
      | { last_applied_version: number }
      | undefined;

    const lastVersion = cursor?.last_applied_version ?? 0;
    if (event.aggregate_version <= lastVersion) {
      client
        .prepare(
          `INSERT INTO "inbox_events" ("id","tenant_id","source","event_id","event_type","aggregate_type","aggregate_id","aggregate_version","payload_hash","correlation_id","status","gap_detected","received_at")
           VALUES (?, ?, 'fintech', ?, ?, ?, ?, ?, ?, ?, 'ignored_stale', 0, ?)`,
        )
        .run(
          crypto.randomUUID(),
          tenantId,
          event.event_id,
          event.event_type,
          event.aggregate_type,
          event.aggregate_id,
          event.aggregate_version,
          payloadHash,
          event.correlation_id,
          nowMs,
        );
      client.exec("COMMIT;");
      return { status: "ignored_stale", eventId: event.event_id };
    }

    const gapDetected = lastVersion > 0 && event.aggregate_version > lastVersion + 1 ? 1 : 0;
    const companyId = event.data.crm_company_id;

    if (companyId) {
      const company = client
        .prepare(
          `SELECT "id", "external_source", "external_id" FROM "companies" WHERE "tenant_id" = ? AND "id" = ? LIMIT 1`,
        )
        .get(tenantId, companyId) as
        | { id: string; external_source: string | null; external_id: string | null }
        | undefined;

      if (!company) {
        throw new AppError("NOT_FOUND", "CRM company not found.", 404);
      }

      if (
        company.external_source === "fintech" &&
        company.external_id !== null &&
        company.external_id !== event.data.fintech_account_id
      ) {
        // Quarantine conflict without mutating the existing immutable link!
        client
          .prepare(
            `INSERT INTO "inbox_events" ("id","tenant_id","source","event_id","event_type","aggregate_type","aggregate_id","aggregate_version","payload_hash","correlation_id","status","error_code","gap_detected","received_at")
             VALUES (?, ?, 'fintech', ?, ?, ?, ?, ?, ?, ?, 'failed_quarantined', 'EXTERNAL_REBIND_CONFLICT', ?, ?)`,
          )
          .run(
            crypto.randomUUID(),
            tenantId,
            event.event_id,
            event.event_type,
            event.aggregate_type,
            event.aggregate_id,
            event.aggregate_version,
            payloadHash,
            event.correlation_id,
            gapDetected,
            nowMs,
          );
        client
          .prepare(
            `INSERT INTO "audit_logs" ("id","tenant_id","actor_role","action","entity_type","entity_id","diff_summary","correlation_id","created_at")
             VALUES (?, ?, 'INTEGRATION', 'financial_sync.failed', 'company', ?, ?, ?, ?)`,
          )
          .run(
            crypto.randomUUID(),
            tenantId,
            companyId,
            JSON.stringify({ code: "EXTERNAL_REBIND_CONFLICT", eventId: event.event_id }),
            event.correlation_id,
            nowMs,
          );
        client.exec("COMMIT;");
        committed = true;
        throw new AppError(
          "CONFLICT",
          "Company is already linked to a different Fintech account.",
          409,
        );
      }

      if (company.external_id === null) {
        client
          .prepare(
            `UPDATE "companies" SET "external_source" = 'fintech', "external_id" = ?, "updated_at" = ? WHERE "tenant_id" = ? AND "id" = ?`,
          )
          .run(event.data.fintech_account_id, nowMs, tenantId, companyId);
      }

      // Upsert read-only external_account_summaries (NEVER mutates companies.annual_revenue_cents or custom_fields!)
      const existingSum = client
        .prepare(
          `SELECT "id", "milestones_json" FROM "external_account_summaries"
           WHERE "tenant_id" = ? AND "company_id" = ? AND "external_source" = 'fintech' LIMIT 1`,
        )
        .get(tenantId, companyId) as { id: string; milestones_json: string } | undefined;

      if (!existingSum) {
        client
          .prepare(
            `INSERT INTO "external_account_summaries" (
               "id","tenant_id","company_id","external_source","external_account_id",
               "account_status","kyc_status","kyc_tier","primary_currency","minor_unit_exponent",
               "milestones_json","last_synced_event_id","last_synced_at","created_at","updated_at"
             ) VALUES (?, ?, ?, 'fintech', ?, 'draft', 'draft', 'unverified', 'USD', 2, '[]', ?, ?, ?, ?)`,
          )
          .run(
            crypto.randomUUID(),
            tenantId,
            companyId,
            event.data.fintech_account_id,
            event.event_id,
            nowMs,
            nowMs,
            nowMs,
          );
      }

      if (event.event_type === "fintech.account.created") {
        client
          .prepare(
            `UPDATE "external_account_summaries"
             SET "account_status" = ?, "primary_currency" = ?, "minor_unit_exponent" = ?,
                 "masked_payout_hint" = COALESCE(?, "masked_payout_hint"),
                 "last_synced_event_id" = ?, "last_synced_at" = ?, "updated_at" = ?
             WHERE "tenant_id" = ? AND "company_id" = ? AND "external_source" = 'fintech'`,
          )
          .run(
            event.data.status,
            event.data.primary_currency,
            event.data.minor_unit_exponent,
            event.data.masked_payout_hint ?? null,
            event.event_id,
            nowMs,
            nowMs,
            tenantId,
            companyId,
          );
      } else if (event.event_type === "fintech.account.status_changed") {
        client
          .prepare(
            `UPDATE "external_account_summaries"
             SET "account_status" = ?, "last_synced_event_id" = ?, "last_synced_at" = ?, "updated_at" = ?
             WHERE "tenant_id" = ? AND "company_id" = ? AND "external_source" = 'fintech'`,
          )
          .run(event.data.status, event.event_id, nowMs, nowMs, tenantId, companyId);
      } else if (event.event_type === "fintech.kyc.status_changed") {
        client
          .prepare(
            `UPDATE "external_account_summaries"
             SET "kyc_status" = ?, "kyc_tier" = ?, "kyc_reason_code" = ?,
                 "last_synced_event_id" = ?, "last_synced_at" = ?, "updated_at" = ?
             WHERE "tenant_id" = ? AND "company_id" = ? AND "external_source" = 'fintech'`,
          )
          .run(
            event.data.kyc_status,
            event.data.kyc_tier,
            event.data.reason_code,
            event.event_id,
            nowMs,
            nowMs,
            tenantId,
            companyId,
          );
      } else if (event.event_type === "fintech.volume.rolled_up") {
        client
          .prepare(
            `UPDATE "external_account_summaries"
             SET "latest_period_key" = ?, "primary_currency" = ?, "minor_unit_exponent" = ?,
                 "period_settled_volume_minor" = ?, "period_payout_volume_minor" = ?, "period_tx_count" = ?,
                 "last_synced_event_id" = ?, "last_synced_at" = ?, "updated_at" = ?
             WHERE "tenant_id" = ? AND "company_id" = ? AND "external_source" = 'fintech'`,
          )
          .run(
            event.data.period_key,
            event.data.currency,
            event.data.minor_unit_exponent,
            Number(event.data.settled_volume_minor),
            Number(event.data.settled_payout_volume_minor),
            event.data.tx_count,
            event.event_id,
            nowMs,
            nowMs,
            tenantId,
            companyId,
          );
      } else if (event.event_type === "fintech.milestone.reached") {
        const currentRow = client
          .prepare(
            `SELECT "milestones_json" FROM "external_account_summaries"
             WHERE "tenant_id" = ? AND "company_id" = ? AND "external_source" = 'fintech' LIMIT 1`,
          )
          .get(tenantId, companyId) as { milestones_json: string };
        const arr = JSON.parse(currentRow.milestones_json) as string[];
        if (!arr.includes(event.data.milestone_code)) {
          arr.push(event.data.milestone_code);
        }
        client
          .prepare(
            `UPDATE "external_account_summaries"
             SET "milestones_json" = ?, "last_synced_event_id" = ?, "last_synced_at" = ?, "updated_at" = ?
             WHERE "tenant_id" = ? AND "company_id" = ? AND "external_source" = 'fintech'`,
          )
          .run(JSON.stringify(arr), event.event_id, nowMs, nowMs, tenantId, companyId);
      }
    }

    client
      .prepare(
        `INSERT INTO "inbox_events" ("id","tenant_id","source","event_id","event_type","aggregate_type","aggregate_id","aggregate_version","payload_hash","correlation_id","status","gap_detected","received_at")
         VALUES (?, ?, 'fintech', ?, ?, ?, ?, ?, ?, ?, 'applied', ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        tenantId,
        event.event_id,
        event.event_type,
        event.aggregate_type,
        event.aggregate_id,
        event.aggregate_version,
        payloadHash,
        event.correlation_id,
        gapDetected,
        nowMs,
      );

    client
      .prepare(
        `INSERT INTO "sync_aggregate_cursors" ("tenant_id","source","aggregate_type","aggregate_id","last_applied_version","last_event_id","updated_at")
         VALUES (?, 'fintech', ?, ?, ?, ?, ?)
         ON CONFLICT ("tenant_id","source","aggregate_type","aggregate_id")
         DO UPDATE SET "last_applied_version" = excluded."last_applied_version",
                       "last_event_id" = excluded."last_event_id",
                       "updated_at" = excluded."updated_at"
         WHERE excluded."last_applied_version" > "sync_aggregate_cursors"."last_applied_version"`,
      )
      .run(
        tenantId,
        event.aggregate_type,
        event.aggregate_id,
        event.aggregate_version,
        event.event_id,
        nowMs,
      );

    client
      .prepare(
        `INSERT INTO "audit_logs" ("id","tenant_id","actor_role","action","entity_type","entity_id","diff_summary","correlation_id","created_at")
         VALUES (?, ?, 'INTEGRATION', 'fintech_event.applied', 'fintech_event', ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        tenantId,
        event.event_id,
        JSON.stringify({ eventType: event.event_type, aggregateVersion: event.aggregate_version }),
        event.correlation_id,
        nowMs,
      );

    client.exec("COMMIT;");
    committed = true;
    return { status: "applied", eventId: event.event_id };
  } catch (err) {
    if (!committed) {
      client.exec("ROLLBACK;");
    }
    throw err;
  }
}

export interface SyncFailureAttentionItem {
  id: string;
  type: "financial_sync_failed";
  errorCode: string;
  eventId: string;
  eventType: string;
  aggregateId: string;
  aggregateVersion: number;
  correlationId: string;
  receivedAt: number;
}

export interface SyncFailureDto {
  eventId: string;
  idempotencyKey: string;
  eventType: string;
  aggregateVersion: number;
  correlationId: string;
  errorCode: string;
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  state: "Failed" | "Delayed";
  deliveryId?: string | null;
  lastSuccessfulSyncAt: string | null;
  reason: string;
  suggestedAction: string;
  retryable: boolean;
  failedAt: string;
  attemptCount: number;
  endpointId: string | null;
}

function describeSyncFailure(errorCode: string): {
  reason: string;
  suggestedAction: string;
  retryable: boolean;
} {
  switch (errorCode) {
    case "EXTERNAL_REBIND_CONFLICT":
      return {
        reason: "This company is already linked to a different Fintech account.",
        suggestedAction: "Verify the account mapping before retrying or contact support.",
        retryable: false,
      };
    case "SIGNATURE_INVALID":
      return {
        reason: "Webhook HMAC signature verification failed.",
        suggestedAction: "Check and rotate the webhook signing secret in Settings.",
        retryable: false,
      };
    default:
      return {
        reason: "Incoming Fintech sync event could not be applied.",
        suggestedAction: "Retry the delivery preserving its idempotency key or inspect the correlation ID.",
        retryable: true,
      };
  }
}

export function listFinancialSyncAttentionItems(
  client: DatabaseSync,
  tenantId: string,
  role: string,
): SyncFailureAttentionItem[] {
  // Strictly visible to OWNER | ADMIN | FINANCE only (FD-005).
  if (role !== "OWNER" && role !== "ADMIN" && role !== "FINANCE") {
    return [];
  }
  const rows = client
    .prepare(
      `SELECT "id", "event_id", "event_type", "aggregate_id", "aggregate_version", "error_code", "correlation_id", "received_at"
       FROM "inbox_events"
       WHERE "tenant_id" = ? AND "status" = 'failed_quarantined'
       ORDER BY "received_at" DESC
       LIMIT 25`,
    )
    .all(tenantId) as Array<{
    id: string;
    event_id: string;
    event_type: string;
    aggregate_id: string;
    aggregate_version: number;
    error_code: string | null;
    correlation_id: string;
    received_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    type: "financial_sync_failed" as const,
    errorCode: r.error_code ?? "SYNC_FAILED",
    eventId: r.event_id,
    eventType: r.event_type,
    aggregateId: r.aggregate_id,
    aggregateVersion: r.aggregate_version,
    correlationId: r.correlation_id,
    receivedAt: r.received_at,
  }));
}

export function buildSyncFailureDto(
  item: SyncFailureAttentionItem,
  lastSuccessfulSyncAt: string | null,
  endpointId: string | null,
): SyncFailureDto {
  const details = describeSyncFailure(item.errorCode);
  const failedAt = new Date(item.receivedAt).toISOString();
  return {
    eventId: item.eventId,
    idempotencyKey: item.eventId,
    eventType: item.eventType,
    aggregateVersion: item.aggregateVersion,
    correlationId: item.correlationId,
    errorCode: item.errorCode,
    attempts: 1,
    maxAttempts: 5,
    lastAttemptAt: failedAt,
    nextRetryAt: null,
    state: "Failed",
    deliveryId: null,
    lastSuccessfulSyncAt,
    reason: details.reason,
    suggestedAction: details.suggestedAction,
    retryable: details.retryable,
    failedAt,
    attemptCount: 1,
    endpointId,
  };
}

export function listExternalAccountSummaries(
  client: DatabaseSync,
  tenantId: string,
  companyId?: string,
) {
  if (companyId) {
    return client
      .prepare(
        `SELECT * FROM "external_account_summaries"
         WHERE "tenant_id" = ? AND "company_id" = ?
         ORDER BY "updated_at" DESC
         LIMIT 100`,
      )
      .all(tenantId, companyId) as Array<Record<string, unknown>>;
  }
  return client
    .prepare(
      `SELECT * FROM "external_account_summaries"
       WHERE "tenant_id" = ?
       ORDER BY "updated_at" DESC
       LIMIT 100`,
    )
    .all(tenantId) as Array<Record<string, unknown>>;
}

export function retryWebhookDeliveryPreservingIdempotency(
  client: DatabaseSync,
  params: { tenantId: string; deliveryId: string; actorUserId: string; actorRole: string; correlationId: string },
) {
  const nowMs = Date.now();
  const row = client
    .prepare(
      `SELECT "id", "event_id", "status" FROM "webhook_deliveries" WHERE "tenant_id" = ? AND "id" = ? LIMIT 1`,
    )
    .get(params.tenantId, params.deliveryId) as
    | { id: string; event_id: string; status: string }
    | undefined;
  if (!row) {
    throw new AppError("NOT_FOUND", "Webhook delivery not found.", 404);
  }
  if (row.status !== "dlq" && row.status !== "retry_scheduled") {
    throw new AppError("CONFLICT", "Only failed deliveries can be retried.", 409);
  }
  client
    .prepare(
      `UPDATE "webhook_deliveries" SET "status" = 'pending', "next_attempt_at" = ?, "updated_at" = ?
       WHERE "tenant_id" = ? AND "id" = ?`,
    )
    .run(nowMs, nowMs, params.tenantId, row.id);
  client
    .prepare(
      `INSERT INTO "audit_logs" ("id","tenant_id","actor_user_id","actor_role","action","entity_type","entity_id","diff_summary","correlation_id","created_at")
       VALUES (?, ?, ?, ?, 'financial_sync.retried', 'webhook_delivery', ?, ?, ?, ?)`,
    )
    .run(
      crypto.randomUUID(),
      params.tenantId,
      params.actorUserId,
      params.actorRole,
      row.id,
      JSON.stringify({ eventId: row.event_id }),
      params.correlationId,
      nowMs,
    );
  return { id: row.id, eventId: row.event_id, status: "pending" as const };
}
