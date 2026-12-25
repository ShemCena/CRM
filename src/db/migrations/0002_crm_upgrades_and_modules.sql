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
	CONSTRAINT "audit_logs_actor_role_check" CHECK ("actor_role" IS NULL OR "actor_role" IN ('OWNER', 'ADMIN', 'MANAGER', 'REP', 'VIEWER', 'INTEGRATION')),
	CONSTRAINT "audit_logs_action_check" CHECK ("action" IN ('tenant.created', 'tenant.updated', 'workspace.switched', 'team.created', 'team.updated', 'team.deleted', 'invite.created', 'invite.revoked', 'invite.accepted', 'member.role_updated', 'member.team_updated', 'member.suspended', 'member.removed', 'auth.signed_in', 'auth.signed_out', 'auth.denied', 'custom_field.created', 'custom_field.updated', 'custom_field.archived', 'company.created', 'company.updated', 'company.deleted', 'company.restored', 'contact.created', 'contact.updated', 'contact.deleted', 'contact.restored', 'lead.created', 'lead.updated', 'lead.deleted', 'lead.restored', 'lead.converted', 'pipeline.created', 'pipeline.updated', 'pipeline_stage.created', 'pipeline_stage.updated', 'pipeline_stage.deleted', 'deal.created', 'deal.updated', 'deal.stage_moved', 'deal.deleted', 'deal.restored', 'activity.created', 'activity.updated', 'activity.deleted', 'task.created', 'task.updated', 'task.completed', 'task.deleted', 'crm.bulk_updated', 'crm.exported', 'crm.imported', 'pipeline_settings.updated', 'saved_view.created', 'saved_view.updated', 'saved_view.deleted', 'quota.upserted', 'quota.deleted', 'activity_template.created', 'activity_template.updated', 'activity_template.deleted', 'api_key.created', 'api_key.revoked', 'webhook.created', 'webhook.updated', 'webhook.deleted')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO "audit_logs_new" (
	"id",
	"tenant_id",
	"actor_user_id",
	"actor_role",
	"actor_team_id",
	"action",
	"entity_type",
	"entity_id",
	"diff_summary",
	"correlation_id",
	"ip_hash",
	"user_agent",
	"created_at"
)
SELECT
	"id",
	"tenant_id",
	"actor_user_id",
	"actor_role",
	"actor_team_id",
	"action",
	"entity_type",
	"entity_id",
	"diff_summary",
	"correlation_id",
	"ip_hash",
	"user_agent",
	"created_at"
FROM "audit_logs";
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
CREATE TABLE "rate_limit" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" integer NOT NULL,
	CONSTRAINT "rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "saved_views" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"name" text NOT NULL,
	"filters_json" text DEFAULT '{}' NOT NULL,
	"sort_json" text DEFAULT '{}' NOT NULL,
	"is_shared" integer DEFAULT 0 NOT NULL,
	"is_pinned" integer DEFAULT 0 NOT NULL,
	"owner_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "saved_views_entity_type_check" CHECK ("entity_type" IN ('company', 'contact', 'lead', 'deal', 'task')),
	CONSTRAINT "saved_views_filters_json_check" CHECK (json_valid("filters_json") AND json_type("filters_json") = 'object'),
	CONSTRAINT "saved_views_sort_json_check" CHECK (json_valid("sort_json") AND json_type("sort_json") = 'object'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "saved_views_tenant_entity_owner_idx" ON "saved_views" ("tenant_id","entity_type","owner_user_id");
--> statement-breakpoint
CREATE TABLE "import_jobs" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"status" text NOT NULL,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"error_rows_json" text DEFAULT '[]' NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	"created_by_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "import_jobs_entity_type_check" CHECK ("entity_type" IN ('company', 'contact', 'lead')),
	CONSTRAINT "import_jobs_status_check" CHECK ("status" IN ('preview', 'completed', 'failed')),
	CONSTRAINT "import_jobs_total_rows_check" CHECK ("total_rows" >= 0),
	CONSTRAINT "import_jobs_created_count_check" CHECK ("created_count" >= 0),
	CONSTRAINT "import_jobs_skipped_count_check" CHECK ("skipped_count" >= 0),
	CONSTRAINT "import_jobs_error_rows_json_check" CHECK (json_valid("error_rows_json") AND json_type("error_rows_json") = 'array'),
	CONSTRAINT "import_jobs_request_hash_check" CHECK ("request_hash" IS NULL OR length("request_hash") = 64),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "import_jobs_tenant_idempotency_uidx" ON "import_jobs" ("tenant_id","idempotency_key") WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "import_jobs_tenant_created_idx" ON "import_jobs" ("tenant_id","created_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE TABLE "sales_quotas" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"period_type" text NOT NULL,
	"period_start" text NOT NULL,
	"target_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"team_id" text,
	"owner_user_id" text,
	"created_by_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "sales_quotas_period_type_check" CHECK ("period_type" IN ('month', 'quarter')),
	CONSTRAINT "sales_quotas_period_start_check" CHECK ("period_start" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "sales_quotas_target_cents_check" CHECK (typeof("target_cents") = 'integer' AND "target_cents" >= 0 AND "target_cents" <= 9007199254740991),
	CONSTRAINT "sales_quotas_currency_check" CHECK (length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "sales_quotas_scope_xor_check" CHECK (NOT ("team_id" IS NOT NULL AND "owner_user_id" IS NOT NULL)),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "sales_quotas_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sales_quotas_unique_scope_uidx" ON "sales_quotas" ("tenant_id","period_type","period_start","currency",coalesce("team_id", ''),coalesce("owner_user_id", ''));
--> statement-breakpoint
CREATE TABLE "activity_templates" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"activity_type" text NOT NULL,
	"subject_template" text NOT NULL,
	"body_template" text DEFAULT '' NOT NULL,
	"is_shared" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "activity_templates_type_check" CHECK ("activity_type" IN ('note', 'call', 'email', 'meeting')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX "activity_templates_tenant_shared_idx" ON "activity_templates" ("tenant_id","is_shared","created_by_user_id");
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"scopes_json" text DEFAULT '[]' NOT NULL,
	"last_used_at" integer,
	"revoked_at" integer,
	"created_by_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash"),
	CONSTRAINT "api_keys_scopes_json_check" CHECK (json_valid("scopes_json") AND json_type("scopes_json") = 'array'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX "api_keys_tenant_created_idx" ON "api_keys" ("tenant_id","created_at" DESC);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"events_json" text DEFAULT '[]' NOT NULL,
	"signing_secret_hash" text NOT NULL,
	"secret_prefix" text NOT NULL,
	"is_active" integer DEFAULT 1 NOT NULL,
	"last_delivery_status" integer,
	"last_delivered_at" integer,
	"created_by_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "webhook_endpoints_events_json_check" CHECK (json_valid("events_json") AND json_type("events_json") = 'array'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX "webhook_endpoints_tenant_active_idx" ON "webhook_endpoints" ("tenant_id","is_active");
