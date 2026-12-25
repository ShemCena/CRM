import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth";
import { companies } from "./crm";
import { tenants } from "./workspace";

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const MAX_SAFE = 9007199254740991;

export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    scopesJson: text("scopes_json", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default([]),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check(
      "api_keys_scopes_json_check",
      sql.raw(`json_valid("scopes_json") AND json_type("scopes_json") = 'array'`),
    ),
    index("api_keys_tenant_created_idx").on(
      table.tenantId,
      sql`${table.createdAt} DESC`,
    ),
  ],
);

export const webhookEndpoints = sqliteTable(
  "webhook_endpoints",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    eventsJson: text("events_json", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default([]),
    signingSecretHash: text("signing_secret_hash").notNull(),
    signingSecretCiphertext: text("signing_secret_ciphertext"),
    signingSecretKeyVersion: integer("signing_secret_key_version")
      .notNull()
      .default(1),
    previousSecretCiphertext: text("previous_secret_ciphertext"),
    previousSecretKeyVersion: integer("previous_secret_key_version"),
    previousSecretExpiresAt: integer("previous_secret_expires_at", {
      mode: "timestamp_ms",
    }),
    allowedOriginTag: text("allowed_origin_tag"),
    syncState: text("sync_state").notNull().default("disconnected"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    secretPrefix: text("secret_prefix").notNull(),
    isActive: integer("is_active", { mode: "boolean" })
      .notNull()
      .default(true),
    lastDeliveryStatus: integer("last_delivery_status"),
    lastDeliveredAt: integer("last_delivered_at", { mode: "timestamp_ms" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check(
      "webhook_endpoints_events_json_check",
      sql.raw(`json_valid("events_json") AND json_type("events_json") = 'array'`),
    ),
    index("webhook_endpoints_tenant_active_idx").on(
      table.tenantId,
      table.isActive,
    ),
  ],
);

export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    endpointId: text("endpoint_id").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    payloadJson: text("payload_json").notNull(),
    correlationId: text("correlation_id").notNull(),
    status: text("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    lastHttpStatus: integer("last_http_status"),
    lastErrorCode: text("last_error_code"),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    deliveredAt: integer("delivered_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check(
      "webhook_deliveries_status_check",
      sql.raw(`"status" IN ('pending','delivered','retry_scheduled','dlq')`),
    ),
    uniqueIndex("webhook_deliveries_tenant_event_uidx").on(
      table.tenantId,
      table.eventId,
    ),
    index("webhook_deliveries_tenant_status_idx").on(
      table.tenantId,
      table.status,
      sql`${table.createdAt} DESC`,
    ),
  ],
);

export const inboxEvents = sqliteTable(
  "inbox_events",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    aggregateVersion: integer("aggregate_version").notNull(),
    payloadHash: text("payload_hash").notNull(),
    correlationId: text("correlation_id").notNull(),
    status: text("status").notNull(),
    errorCode: text("error_code"),
    gapDetected: integer("gap_detected", { mode: "boolean" })
      .notNull()
      .default(false),
    receivedAt: integer("received_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    check(
      "inbox_events_status_check",
      sql.raw(`"status" IN ('applied','ignored_stale','ignored_duplicate','failed_quarantined')`),
    ),
    check("inbox_events_hash_check", sql.raw(`length("payload_hash") = 64`)),
    uniqueIndex("inbox_events_tenant_source_event_uidx").on(
      table.tenantId,
      table.source,
      table.eventId,
    ),
  ],
);

export const syncAggregateCursors = sqliteTable(
  "sync_aggregate_cursors",
  {
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    lastAppliedVersion: integer("last_applied_version").notNull(),
    lastEventId: text("last_event_id").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    uniqueIndex("sync_cursors_pk_uidx").on(
      table.tenantId,
      table.source,
      table.aggregateType,
      table.aggregateId,
    ),
  ],
);

export const externalAccountSummaries = sqliteTable(
  "external_account_summaries",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    companyId: text("company_id").notNull(),
    externalSource: text("external_source").notNull().default("fintech"),
    externalAccountId: text("external_account_id").notNull(),
    accountStatus: text("account_status").notNull().default("draft"),
    kycStatus: text("kyc_status").notNull().default("draft"),
    kycTier: text("kyc_tier").notNull().default("unverified"),
    kycReasonCode: text("kyc_reason_code"),
    primaryCurrency: text("primary_currency").notNull().default("USD"),
    minorUnitExponent: integer("minor_unit_exponent").notNull().default(2),
    latestPeriodKey: text("latest_period_key"),
    periodSettledVolumeMinor: integer("period_settled_volume_minor")
      .notNull()
      .default(0),
    periodPayoutVolumeMinor: integer("period_payout_volume_minor")
      .notNull()
      .default(0),
    periodTxCount: integer("period_tx_count").notNull().default(0),
    maskedPayoutHint: text("masked_payout_hint"),
    milestonesJson: text("milestones_json", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default([]),
    lastSyncedEventId: text("last_synced_event_id").notNull(),
    lastSyncedAt: integer("last_synced_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(nowMs),
  },
  (table) => [
    foreignKey({
      name: "ext_acct_sum_tenant_company_fk",
      columns: [table.tenantId, table.companyId],
      foreignColumns: [companies.tenantId, companies.id],
    }).onDelete("cascade"),
    check(
      "ext_acct_sum_status_check",
      sql.raw(`"account_status" IN ('draft','pending','active','frozen','closed')`),
    ),
    check(
      "ext_acct_sum_kyc_status_check",
      sql.raw(`"kyc_status" IN ('draft','submitted','under_review','approved','action_required','rejected')`),
    ),
    check(
      "ext_acct_sum_currency_check",
      sql.raw(`length("primary_currency") = 3 AND "primary_currency" GLOB '[A-Z][A-Z][A-Z]'`),
    ),
    check("ext_acct_sum_exp_check", sql.raw(`"minor_unit_exponent" IN (0, 2, 3)`)),
    check(
      "ext_acct_sum_vol_safe",
      sql.raw(`typeof("period_settled_volume_minor") = 'integer' AND "period_settled_volume_minor" >= 0 AND "period_settled_volume_minor" <= ${MAX_SAFE}`),
    ),
    check(
      "ext_acct_sum_pay_safe",
      sql.raw(`typeof("period_payout_volume_minor") = 'integer' AND "period_payout_volume_minor" >= 0 AND "period_payout_volume_minor" <= ${MAX_SAFE}`),
    ),
    uniqueIndex("ext_acct_sum_tenant_ext_uidx").on(
      table.tenantId,
      table.externalSource,
      table.externalAccountId,
    ),
    uniqueIndex("ext_acct_sum_tenant_company_uidx").on(
      table.tenantId,
      table.companyId,
      table.externalSource,
    ),
  ],
);

export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type NewApiKeyRow = typeof apiKeys.$inferInsert;
export type WebhookEndpointRow = typeof webhookEndpoints.$inferSelect;
export type NewWebhookEndpointRow = typeof webhookEndpoints.$inferInsert;
export type WebhookDeliveryRow = typeof webhookDeliveries.$inferSelect;
export type InboxEventRow = typeof inboxEvents.$inferSelect;
export type ExternalAccountSummaryRow = typeof externalAccountSummaries.$inferSelect;
