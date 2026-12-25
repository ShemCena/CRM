export const workspaceRoleValues = [
  "OWNER",
  "ADMIN",
  "MANAGER",
  "REP",
  "VIEWER",
  "FINANCE",
  "INTEGRATION",
] as const;
export type WorkspaceRole = (typeof workspaceRoleValues)[number];

export const membershipStatusValues = ["ACTIVE", "SUSPENDED"] as const;
export type MembershipStatus = (typeof membershipStatusValues)[number];

export const themePreferenceValues = ["system", "light", "dark"] as const;
export type ThemePreference = (typeof themePreferenceValues)[number];

export const auditActionValues = [
  "tenant.created",
  "tenant.updated",
  "workspace.switched",
  "team.created",
  "team.updated",
  "team.deleted",
  "invite.created",
  "invite.revoked",
  "invite.accepted",
  "member.role_updated",
  "member.team_updated",
  "member.suspended",
  "member.removed",
  "auth.signed_in",
  "auth.signed_out",
  "auth.denied",
  "custom_field.created",
  "custom_field.updated",
  "custom_field.archived",
  "company.created",
  "company.updated",
  "company.deleted",
  "company.restored",
  "contact.created",
  "contact.updated",
  "contact.deleted",
  "contact.restored",
  "lead.created",
  "lead.updated",
  "lead.deleted",
  "lead.restored",
  "lead.converted",
  "pipeline.created",
  "pipeline.updated",
  "pipeline_stage.created",
  "pipeline_stage.updated",
  "pipeline_stage.deleted",
  "deal.created",
  "deal.updated",
  "deal.stage_moved",
  "deal.deleted",
  "deal.restored",
  "activity.created",
  "activity.updated",
  "activity.deleted",
  "task.created",
  "task.updated",
  "task.completed",
  "task.deleted",
  "crm.bulk_updated",
  "crm.exported",
  "crm.imported",
  "pipeline_settings.updated",
  "saved_view.created",
  "saved_view.updated",
  "saved_view.deleted",
  "quota.upserted",
  "quota.deleted",
  "activity_template.created",
  "activity_template.updated",
  "activity_template.deleted",
  "api_key.created",
  "api_key.revoked",
  "webhook.created",
  "webhook.updated",
  "webhook.deleted",
  "webhook_secret.rotated",
  "financial_sync.retried",
  "financial_sync.failed",
  "fintech_event.applied",
  "fintech_event.ignored_stale",
  "fintech_event.rejected",
] as const;
export type AuditAction = (typeof auditActionValues)[number];

export const savedViewEntityValues = [
  "company",
  "contact",
  "lead",
  "deal",
  "task",
] as const;
export type SavedViewEntity = (typeof savedViewEntityValues)[number];

export const importEntityValues = ["company", "contact", "lead"] as const;
export type ImportEntity = (typeof importEntityValues)[number];

export const importJobStatusValues = [
  "preview",
  "completed",
  "failed",
] as const;
export type ImportJobStatus = (typeof importJobStatusValues)[number];

export const quotaPeriodValues = ["month", "quarter"] as const;
export type QuotaPeriod = (typeof quotaPeriodValues)[number];

export const activityTemplateTypeValues = [
  "note",
  "call",
  "email",
  "meeting",
] as const;
export type ActivityTemplateType = (typeof activityTemplateTypeValues)[number];

export const customFieldEntityValues = [
  "company",
  "contact",
  "lead",
  "deal",
] as const;
export type CustomFieldEntity = (typeof customFieldEntityValues)[number];

export const customFieldTypeValues = [
  "text",
  "number",
  "currency",
  "date",
  "boolean",
  "select",
  "multiselect",
  "url",
] as const;
export type CustomFieldType = (typeof customFieldTypeValues)[number];

export const contactLifecycleStatusValues = [
  "lead",
  "mql",
  "sql",
  "opportunity",
  "customer",
  "churned",
] as const;
export type ContactLifecycleStatus =
  (typeof contactLifecycleStatusValues)[number];

export const leadStatusValues = [
  "new",
  "working",
  "qualified",
  "disqualified",
  "converted",
] as const;
export type LeadStatus = (typeof leadStatusValues)[number];

export const dealStatusValues = ["open", "won", "lost"] as const;
export type DealStatus = (typeof dealStatusValues)[number];

export const activityTypeValues = [
  "note",
  "call",
  "email",
  "meeting",
  "status_change",
] as const;
export type ActivityType = (typeof activityTypeValues)[number];

export const taskStatusValues = ["open", "completed", "cancelled"] as const;
export type TaskStatus = (typeof taskStatusValues)[number];

export const taskPriorityValues = ["low", "medium", "high", "urgent"] as const;
export type TaskPriority = (typeof taskPriorityValues)[number];
