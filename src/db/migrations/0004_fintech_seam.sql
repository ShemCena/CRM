-- 0004_fintech_seam.sql: Additive Fintech integration seam (FD-005, SPEC-CRM-M4-seam)
-- Adds FINANCE role to memberships/workspace_invites/audit_logs, integration audit actions,
-- AES-256-GCM webhook secret columns, webhook_deliveries, inbox_events, sync_aggregate_cursors,
-- and read-only external_account_summaries.

CREATE TABLE "memberships_new" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"team_id" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"theme_preference" text DEFAULT 'system' NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "memberships_role_check" CHECK ("role" IN ('OWNER', 'ADMIN', 'MANAGER', 'REP', 'VIEWER', 'FINANCE', 'INTEGRATION')),
	CONSTRAINT "memberships_status_check" CHECK ("status" IN ('ACTIVE', 'SUSPENDED')),
	CONSTRAINT "memberships_theme_check" CHECK ("theme_preference" IN ('system', 'light', 'dark')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "memberships_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO "memberships_new" ("id","tenant_id","user_id","role","team_id","status","theme_preference","created_at","updated_at")
SELECT "id","tenant_id","user_id","role","team_id","status","theme_preference","created_at","updated_at" FROM "memberships";
--> statement-breakpoint
DROP TABLE "memberships";
--> statement-breakpoint
ALTER TABLE "memberships_new" RENAME TO "memberships";
--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_tenant_user_uidx" ON "memberships" ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX "memberships_user_status_idx" ON "memberships" ("user_id","status");
--> statement-breakpoint
CREATE INDEX "memberships_tenant_role_status_idx" ON "memberships" ("tenant_id","role","status");
--> statement-breakpoint
CREATE INDEX "memberships_tenant_team_idx" ON "memberships" ("tenant_id","team_id");
--> statement-breakpoint
CREATE TABLE "workspace_invites_new" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"email_normalized" text NOT NULL,
	"role" text NOT NULL,
	"team_id" text,
	"token_hash" text NOT NULL,
	"invited_by_user_id" text NOT NULL,
	"expires_at" integer NOT NULL,
	"accepted_at" integer,
	"revoked_at" integer,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "workspace_invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "workspace_invites_role_check" CHECK ("role" IN ('OWNER', 'ADMIN', 'MANAGER', 'REP', 'VIEWER', 'FINANCE', 'INTEGRATION')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("invited_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "workspace_invites_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO "workspace_invites_new" ("id","tenant_id","email_normalized","role","team_id","token_hash","invited_by_user_id","expires_at","accepted_at","revoked_at","created_at")
SELECT "id","tenant_id","email_normalized","role","team_id","token_hash","invited_by_user_id","expires_at","accepted_at","revoked_at","created_at" FROM "workspace_invites";
--> statement-breakpoint
DROP TABLE "workspace_invites";
--> statement-breakpoint
ALTER TABLE "workspace_invites_new" RENAME TO "workspace_invites";
--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_invites_pending_email_uidx" ON "workspace_invites" ("tenant_id","email_normalized") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "workspace_invites_tenant_expires_idx" ON "workspace_invites" ("tenant_id","expires_at" DESC);
--> statement-breakpoint
CREATE TABLE "audit_logs_new" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"actor_user_id" text,
	"actor_role" text,
	"actor_team_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"diff_summary" text DEFAULT '{}' NOT NULL,
	"correlation_id" text NOT NULL,
	"ip_hash" text,
	"user_agent" text,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "audit_logs_actor_role_check" CHECK ("actor_role" IS NULL OR "actor_role" IN ('OWNER', 'ADMIN', 'MANAGER', 'REP', 'VIEWER', 'FINANCE', 'INTEGRATION')),
	CONSTRAINT "audit_logs_action_check" CHECK ("action" IN ('tenant.created', 'tenant.updated', 'workspace.switched', 'team.created', 'team.updated', 'team.deleted', 'invite.created', 'invite.revoked', 'invite.accepted', 'member.role_updated', 'member.team_updated', 'member.suspended', 'member.removed', 'auth.signed_in', 'auth.signed_out', 'auth.denied', 'custom_field.created', 'custom_field.updated', 'custom_field.archived', 'company.created', 'company.updated', 'company.deleted', 'company.restored', 'contact.created', 'contact.updated', 'contact.deleted', 'contact.restored', 'lead.created', 'lead.updated', 'lead.deleted', 'lead.restored', 'lead.converted', 'pipeline.created', 'pipeline.updated', 'pipeline_stage.created', 'pipeline_stage.updated', 'pipeline_stage.deleted', 'deal.created', 'deal.updated', 'deal.stage_moved', 'deal.deleted', 'deal.restored', 'activity.created', 'activity.updated', 'activity.deleted', 'task.created', 'task.updated', 'task.completed', 'task.deleted', 'crm.bulk_updated', 'crm.exported', 'crm.imported', 'pipeline_settings.updated', 'saved_view.created', 'saved_view.updated', 'saved_view.deleted', 'quota.upserted', 'quota.deleted', 'activity_template.created', 'activity_template.updated', 'activity_template.deleted', 'api_key.created', 'api_key.revoked', 'webhook.created', 'webhook.updated', 'webhook.deleted', 'webhook_secret.rotated', 'financial_sync.retried', 'financial_sync.failed', 'fintech_event.applied', 'fintech_event.ignored_stale', 'fintech_event.rejected')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO "audit_logs_new" ("id","tenant_id","actor_user_id","actor_role","actor_team_id","action","entity_type","entity_id","diff_summary","correlation_id","ip_hash","user_agent","created_at")
SELECT "id","tenant_id","actor_user_id","actor_role","actor_team_id","action","entity_type","entity_id","diff_summary","correlation_id","ip_hash","user_agent","created_at" FROM "audit_logs";
--> statement-breakpoint
DROP TABLE "audit_logs";
--> statement-breakpoint
ALTER TABLE "audit_logs_new" RENAME TO "audit_logs";
--> statement-breakpoint
CREATE INDEX "audit_logs_tenant_created_id_idx" ON "audit_logs" ("tenant_id","created_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE INDEX "audit_logs_tenant_entity_created_idx" ON "audit_logs" ("tenant_id","entity_type","entity_id","created_at" DESC);
--> statement-breakpoint
CREATE INDEX "audit_logs_tenant_action_created_idx" ON "audit_logs" ("tenant_id","action","created_at" DESC);
--> statement-breakpoint
CREATE TRIGGER "audit_logs_no_update"
BEFORE UPDATE ON "audit_logs"
BEGIN
	SELECT RAISE(ABORT, 'audit_logs is append-only: UPDATE operations are forbidden');
END;
--> statement-breakpoint
CREATE TRIGGER "audit_logs_no_delete"
BEFORE DELETE ON "audit_logs"
BEGIN
	SELECT RAISE(ABORT, 'audit_logs is append-only: DELETE operations are forbidden');
END;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "signing_secret_ciphertext" text;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "signing_secret_key_version" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "previous_secret_ciphertext" text;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "previous_secret_key_version" integer;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "previous_secret_expires_at" integer;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "allowed_origin_tag" text;
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "sync_state" text NOT NULL DEFAULT 'disconnected';
--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "consecutive_failures" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"endpoint_id" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload_json" text NOT NULL,
	"correlation_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"last_http_status" integer,
	"last_error_code" text,
	"next_attempt_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"delivered_at" integer,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "webhook_deliveries_status_check" CHECK ("status" IN ('pending','delivered','retry_scheduled','dlq')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_tenant_event_uidx" ON "webhook_deliveries" ("tenant_id","event_id");
--> statement-breakpoint
CREATE INDEX "webhook_deliveries_tenant_status_idx" ON "webhook_deliveries" ("tenant_id","status","created_at" DESC);
--> statement-breakpoint
CREATE TABLE "inbox_events" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"source" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"aggregate_version" integer NOT NULL,
	"payload_hash" text NOT NULL,
	"correlation_id" text NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"gap_detected" integer DEFAULT 0 NOT NULL,
	"received_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "inbox_events_status_check" CHECK ("status" IN ('applied','ignored_stale','ignored_duplicate','failed_quarantined')),
	CONSTRAINT "inbox_events_hash_check" CHECK (length("payload_hash") = 64),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_events_tenant_source_event_uidx" ON "inbox_events" ("tenant_id","source","event_id");
--> statement-breakpoint
CREATE TABLE "sync_aggregate_cursors" (
	"tenant_id" text NOT NULL,
	"source" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"last_applied_version" integer NOT NULL,
	"last_event_id" text NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sync_cursors_pk_uidx" ON "sync_aggregate_cursors" ("tenant_id","source","aggregate_type","aggregate_id");
--> statement-breakpoint
CREATE TABLE "external_account_summaries" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"company_id" text NOT NULL,
	"external_source" text DEFAULT 'fintech' NOT NULL,
	"external_account_id" text NOT NULL,
	"account_status" text DEFAULT 'draft' NOT NULL,
	"kyc_status" text DEFAULT 'draft' NOT NULL,
	"kyc_tier" text DEFAULT 'unverified' NOT NULL,
	"kyc_reason_code" text,
	"primary_currency" text DEFAULT 'USD' NOT NULL,
	"minor_unit_exponent" integer DEFAULT 2 NOT NULL,
	"latest_period_key" text,
	"period_settled_volume_minor" integer DEFAULT 0 NOT NULL,
	"period_payout_volume_minor" integer DEFAULT 0 NOT NULL,
	"period_tx_count" integer DEFAULT 0 NOT NULL,
	"masked_payout_hint" text,
	"milestones_json" text DEFAULT '[]' NOT NULL,
	"last_synced_event_id" text NOT NULL,
	"last_synced_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "ext_acct_sum_status_check" CHECK ("account_status" IN ('draft','pending','active','frozen','closed')),
	CONSTRAINT "ext_acct_sum_kyc_status_check" CHECK ("kyc_status" IN ('draft','submitted','under_review','approved','action_required','rejected')),
	CONSTRAINT "ext_acct_sum_currency_check" CHECK (length("primary_currency") = 3 AND "primary_currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "ext_acct_sum_exp_check" CHECK ("minor_unit_exponent" IN (0, 2, 3)),
	CONSTRAINT "ext_acct_sum_vol_safe" CHECK (typeof("period_settled_volume_minor") = 'integer' AND "period_settled_volume_minor" >= 0 AND "period_settled_volume_minor" <= 9007199254740991),
	CONSTRAINT "ext_acct_sum_pay_safe" CHECK (typeof("period_payout_volume_minor") = 'integer' AND "period_payout_volume_minor" >= 0 AND "period_payout_volume_minor" <= 9007199254740991),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ext_acct_sum_tenant_company_fk" FOREIGN KEY ("tenant_id","company_id") REFERENCES "companies"("tenant_id","id") ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ext_acct_sum_tenant_ext_uidx" ON "external_account_summaries" ("tenant_id","external_source","external_account_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "ext_acct_sum_tenant_company_uidx" ON "external_account_summaries" ("tenant_id","company_id","external_source");
