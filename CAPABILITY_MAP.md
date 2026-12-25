# CAPABILITY_MAP.md — Multi-Tenant B2B Sales CRM (v1)

> Locked scope: Multi-tenant B2B Sales CRM. Fixed core entities + typed `JSONB` custom fields. Manual activity logging in v1. Zero public unauthenticated CRM entrypoints and zero AI features in v1.
> **UI Direction (Locked — Concept #3):** Light Matte primary default (`#F7F8FA` canvas / `#FCFCFD` surfaces / `#F1F3F5` rail, Cobalt `#2563EB`, `Inter` + `tabular-nums`, Midday 4-card KPI strip + question-titled charts + actionable triage panel). Dark Matte remains available via user toggle.
> **Cross-Project Seam:** Planned **Fintech Integration** (`INTEGRATION` scoped API keys, HMAC-SHA256 inbound/outbound webhooks with idempotency keys, and `external_source` / `external_id` mapping on `companies`/`contacts`/`deals` — default scheduled in M4 alongside `import-export`, expandable earlier on approval).
> Cross-cutting UI infrastructure (Light/Dark matte tokens + 3-zone shell + responsive Table/Card-stack + Overlay Drawer) ships inside **M1** alongside modules 1–4.

## 13-Module Capability Matrix

| # | Module ID | Milestone | Core Responsibility | Key Entities / Artifacts | RBAC & Scope Notes |
|---|---|---|---|---|---|
| 1 | `core-config` | M1 | Env validation (`zod`), Drizzle/Postgres pool, typed `AppError` envelope, correlation-ID logger, cursor pagination, security headers, health probe | `env.ts`, `errors.ts`, `logger.ts`, `pagination.ts`, `crypto.ts`, `GET /api/health` | Liveness probe returns `{ status: "ok" }` only; no secrets/versions leaked |
| 2 | `auth-rbac` | M1 | Better Auth sessions (`HttpOnly`/`Secure`/`SameSite=Lax`), 6-role RBAC matrix, `team_id` scoping, deny-by-default route guards | `user`, `session`, `account`, `verification`, `permissions.ts`, `guards.ts` | Roles: `OWNER\|ADMIN\|MANAGER\|REP\|VIEWER\|INTEGRATION`; `404` cross-tenant, `403` in-tenant |
| 3 | `workspaces-settings` | M1 | Tenant metadata/policies, workspace switcher, teams CRUD, member roles/teams, hashed invites, per-member theme preference | `tenants`, `teams`, `memberships`, `workspace_invites` | `rep_csv_export_enabled` defaults `false`; last-`OWNER` invariant; `INTEGRATION` API keys deferred post-v1 |
| 4 | `audit-compliance` | M1 | Append-only immutable audit log, secret/PII redaction, cursor-paginated feed, atomic mutation logging | `audit_logs` (SQLite/D1 `BEFORE UPDATE`/`BEFORE DELETE` `RAISE(ABORT)` triggers), `redactor.ts` | `audit:read` restricted to `OWNER\|ADMIN` in M1; zero raw tokens/emails/IPs |
| 5 | `custom-fields` | M2 | Typed `JSONB` field definitions (`text\|number\|currency\|date\|boolean\|select\|multiselect\|url`), compiled per-tenant `zod` validator | `custom_field_definitions`, entity `custom_fields jsonb` + GIN index | Schema writes: `OWNER\|ADMIN`; values validated server-side on every write |
| 6 | `companies` | M2 | B2B Account CRUD, domain dedupe per tenant, owner/team assignment, Table v8 + overlay drawer + mobile card stack | `companies` | `OWNER\|ADMIN\|VIEWER`: tenant; `MANAGER`: `team_id`; `REP`: own (`owner_user_id`) |
| 7 | `contacts` | M2 | Person CRUD linked to `companies`, lifecycle status, masked PII in logs, quick-create & inline edit | `contacts` | Mirrors `companies` scoping; `VIEWER` read-only |
| 8 | `leads` | M2 | Prospect intake (`new\|working\|qualified\|disqualified`), atomic idempotent conversion (`Lead -> Company + Contact + Deal`) | `leads`, idempotency key table/column | Mirrors `companies` scoping; conversion runs in single DB transaction + audit event |
| 9 | `pipelines-deals` | M3 | Pipelines & ordered stages, Deal CRUD (minor-unit amount, currency, close date, probability), `@dnd-kit` Kanban + table toggle | `pipelines`, `pipeline_stages`, `deals` | Pipeline config: `OWNER\|ADMIN`; deal stage moves scoped & audited |
| 10 | `activities-tasks` | M3 | Manual v1 activity logging (`note\|call\|email\|meeting`), polymorphic timeline, tasks with due dates/status | `activities`, `tasks` | Polymorphic parent validated inside same `tenant_id` (`404` cross-tenant) |
| 11 | `search-command` | M4 | Tenant-scoped global search (`cmdk` `Cmd+K`/`Ctrl+K`), keyboard navigation, recent items, `nuqs` URL-synced filters | `GET /api/workspaces/[tenantId]/search`, `command-palette.tsx` | Every result filtered by `tenant_id` + role/`team_id` scope before return |
| 12 | `import-export` | M4 | Idempotent CSV import (dry-run preview + row errors); cursor-streamed CSV export with formula-injection neutralization | `import_jobs`, `GET .../export.csv` | `REP` CSV export **disabled by default (`403`)** unless tenant policy enabled; `VIEWER`/`INTEGRATION` `403`; audited |
| 13 | `reports-dashboards` | M5 | Workspace KPIs, stage funnel, win rate, velocity, team/rep rollups (Concept #3 Midday 4-card KPI strip + question-titled charts + triage panel) | Aggregate read queries + dashboard cards | Strictly tenant/team scoped; zero unindexed full-table scans |
| 14 | `fintech-integration` | M4 (default) | Scoped `INTEGRATION` API keys (hashed, prefix-only), SSRF-pinned HTTPS outbound webhooks + HMAC-SHA256 inbound events, idempotency keys, `(tenant_id, external_source, external_id)` entity sync mapping | `api_keys`, `webhook_endpoints`, `webhook_deliveries`, `idempotency_keys` | `OWNER\|ADMIN` manage keys/webhooks; `INTEGRATION` limited to explicit scopes; zero raw financial PII/PAN/secrets in logs or audit |

## Build Order

```text
M1 (Foundation Walking Skeleton): core-config -> auth-rbac -> audit-compliance -> workspaces-settings (+ 3-zone matte shell)
M2 (Core Records):                custom-fields -> companies -> contacts -> leads (with external_source/external_id + minor-unit currency)
M3 (Revenue Workflow):            pipelines-deals (@dnd-kit) -> activities-tasks
M4 (Power Ops & Fintech Seam):    search-command (cmdk) -> import-export -> fintech-integration (API keys + HMAC webhooks + idempotency)
M5 (Analytics & Concept #3 Home): reports-dashboards
```

## Explicitly Out of Scope (v1)
- Public unauthenticated CRM endpoints, marketing site, or self-service public signup.
- AI features (copilots, enrichment, scoring, summarization).
- Automated email/calendar/phone sync (manual activity logging only).
- Raw payment card (PAN/CVV) storage or bank-ledger execution (CRM stores metadata & sync refs only — ledger/settlement lives in the Fintech project).
