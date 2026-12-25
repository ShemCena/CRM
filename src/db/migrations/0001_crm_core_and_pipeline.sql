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
	CONSTRAINT "audit_logs_action_check" CHECK ("action" IN ('tenant.created', 'tenant.updated', 'workspace.switched', 'team.created', 'team.updated', 'team.deleted', 'invite.created', 'invite.revoked', 'invite.accepted', 'member.role_updated', 'member.team_updated', 'member.suspended', 'member.removed', 'auth.signed_in', 'auth.signed_out', 'auth.denied', 'custom_field.created', 'custom_field.updated', 'custom_field.archived', 'company.created', 'company.updated', 'company.deleted', 'company.restored', 'contact.created', 'contact.updated', 'contact.deleted', 'contact.restored', 'lead.created', 'lead.updated', 'lead.deleted', 'lead.restored', 'lead.converted', 'pipeline.created', 'pipeline.updated', 'pipeline_stage.created', 'pipeline_stage.updated', 'pipeline_stage.deleted', 'deal.created', 'deal.updated', 'deal.stage_moved', 'deal.deleted', 'deal.restored', 'activity.created', 'activity.updated', 'activity.deleted', 'task.created', 'task.updated', 'task.completed', 'task.deleted')),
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
CREATE TABLE "custom_field_definitions" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"field_key" text NOT NULL,
	"label" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"field_type" text NOT NULL,
	"is_required" integer DEFAULT 0 NOT NULL,
	"options" text DEFAULT '[]' NOT NULL,
	"default_value" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" integer,
	"created_by_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "custom_field_definitions_entity_type_check" CHECK ("entity_type" IN ('company', 'contact', 'lead', 'deal')),
	CONSTRAINT "custom_field_definitions_field_type_check" CHECK ("field_type" IN ('text', 'number', 'currency', 'date', 'boolean', 'select', 'multiselect', 'url')),
	CONSTRAINT "custom_field_definitions_field_key_check" CHECK (length("field_key") >= 2 AND length("field_key") <= 63 AND substr("field_key", 1, 1) GLOB '[a-z]' AND "field_key" NOT GLOB '*[^a-z0-9_]*'),
	CONSTRAINT "custom_field_definitions_options_check" CHECK (json_valid("options") AND json_type("options") = 'array'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "custom_field_definitions_tenant_entity_key_uidx" ON "custom_field_definitions" ("tenant_id","entity_type","field_key");
--> statement-breakpoint
CREATE INDEX "custom_field_definitions_tenant_entity_order_idx" ON "custom_field_definitions" ("tenant_id","entity_type","archived_at","sort_order","id");
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"industry" text,
	"employee_count" integer,
	"annual_revenue_cents" integer,
	"currency" text DEFAULT 'USD' NOT NULL,
	"website_url" text,
	"owner_user_id" text,
	"team_id" text,
	"custom_fields" text DEFAULT '{}' NOT NULL,
	"external_source" text,
	"external_id" text,
	"created_by_user_id" text NOT NULL,
	"deleted_at" integer,
	"deleted_by_user_id" text,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "companies_tenant_id_id_uniq" UNIQUE("tenant_id","id"),
	CONSTRAINT "companies_employee_count_check" CHECK ("employee_count" IS NULL OR "employee_count" >= 0),
	CONSTRAINT "companies_annual_revenue_cents_check" CHECK ("annual_revenue_cents" IS NULL OR (typeof("annual_revenue_cents") = 'integer' AND "annual_revenue_cents" >= 0 AND "annual_revenue_cents" <= 9007199254740991)),
	CONSTRAINT "companies_currency_check" CHECK (length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "companies_external_pair_check" CHECK (("external_source" IS NULL) = ("external_id" IS NULL)),
	CONSTRAINT "companies_custom_fields_check" CHECK (json_valid("custom_fields") AND json_type("custom_fields") = 'object'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("deleted_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null,
	CONSTRAINT "companies_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "companies_tenant_lower_domain_uidx" ON "companies" ("tenant_id",lower("domain")) WHERE "domain" IS NOT NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "companies_tenant_external_uidx" ON "companies" ("tenant_id","external_source","external_id") WHERE "external_source" IS NOT NULL AND "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "companies_tenant_created_id_idx" ON "companies" ("tenant_id","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "companies_tenant_team_created_idx" ON "companies" ("tenant_id","team_id","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "companies_tenant_owner_created_idx" ON "companies" ("tenant_id","owner_user_id","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"company_id" text,
	"first_name" text NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"email" text,
	"phone" text,
	"job_title" text,
	"lifecycle_status" text DEFAULT 'lead' NOT NULL,
	"owner_user_id" text,
	"team_id" text,
	"custom_fields" text DEFAULT '{}' NOT NULL,
	"external_source" text,
	"external_id" text,
	"created_by_user_id" text NOT NULL,
	"deleted_at" integer,
	"deleted_by_user_id" text,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "contacts_tenant_id_id_uniq" UNIQUE("tenant_id","id"),
	CONSTRAINT "contacts_lifecycle_status_check" CHECK ("lifecycle_status" IN ('lead', 'mql', 'sql', 'opportunity', 'customer', 'churned')),
	CONSTRAINT "contacts_external_pair_check" CHECK (("external_source" IS NULL) = ("external_id" IS NULL)),
	CONSTRAINT "contacts_custom_fields_check" CHECK (json_valid("custom_fields") AND json_type("custom_fields") = 'object'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("deleted_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null,
	CONSTRAINT "contacts_tenant_company_fk" FOREIGN KEY ("tenant_id","company_id") REFERENCES "companies"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "contacts_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_tenant_lower_email_uidx" ON "contacts" ("tenant_id",lower("email")) WHERE "email" IS NOT NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_tenant_external_uidx" ON "contacts" ("tenant_id","external_source","external_id") WHERE "external_source" IS NOT NULL AND "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "contacts_tenant_company_idx" ON "contacts" ("tenant_id","company_id") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "contacts_tenant_lifecycle_created_idx" ON "contacts" ("tenant_id","lifecycle_status","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "contacts_tenant_team_created_idx" ON "contacts" ("tenant_id","team_id","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "contacts_tenant_owner_created_idx" ON "contacts" ("tenant_id","owner_user_id","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "contacts_tenant_created_id_idx" ON "contacts" ("tenant_id","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "pipelines" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_default" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"archived_at" integer,
	"created_by_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "pipelines_tenant_id_id_uniq" UNIQUE("tenant_id","id"),
	CONSTRAINT "pipelines_currency_check" CHECK (length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "pipelines_tenant_lower_name_uidx" ON "pipelines" ("tenant_id",lower("name"));
--> statement-breakpoint
CREATE UNIQUE INDEX "pipelines_tenant_default_uidx" ON "pipelines" ("tenant_id") WHERE "is_default" = 1 AND "archived_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "pipeline_stages" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"pipeline_id" text NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"probability" integer DEFAULT 0 NOT NULL,
	"is_won" integer DEFAULT 0 NOT NULL,
	"is_lost" integer DEFAULT 0 NOT NULL,
	"color" text DEFAULT 'slate' NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "pipeline_stages_tenant_pipeline_id_uniq" UNIQUE("tenant_id","pipeline_id","id"),
	CONSTRAINT "pipeline_stages_probability_check" CHECK ("probability" >= 0 AND "probability" <= 100),
	CONSTRAINT "pipeline_stages_terminal_check" CHECK (NOT ("is_won" = 1 AND "is_lost" = 1)),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "pipeline_stages_tenant_pipeline_fk" FOREIGN KEY ("tenant_id","pipeline_id") REFERENCES "pipelines"("tenant_id","id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_stages_tenant_pipeline_lower_name_uidx" ON "pipeline_stages" ("tenant_id","pipeline_id",lower("name"));
--> statement-breakpoint
CREATE INDEX "pipeline_stages_tenant_pipeline_order_idx" ON "pipeline_stages" ("tenant_id","pipeline_id","sort_order","id");
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"pipeline_id" text NOT NULL,
	"stage_id" text NOT NULL,
	"company_id" text,
	"primary_contact_id" text,
	"title" text NOT NULL,
	"value_cents" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"expected_close_date" text,
	"stage_entered_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"closed_at" integer,
	"lost_reason" text,
	"owner_user_id" text,
	"team_id" text,
	"custom_fields" text DEFAULT '{}' NOT NULL,
	"external_source" text,
	"external_id" text,
	"created_by_user_id" text NOT NULL,
	"deleted_at" integer,
	"deleted_by_user_id" text,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "deals_tenant_id_id_uniq" UNIQUE("tenant_id","id"),
	CONSTRAINT "deals_status_check" CHECK ("status" IN ('open', 'won', 'lost')),
	CONSTRAINT "deals_value_cents_check" CHECK (typeof("value_cents") = 'integer' AND "value_cents" >= 0 AND "value_cents" <= 9007199254740991),
	CONSTRAINT "deals_currency_check" CHECK (length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "deals_external_pair_check" CHECK (("external_source" IS NULL) = ("external_id" IS NULL)),
	CONSTRAINT "deals_closed_at_check" CHECK (("status" = 'open') = ("closed_at" IS NULL)),
	CONSTRAINT "deals_custom_fields_check" CHECK (json_valid("custom_fields") AND json_type("custom_fields") = 'object'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("deleted_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null,
	CONSTRAINT "deals_tenant_pipeline_fk" FOREIGN KEY ("tenant_id","pipeline_id") REFERENCES "pipelines"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "deals_tenant_pipeline_stage_fk" FOREIGN KEY ("tenant_id","pipeline_id","stage_id") REFERENCES "pipeline_stages"("tenant_id","pipeline_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "deals_tenant_company_fk" FOREIGN KEY ("tenant_id","company_id") REFERENCES "companies"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "deals_tenant_primary_contact_fk" FOREIGN KEY ("tenant_id","primary_contact_id") REFERENCES "contacts"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "deals_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "deals_tenant_external_uidx" ON "deals" ("tenant_id","external_source","external_id") WHERE "external_source" IS NOT NULL AND "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "deals_tenant_pipeline_stage_pos_idx" ON "deals" ("tenant_id","pipeline_id","stage_id","position","id") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "deals_tenant_status_close_idx" ON "deals" ("tenant_id","status","expected_close_date") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "deals_tenant_company_idx" ON "deals" ("tenant_id","company_id") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "deals_tenant_team_created_idx" ON "deals" ("tenant_id","team_id","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "deals_tenant_owner_created_idx" ON "deals" ("tenant_id","owner_user_id","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "deals_tenant_stage_entered_idx" ON "deals" ("tenant_id","status","stage_entered_at") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"email" text,
	"phone" text,
	"company_name" text,
	"company_domain" text,
	"job_title" text,
	"source" text,
	"estimated_value_cents" integer,
	"currency" text DEFAULT 'USD' NOT NULL,
	"disqualified_reason" text,
	"owner_user_id" text,
	"team_id" text,
	"custom_fields" text DEFAULT '{}' NOT NULL,
	"external_source" text,
	"external_id" text,
	"converted_at" integer,
	"converted_by_user_id" text,
	"converted_company_id" text,
	"converted_contact_id" text,
	"converted_deal_id" text,
	"created_by_user_id" text NOT NULL,
	"deleted_at" integer,
	"deleted_by_user_id" text,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "leads_tenant_id_id_uniq" UNIQUE("tenant_id","id"),
	CONSTRAINT "leads_status_check" CHECK ("status" IN ('new', 'working', 'qualified', 'disqualified', 'converted')),
	CONSTRAINT "leads_estimated_value_cents_check" CHECK ("estimated_value_cents" IS NULL OR (typeof("estimated_value_cents") = 'integer' AND "estimated_value_cents" >= 0 AND "estimated_value_cents" <= 9007199254740991)),
	CONSTRAINT "leads_currency_check" CHECK (length("currency") = 3 AND "currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "leads_external_pair_check" CHECK (("external_source" IS NULL) = ("external_id" IS NULL)),
	CONSTRAINT "leads_converted_at_check" CHECK (("status" = 'converted') = ("converted_at" IS NOT NULL)),
	CONSTRAINT "leads_custom_fields_check" CHECK (json_valid("custom_fields") AND json_type("custom_fields") = 'object'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("converted_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("deleted_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null,
	CONSTRAINT "leads_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "leads_tenant_converted_company_fk" FOREIGN KEY ("tenant_id","converted_company_id") REFERENCES "companies"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "leads_tenant_converted_contact_fk" FOREIGN KEY ("tenant_id","converted_contact_id") REFERENCES "contacts"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "leads_tenant_converted_deal_fk" FOREIGN KEY ("tenant_id","converted_deal_id") REFERENCES "deals"("tenant_id","id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "leads_tenant_external_uidx" ON "leads" ("tenant_id","external_source","external_id") WHERE "external_source" IS NOT NULL AND "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "leads_tenant_status_created_idx" ON "leads" ("tenant_id","status","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "leads_tenant_team_status_created_idx" ON "leads" ("tenant_id","team_id","status","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "leads_tenant_owner_status_created_idx" ON "leads" ("tenant_id","owner_user_id","status","created_at" DESC,"id" DESC) WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "leads_tenant_lower_email_idx" ON "leads" ("tenant_id",lower("email")) WHERE "email" IS NOT NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE "activities" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"activity_type" text NOT NULL,
	"subject" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"occurred_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"company_id" text,
	"contact_id" text,
	"lead_id" text,
	"deal_id" text,
	"actor_user_id" text,
	"team_id" text,
	"metadata" text DEFAULT '{}' NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "activities_type_check" CHECK ("activity_type" IN ('note', 'call', 'email', 'meeting', 'status_change')),
	CONSTRAINT "activities_single_target_check" CHECK ((("company_id" IS NOT NULL) + ("contact_id" IS NOT NULL) + ("lead_id" IS NOT NULL) + ("deal_id" IS NOT NULL)) = 1),
	CONSTRAINT "activities_metadata_check" CHECK (json_valid("metadata") AND json_type("metadata") = 'object'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "activities_tenant_company_fk" FOREIGN KEY ("tenant_id","company_id") REFERENCES "companies"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "activities_tenant_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "contacts"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "activities_tenant_lead_fk" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "leads"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "activities_tenant_deal_fk" FOREIGN KEY ("tenant_id","deal_id") REFERENCES "deals"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "activities_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX "activities_tenant_company_occurred_idx" ON "activities" ("tenant_id","company_id","occurred_at" DESC,"id" DESC) WHERE "company_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "activities_tenant_contact_occurred_idx" ON "activities" ("tenant_id","contact_id","occurred_at" DESC,"id" DESC) WHERE "contact_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "activities_tenant_lead_occurred_idx" ON "activities" ("tenant_id","lead_id","occurred_at" DESC,"id" DESC) WHERE "lead_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "activities_tenant_deal_occurred_idx" ON "activities" ("tenant_id","deal_id","occurred_at" DESC,"id" DESC) WHERE "deal_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "activities_tenant_occurred_idx" ON "activities" ("tenant_id","occurred_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"due_at" integer,
	"completed_at" integer,
	"completed_by_user_id" text,
	"company_id" text,
	"contact_id" text,
	"lead_id" text,
	"deal_id" text,
	"owner_user_id" text,
	"team_id" text,
	"created_by_user_id" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "tasks_status_check" CHECK ("status" IN ('open', 'completed', 'cancelled')),
	CONSTRAINT "tasks_priority_check" CHECK ("priority" IN ('low', 'medium', 'high', 'urgent')),
	CONSTRAINT "tasks_single_target_check" CHECK ((("company_id" IS NOT NULL) + ("contact_id" IS NOT NULL) + ("lead_id" IS NOT NULL) + ("deal_id" IS NOT NULL)) <= 1),
	CONSTRAINT "tasks_completed_at_check" CHECK (("status" = 'completed') = ("completed_at" IS NOT NULL)),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("completed_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null,
	FOREIGN KEY ("owner_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("created_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "tasks_tenant_company_fk" FOREIGN KEY ("tenant_id","company_id") REFERENCES "companies"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "tasks_tenant_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "contacts"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "tasks_tenant_lead_fk" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "leads"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "tasks_tenant_deal_fk" FOREIGN KEY ("tenant_id","deal_id") REFERENCES "deals"("tenant_id","id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "tasks_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX "tasks_tenant_status_due_idx" ON "tasks" ("tenant_id","status","due_at","id");
--> statement-breakpoint
CREATE INDEX "tasks_tenant_owner_status_due_idx" ON "tasks" ("tenant_id","owner_user_id","status","due_at","id");
--> statement-breakpoint
CREATE INDEX "tasks_tenant_team_status_due_idx" ON "tasks" ("tenant_id","team_id","status","due_at","id");
--> statement-breakpoint
CREATE INDEX "tasks_tenant_company_idx" ON "tasks" ("tenant_id","company_id") WHERE "company_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "tasks_tenant_contact_idx" ON "tasks" ("tenant_id","contact_id") WHERE "contact_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "tasks_tenant_lead_idx" ON "tasks" ("tenant_id","lead_id") WHERE "lead_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "tasks_tenant_deal_idx" ON "tasks" ("tenant_id","deal_id") WHERE "deal_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"operation" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"response_status" integer NOT NULL,
	"response_body" text NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"expires_at" integer NOT NULL,
	CONSTRAINT "idempotency_keys_request_hash_check" CHECK (length("request_hash") = 64),
	CONSTRAINT "idempotency_keys_response_body_check" CHECK (json_valid("response_body") AND json_type("response_body") = 'object'),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_keys_tenant_op_key_uidx" ON "idempotency_keys" ("tenant_id","operation","idempotency_key");
--> statement-breakpoint
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys" ("expires_at");
