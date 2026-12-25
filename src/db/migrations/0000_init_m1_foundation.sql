CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"password" text,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" integer,
	"refresh_token_expires_at" integer,
	"scope" text,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" integer NOT NULL,
	"token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"active_tenant_id" text,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token"),
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("active_tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" integer DEFAULT 0 NOT NULL,
	"image" text,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" integer NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"default_currency" text DEFAULT 'USD' NOT NULL,
	"rep_csv_export_enabled" integer DEFAULT 0 NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "tenants_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "teams_tenant_id_id_uniq" UNIQUE("tenant_id","id"),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"id" text PRIMARY KEY DEFAULT (lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6)))) NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"team_id" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"theme_preference" text DEFAULT 'system' NOT NULL,
	"created_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	"updated_at" integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT "memberships_role_check" CHECK ("role" IN ('OWNER', 'ADMIN', 'MANAGER', 'REP', 'VIEWER', 'INTEGRATION')),
	CONSTRAINT "memberships_status_check" CHECK ("status" IN ('ACTIVE', 'SUSPENDED')),
	CONSTRAINT "memberships_theme_check" CHECK ("theme_preference" IN ('system', 'light', 'dark')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "memberships_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE "workspace_invites" (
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
	CONSTRAINT "workspace_invites_role_check" CHECK ("role" IN ('OWNER', 'ADMIN', 'MANAGER', 'REP', 'VIEWER', 'INTEGRATION')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY ("invited_by_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "workspace_invites_tenant_team_fk" FOREIGN KEY ("tenant_id","team_id") REFERENCES "teams"("tenant_id","id") ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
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
	CONSTRAINT "audit_logs_action_check" CHECK ("action" IN ('tenant.created', 'tenant.updated', 'workspace.switched', 'team.created', 'team.updated', 'team.deleted', 'invite.created', 'invite.revoked', 'invite.accepted', 'member.role_updated', 'member.team_updated', 'member.suspended', 'member.removed', 'auth.signed_in', 'auth.signed_out', 'auth.denied')),
	FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY ("actor_user_id") REFERENCES "user"("id") ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" ("user_id");
--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" ("user_id");
--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");
--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_tenant_user_uidx" ON "memberships" ("tenant_id","user_id");
--> statement-breakpoint
CREATE INDEX "memberships_user_status_idx" ON "memberships" ("user_id","status");
--> statement-breakpoint
CREATE INDEX "memberships_tenant_role_status_idx" ON "memberships" ("tenant_id","role","status");
--> statement-breakpoint
CREATE INDEX "memberships_tenant_team_idx" ON "memberships" ("tenant_id","team_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "teams_tenant_lower_name_uidx" ON "teams" ("tenant_id",lower("name"));
--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_invites_pending_email_uidx" ON "workspace_invites" ("tenant_id","email_normalized") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "workspace_invites_tenant_expires_idx" ON "workspace_invites" ("tenant_id","expires_at" DESC);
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
