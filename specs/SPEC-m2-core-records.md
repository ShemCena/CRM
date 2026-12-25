# SPEC-m2-core-records: M2 Core Records Specification

> Modules covered: `custom-fields`, `companies`, `contacts`, `leads` (+ shared `idempotency_keys` table reused by M4 `fintech-integration`).
> Status: **DRAFT — Awaiting SDD Approval before implementation.**
> Dependencies: M1 foundation (`core-config`, `auth-rbac`, `workspaces-settings`, `audit-compliance`, 3-zone matte shell). No new runtime dependencies required (charts/Recharts deferred to M5; `@dnd-kit` deferred to M3).

## 1. Objective & Scope

Deliver the four core B2B CRM record modules inside the existing M1 modular monolith (`route.ts` -> `service.ts` -> `repository.ts`), enforcing strict multi-tenant isolation (`404` cross-tenant, `403` in-tenant), 6-role + `team_id`/owner data scoping, typed `JSONB` custom fields validated server-side, atomic audited mutations, and Fintech-ready data contracts.

### In Scope (M2)
- `custom-fields`: Per-tenant schema definitions for `company | contact | lead` (`text | number | currency | date | boolean | select | multiselect | url`), compiled runtime `zod` validator cached/keyed per `(tenant_id, entity_type, updated_at)`.
- `companies`: B2B Account CRUD, per-tenant domain deduplication, owner/team assignment, soft delete/restore, Fintech sync refs, minor-unit annual revenue.
- `contacts`: Person CRUD optionally linked to `companies` (same-tenant composite FK), lifecycle status, per-tenant email deduplication, PII-redacted audit diffs, Fintech sync refs.
- `leads`: Prospect intake (`new | working | qualified | disqualified | converted`), qualification/disqualification, atomic idempotent conversion (`Lead -> Company + Contact [+ Deal in M3]`), minor-unit estimated value, Fintech sync refs.
- `idempotency_keys`: Tenant-scoped transactional idempotency ledger used by Lead conversion now and reused by M4 Fintech sync/webhooks.
- **UI Concept #3 Alignment:** Light Matte primary default (`--bg-canvas: #f7f8fa`, `--bg-surface: #fcfcfd`, `--bg-muted: #f1f3f5`, `--border-subtle: #e3e8ee`, Cobalt `--accent-primary: #2563eb`, `Inter` + `tabular-nums`; Dark Matte toggle preserved), compact 4-card Midday-style KPI strip scoped to caller visibility, triage filter chips (`nuqs` URL-synced), desktop TanStack Table v8 + overlay `DetailDrawer`, mobile card-stack default, actionable empty states, inline validation, and keyboard shortcuts.

### Out of Scope (Deferred)
- `pipelines`, `pipeline_stages`, `deals`, and `@dnd-kit` Kanban board (**M3**).
- `activities` and `tasks` polymorphic timeline (**M3**).
- Global `cmdk` search indexing over core records, CSV import/export, `api_keys`, outbound/inbound HMAC webhooks (**M4**).
- Dashboard charts/rollups (**M5**).
- Hard-delete endpoints (soft-delete only in v1), AI enrichment/scoring, email/calendar sync, PAN/CVV/bank credential storage.

### Fintech Interoperability Invariants Carried Into M2
- **Money:** All monetary columns use PostgreSQL `bigint` minor units (`*_cents`) paired with ISO 4217 `currency char(3)` (never `float`/`numeric` drift in JS). Custom field `currency` values store `{ amountCents: integer, currency: "XXX" }`.
- **External sync keys:** `companies`, `contacts`, and `leads` include nullable `external_source text` + `external_id text` with a DB `CHECK` ensuring both are null or both are non-null, plus a partial unique index on `(tenant_id, external_source, external_id)`.
- **Idempotency:** `POST .../leads/[leadId]/convert` accepts `Idempotency-Key` header (required for retry-safe clients; optional-or-required policy noted in Section 7) backed by `idempotency_keys` in the same DB transaction.
- **PII & financial safety:** All M2 `audit_logs.diff_summary` payloads pass through existing `buildDiffSummary()` / `redactAuditDiff()` (`src/modules/audit/redactor.ts`), redacting raw emails, phones, tokens, secrets, and card-like keys. Zero raw contact emails/phones in structured logs.

---

## 2. Exact Drizzle Schema Additions (`src/db/schema/`)

### 2.1 M1 Enum & Schema Compatibility Notes
1. **`audit_action` pgEnum expansion (`src/db/schema/enums.ts`):** M1 defines 16 values. M2 **must append** new values via non-breaking `ALTER TYPE "audit_action" ADD VALUE IF NOT EXISTS ...` in the M2 migration (never recreate/drop the enum). **PostgreSQL caveat:** `ALTER TYPE ... ADD VALUE` cannot be referenced inside the same transaction block that adds it; keep the enum additions in a standalone migration statement/file before any seed or insert referencing them.
2. **New `audit_action` values added by M2:**
   - `custom_field.created`, `custom_field.updated`, `custom_field.archived`
   - `company.created`, `company.updated`, `company.deleted`, `company.restored`
   - `contact.created`, `contact.updated`, `contact.deleted`, `contact.restored`
   - `lead.created`, `lead.updated`, `lead.deleted`, `lead.restored`, `lead.converted`
3. **`teams` composite FK target:** Already exists in M1 as `unique("teams_tenant_id_id_uniq").on(table.tenantId, table.id)` in `src/db/schema/workspace.ts` — reuse directly for `(tenant_id, team_id) -> teams(tenant_id, id)`.
4. **`owner_user_id` FK & M1 member-removal interaction:**
   - M1 `memberships` has `uniqueIndex("memberships_tenant_user_uidx").on(table.tenantId, table.userId)` (no named `unique()` constraint).
   - **Recommended M2 FK:** `owner_user_id text NULL REFERENCES user(id) ON DELETE RESTRICT` (avoids Postgres `<15` `SET NULL` wiping `tenant_id` on composite FK delete and avoids blocking M1 `DELETE /members/[membershipId]`), paired with a mandatory **service-layer check** asserting `owner_user_id` has an `ACTIVE` membership in `tenant_id` on every create/update.
   - Alternative (stricter DB FK): add `unique("memberships_tenant_user_uniq")` + composite FK `(tenant_id, owner_user_id) -> memberships(tenant_id, user_id) ON DELETE RESTRICT`, and update M1 `removeMember` to require reassignment (`409`) first. Flagged in Section 7 Open Questions.
5. **`bigint` JS safety:** Define Drizzle `bigint("annual_revenue_cents", { mode: "number" })` with Zod `Number.isSafeInteger` cap (`<= 9_007_199_254_740_991` ≈ $90T) + DB `CHECK (... >= 0)` for clean JSON DTO serialization without `BigInt` stringify failures; revisit if multi-quadrillion FX minor units are ever required.
6. **`src/db/schema/index.ts`:** Re-export `./custom-fields`, `./crm`, and `./idempotency`.

### 2.2 New Enums (`src/db/schema/enums.ts`)
- `custom_field_entity`: `'company' | 'contact' | 'lead'`
- `custom_field_type`: `'text' | 'number' | 'currency' | 'date' | 'boolean' | 'select' | 'multiselect' | 'url'`
- `contact_lifecycle_status`: `'lead' | 'mql' | 'sql' | 'opportunity' | 'customer' | 'churned'`
- `lead_status`: `'new' | 'working' | 'qualified' | 'disqualified' | 'converted'`

### 2.3 `custom_field_definitions` (`src/db/schema/custom-fields.ts`)
| Column | Type / Constraint | Notes |
|---|---|---|
| `id` | `uuid PK defaultRandom()` | |
| `tenant_id` | `uuid NOT NULL FK -> tenants.id CASCADE` | |
| `entity_type` | `custom_field_entity NOT NULL` | `company \| contact \| lead` |
| `field_key` | `text NOT NULL` | Immutable after create; `^[a-z][a-z0-9_]{1,62}$` |
| `label` | `text NOT NULL` | Display label (`1..80` chars) |
| `description` | `text NOT NULL DEFAULT ''` | Helper text (`0..240` chars) |
| `field_type` | `custom_field_type NOT NULL` | Immutable after create (prevents JSONB type drift) |
| `is_required` | `boolean NOT NULL DEFAULT false` | Enforced on create/update of active fields |
| `options` | `jsonb NOT NULL DEFAULT '[]'::jsonb` | `Array<{ value: string; label: string; color?: string }>` for `select \| multiselect`; `[]` otherwise |
| `default_value` | `jsonb NULL` | Validated against `field_type` on save |
| `sort_order` | `integer NOT NULL DEFAULT 0` | Display order in drawer/forms |
| `archived_at` | `timestamptz NULL` | Soft-archive (preserves historical labels for existing JSONB rows) |
| `created_by_user_id` | `text NOT NULL FK -> user.id RESTRICT` | |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |
| `updated_at` | `timestamptz NOT NULL DEFAULT now()` | Used in validator cache key |

Indexes & Constraints:
- `UNIQUE (tenant_id, entity_type, field_key)` *(non-partial: archived keys cannot be recreated with an incompatible type)*
- `INDEX (tenant_id, entity_type, archived_at, sort_order, id)`
- `CHECK (field_key ~ '^[a-z][a-z0-9_]{1,62}$')`
- `CHECK (jsonb_typeof(options) = 'array')`
- Max active definitions per `(tenant_id, entity_type)`: `50` (enforced in service, `409 LIMIT_EXCEEDED`).

### 2.4 `companies` (`src/db/schema/crm.ts`)
| Column | Type / Constraint | Notes |
|---|---|---|
| `id` | `uuid PK defaultRandom()` | |
| `tenant_id` | `uuid NOT NULL FK -> tenants.id CASCADE` | |
| `name` | `text NOT NULL` | `1..160` chars |
| `domain` | `text NULL` | Normalized lowercase hostname (no protocol/path) |
| `industry` | `text NULL` | `0..80` chars |
| `employee_count` | `integer NULL` | `CHECK (employee_count IS NULL OR employee_count >= 0)` |
| `annual_revenue_cents` | `bigint({ mode: "number" }) NULL` | `CHECK (annual_revenue_cents IS NULL OR annual_revenue_cents >= 0)` |
| `currency` | `char(3) NOT NULL DEFAULT 'USD'` | ISO 4217 uppercase; defaulted from `tenants.default_currency` in service |
| `website_url` | `text NULL` | `https://` or `http://` only |
| `owner_user_id` | `text NULL FK -> user.id RESTRICT` | Verified active member of `tenant_id` in service |
| `team_id` | `uuid NULL` | Composite FK `(tenant_id, team_id) -> teams(tenant_id, id)` |
| `custom_fields` | `jsonb NOT NULL DEFAULT '{}'::jsonb` | Validated by compiled tenant validator |
| `external_source` | `text NULL` | e.g. `'fintech'` (paired with `external_id`) |
| `external_id` | `text NULL` | External system immutable record ID |
| `created_by_user_id` | `text NOT NULL FK -> user.id RESTRICT` | |
| `deleted_at` | `timestamptz NULL` | Soft delete |
| `deleted_by_user_id` | `text NULL FK -> user.id SET NULL` | |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |
| `updated_at` | `timestamptz NOT NULL DEFAULT now()` | |

Indexes & Constraints:
- `UNIQUE (tenant_id, id)` *(target for `contacts` & `leads` composite FKs)*
- `UNIQUE (tenant_id, lower(domain)) WHERE domain IS NOT NULL AND deleted_at IS NULL`
- `UNIQUE (tenant_id, external_source, external_id) WHERE external_source IS NOT NULL AND external_id IS NOT NULL` *(intentionally omits `deleted_at IS NULL` to prevent sync resurrection forks — see Open Questions)*
- `CHECK ((external_source IS NULL) = (external_id IS NULL))`
- `CHECK (currency ~ '^[A-Z]{3}$')`
- `CHECK (jsonb_typeof(custom_fields) = 'object')`
- `INDEX (tenant_id, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, team_id, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, owner_user_id, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `GIN INDEX (custom_fields jsonb_path_ops)` *(accelerates `@>` containment filtering on custom fields)*

### 2.5 `contacts` (`src/db/schema/crm.ts`)
| Column | Type / Constraint | Notes |
|---|---|---|
| `id` | `uuid PK defaultRandom()` | |
| `tenant_id` | `uuid NOT NULL FK -> tenants.id CASCADE` | |
| `company_id` | `uuid NULL` | Composite FK `(tenant_id, company_id) -> companies(tenant_id, id)` |
| `first_name` | `text NOT NULL` | `1..80` chars |
| `last_name` | `text NOT NULL DEFAULT ''` | `0..80` chars |
| `email` | `text NULL` | Trimmed lowercase |
| `phone` | `text NULL` | Masked/redacted in logs & audit diffs (`0..40` chars) |
| `job_title` | `text NULL` | `0..120` chars |
| `lifecycle_status` | `contact_lifecycle_status NOT NULL DEFAULT 'lead'` | |
| `owner_user_id` | `text NULL FK -> user.id RESTRICT` | Verified active member of `tenant_id` in service |
| `team_id` | `uuid NULL` | Composite FK `(tenant_id, team_id) -> teams(tenant_id, id)` |
| `custom_fields` | `jsonb NOT NULL DEFAULT '{}'::jsonb` | |
| `external_source` | `text NULL` | |
| `external_id` | `text NULL` | |
| `created_by_user_id` | `text NOT NULL FK -> user.id RESTRICT` | |
| `deleted_at` | `timestamptz NULL` | Soft delete |
| `deleted_by_user_id` | `text NULL FK -> user.id SET NULL` | |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |
| `updated_at` | `timestamptz NOT NULL DEFAULT now()` | |

Indexes & Constraints:
- `UNIQUE (tenant_id, id)` *(target for `leads.converted_contact_id` composite FK)*
- `UNIQUE (tenant_id, lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL`
- `UNIQUE (tenant_id, external_source, external_id) WHERE external_source IS NOT NULL AND external_id IS NOT NULL`
- `CHECK ((external_source IS NULL) = (external_id IS NULL))`
- `CHECK (jsonb_typeof(custom_fields) = 'object')`
- `INDEX (tenant_id, company_id) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, lifecycle_status, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, team_id, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, owner_user_id, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `GIN INDEX (custom_fields jsonb_path_ops)`

### 2.6 `leads` (`src/db/schema/crm.ts`)
| Column | Type / Constraint | Notes |
|---|---|---|
| `id` | `uuid PK defaultRandom()` | |
| `tenant_id` | `uuid NOT NULL FK -> tenants.id CASCADE` | |
| `status` | `lead_status NOT NULL DEFAULT 'new'` | |
| `first_name` | `text NOT NULL` | `1..80` chars |
| `last_name` | `text NOT NULL DEFAULT ''` | `0..80` chars |
| `email` | `text NULL` | Normalized lowercase; redacted in logs/audit |
| `phone` | `text NULL` | Redacted in logs/audit |
| `company_name` | `text NULL` | Free-text until converted (`0..160` chars) |
| `company_domain` | `text NULL` | Normalized hostname for dedupe match during conversion |
| `job_title` | `text NULL` | `0..120` chars |
| `source` | `text NULL` | e.g. `'inbound_web' \| 'referral' \| 'outbound' \| 'partner' \| 'fintech'` |
| `estimated_value_cents` | `bigint({ mode: "number" }) NULL` | `CHECK (... IS NULL OR ... >= 0)` |
| `currency` | `char(3) NOT NULL DEFAULT 'USD'` | ISO 4217 uppercase |
| `disqualified_reason` | `text NULL` | `0..240` chars (cleared if reopened) |
| `owner_user_id` | `text NULL FK -> user.id RESTRICT` | Verified active member of `tenant_id` in service |
| `team_id` | `uuid NULL` | Composite FK `(tenant_id, team_id) -> teams(tenant_id, id)` |
| `custom_fields` | `jsonb NOT NULL DEFAULT '{}'::jsonb` | |
| `external_source` | `text NULL` | Optional sync intake ref |
| `external_id` | `text NULL` | |
| `converted_at` | `timestamptz NULL` | Non-null iff `status = 'converted'` |
| `converted_by_user_id` | `text NULL FK -> user.id SET NULL` | |
| `converted_company_id` | `uuid NULL` | Composite FK `(tenant_id, converted_company_id) -> companies(tenant_id, id)` |
| `converted_contact_id` | `uuid NULL` | Composite FK `(tenant_id, converted_contact_id) -> contacts(tenant_id, id)` |
| `converted_deal_id` | `uuid NULL` | **Nullable placeholder — no FK in M2; FK to `deals(tenant_id, id)` added in M3** |
| `created_by_user_id` | `text NOT NULL FK -> user.id RESTRICT` | |
| `deleted_at` | `timestamptz NULL` | Soft delete |
| `deleted_by_user_id` | `text NULL FK -> user.id SET NULL` | |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |
| `updated_at` | `timestamptz NOT NULL DEFAULT now()` | |

Indexes & Constraints:
- `UNIQUE (tenant_id, external_source, external_id) WHERE external_source IS NOT NULL AND external_id IS NOT NULL`
- `CHECK ((external_source IS NULL) = (external_id IS NULL))`
- `CHECK (currency ~ '^[A-Z]{3}$')`
- `CHECK ((status = 'converted') = (converted_at IS NOT NULL))`
- `CHECK (jsonb_typeof(custom_fields) = 'object')`
- `INDEX (tenant_id, status, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, team_id, status, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, owner_user_id, status, created_at DESC, id DESC) WHERE deleted_at IS NULL`
- `INDEX (tenant_id, lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL`
- `GIN INDEX (custom_fields jsonb_path_ops)`

### 2.7 `idempotency_keys` (`src/db/schema/idempotency.ts`)
| Column | Type / Constraint | Notes |
|---|---|---|
| `id` | `uuid PK defaultRandom()` | |
| `tenant_id` | `uuid NOT NULL FK -> tenants.id CASCADE` | |
| `operation` | `text NOT NULL` | e.g. `'lead.convert'` (reused by M4 `'fintech.webhook'`, etc.) |
| `idempotency_key` | `text NOT NULL` | `1..128` chars (trimmed) |
| `request_hash` | `char(64) NOT NULL` | SHA-256 of canonicalized request payload |
| `response_status` | `integer NOT NULL` | Cached HTTP status code |
| `response_body` | `jsonb NOT NULL` | Cached serialized JSON response (`{ data, correlationId }` shape; zero secrets) |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |
| `expires_at` | `timestamptz NOT NULL` | Default `+24h` (`lead.convert` returns existing record if already converted even after TTL) |

Indexes & Constraints:
- `UNIQUE (tenant_id, operation, idempotency_key)`
- `INDEX (expires_at)` *(for scheduled cleanup jobs)*
- Conflict rule: same `(tenant_id, operation, idempotency_key)` with **matching** `request_hash` replays `response_status` + `response_body` (`X-Idempotent-Replay: true`); **mismatched** `request_hash` returns `409 IDEMPOTENCY_KEY_REUSED`.

---

## 3. RBAC & Data-Scoping Matrix

Extend `PERMISSIONS` in `src/modules/auth-rbac/permissions.ts` without modifying any existing M1 permission entries. Add helper `getRecordScope(role): "ALL" | "TEAM" | "OWN"` and `canAccessRecord(actor, record)`.

| Permission | `OWNER` | `ADMIN` | `MANAGER` | `REP` | `VIEWER` | `INTEGRATION` |
|---|---|---|---|---|---|---|
| `custom_field:read` | All | All | All | All | All | All |
| `custom_field:manage` | Allow | Allow | Deny | Deny | Deny | Deny |
| `company:read` | All | All | `team_id` | Own* | All | `team_id`† |
| `company:create` | Allow | Allow | Team | Own | Deny | Deny† |
| `company:update` | All | All | `team_id` | Own* | Deny | Deny† |
| `company:delete` | All | All | `team_id` | Deny | Deny | Deny |
| `contact:read` | All | All | `team_id` | Own* | All | `team_id`† |
| `contact:create` | Allow | Allow | Team | Own | Deny | Deny† |
| `contact:update` | All | All | `team_id` | Own* | Deny | Deny† |
| `contact:delete` | All | All | `team_id` | Deny | Deny | Deny |
| `lead:read` | All | All | `team_id` | Own* | All | `team_id`† |
| `lead:create` | Allow | Allow | Team | Own | Deny | Deny† |
| `lead:update` | All | All | `team_id` | Own* | Deny | Deny† |
| `lead:convert` | All | All | `team_id` | Own* | Deny | Deny |
| `lead:delete` | All | All | `team_id` | Deny | Deny | Deny |

### Scoping Semantics
- **`ALL`** (`OWNER`, `ADMIN`, read-only `VIEWER`): All non-deleted records matching `tenant_id`.
- **`TEAM`** (`MANAGER`, read-only `INTEGRATION`): Records where `tenant_id = actor.tenantId AND team_id = actor.teamId` (if `actor.teamId IS NULL`, returns empty list / `404` on single-record fetch).
- **`OWN*`** (`REP`): Records where `tenant_id = actor.tenantId AND owner_user_id = actor.userId`. On create, `REP` defaults `owner_user_id = actor.userId` and `team_id = actor.teamId` (attempting to assign another owner or team returns `403`). `MANAGER` may assign owners/teams strictly within their own `team_id` (`403` cross-team). `OWNER|ADMIN` may assign any active member/team in the tenant (`404` if cross-tenant).
- **`†` `INTEGRATION` in M2:** Human-session writes stay **Deny (`403`)** in M2; read scope mirrors M1 `getTeamReadScope("INTEGRATION") === "OWN_TEAM"`. Scoped machine writes (`companies:write`, `contacts:write`, `leads:write`) unlock in **M4** via hashed `api_keys`.
- **Error semantics:**
  - Unauthenticated -> `401`.
  - Cross-tenant `tenantId`, missing record, soft-deleted record (except explicit restore route for `OWNER|ADMIN`), or record outside caller's `team_id`/`owner_user_id` scope -> **`404`** (prevents record existence probing — matches `SPEC-00`).
  - Authenticated member lacking the action permission (e.g. `VIEWER` calling `POST`, `REP` calling `DELETE` or `custom_field:manage`) -> **`403`**.
- **KPI strip scoping:** Summary aggregates (`/summary` or RSC stats) apply the **exact same** `WHERE tenant_id = ... AND deleted_at IS NULL AND <scope predicate>` filter as the table query.

---

## 4. `zod` v4 Request DTOs & Explicit Response DTOs

All request objects use `z.strictObject(...)` (`zod@^4.6.7`). Empty `PATCH` payloads fail validation (`.refine((v) => Object.keys(v).length > 0)`). String fields trim whitespace; emails lowercase; domains normalize via `new URL()` stripping protocol/path/`www.`/port.

### 4.1 Compiled Per-Tenant Custom Field Validator (`src/modules/custom-fields/validator.ts`)
`compileCustomFieldsSchema(definitions: CustomFieldDefinitionRow[], mode: "create" | "update")`:
- Ignores archived definitions for *new* writes (`unknown` keys rejected with `400 VALIDATION_ERROR` + `fieldErrors["customFields.<key>"]`). On `update`, existing stored values for archived keys are preserved untouched unless explicitly overwritten.
- Per-type runtime schema:
  - `text`: `z.string().trim().max(1000)` (`.min(1)` if `isRequired`)
  - `number`: `z.number().finite()`
  - `currency`: `z.strictObject({ amountCents: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), currency: z.string().regex(/^[A-Z]{3}$/) })` (**rejects floats**)
  - `date`: `z.iso.date()` (`YYYY-MM-DD`)
  - `boolean`: `z.boolean()`
  - `select`: `z.string().refine(allowedSet.has)`
  - `multiselect`: `z.array(z.string().refine(allowedSet.has)).max(50)` (deduped)
  - `url`: `z.url().refine((u) => /^https?:\/\//i.test(u))` *(blocks `javascript:` / `data:` XSS)*
- When `mode === "create"`, every active `isRequired` field without a `defaultValue` must be present and non-null.
- When `mode === "update"`, omitted keys keep their existing JSONB values; explicit `null` clears optional fields and rejects required fields (`400`).
- **Cache invalidation:** Module-local `Map` keyed by `${tenantId}:${entityType}:${maxUpdatedAtMs}:${count}` (bounded LRU, e.g. 200 entries) so schema updates take effect immediately across requests without DB lag or stale writes.

### 4.2 Request DTOs
- **Common query (`listCoreRecordsQuerySchema`):** `{ cursor?: string, limit?: coerce.number().int().min(1).max(100).default(25), q?: string.max(120), ownerUserId?: string, teamId?: uuid, includeDeleted?: coerce.boolean().default(false) /* OWNER|ADMIN only */, externalSource?: string.max(64), cf?: record<string, string> /* exact JSONB @> filter, max 5 keys */ }`
- **`createCustomFieldSchema`:** `{ entityType: enum, fieldKey: regex(/^[a-z][a-z0-9_]{1,62}$/), label: string(1..80), description?: string(0..240), fieldType: enum, isRequired?: boolean, options?: Array<{ value: regex(/^[a-z0-9_-]{1,64}$/), label: string(1..80), color?: regex(/^[a-z]{3,16}$/) }>.max(100), defaultValue?: unknown, sortOrder?: int(0..9999) }` (`select|multiselect` require `options.length >= 1` with unique `value`; non-select requires empty/omitted `options`).
- **`updateCustomFieldSchema`:** `{ label?, description?, isRequired?, options?, defaultValue?, sortOrder? }` *(cannot mutate `entityType`, `fieldKey`, or `fieldType`).*
- **`createCompanySchema`:** `{ name: string(1..160), domain?: domain|null, industry?: string(0..80)|null, employeeCount?: int(0..10000000)|null, annualRevenueCents?: int(0..MAX_SAFE_INTEGER)|null, currency?: regex(/^[A-Z]{3}$/), websiteUrl?: httpUrl|null, ownerUserId?: string|null, teamId?: uuid|null, customFields?: Record<string, unknown>, externalSource?: string(1..64)|null, externalId?: string(1..128)|null }` (paired check on `externalSource`/`externalId`).
- **`updateCompanySchema`:** partial of `createCompanySchema` (at least 1 field).
- **`createContactSchema`:** `{ companyId?: uuid|null, firstName: string(1..80), lastName?: string(0..80), email?: email|null, phone?: string(0..40)|null, jobTitle?: string(0..120)|null, lifecycleStatus?: enum, ownerUserId?: string|null, teamId?: uuid|null, customFields?: Record<string, unknown>, externalSource?: string|null, externalId?: string|null }`.
- **`updateContactSchema`:** partial of `createContactSchema` (at least 1 field).
- **`createLeadSchema`:** `{ status?: "new"|"working"|"qualified"|"disqualified", firstName: string(1..80), lastName?: string(0..80), email?: email|null, phone?: string(0..40)|null, companyName?: string(0..160)|null, companyDomain?: domain|null, jobTitle?: string(0..120)|null, source?: string(0..64)|null, estimatedValueCents?: int(0..MAX_SAFE_INTEGER)|null, currency?: regex(/^[A-Z]{3}$/), disqualifiedReason?: string(0..240)|null, ownerUserId?: string|null, teamId?: uuid|null, customFields?: Record<string, unknown>, externalSource?: string|null, externalId?: string|null }`.
- **`updateLeadSchema`:** partial of `createLeadSchema` (at least 1 field; rejected with `409 LEAD_ALREADY_CONVERTED` if `lead.status === 'converted'`).
- **`convertLeadSchema`:** `{ existingCompanyId?: uuid|null, createCompany?: boolean.default(true), companyOverrides?: { name?, domain?, industry?, annualRevenueCents?, currency? }, existingContactId?: uuid|null, contactOverrides?: { firstName?, lastName?, email?, phone?, jobTitle?, lifecycleStatus? }, createDeal?: boolean.default(false), deal?: { title: string(1..160), valueCents?: int(0..MAX_SAFE_INTEGER)|null, currency?: regex(/^[A-Z]{3}$/), closeDate?: isoDate|null } }` *(note: `createDeal: true` returns `501 FEATURE_DEFERRED_M3` in M2 until M3 `deals` ships).*

### 4.3 Explicit Response DTOs (Zero Raw ORM Rows)
- `CustomFieldDefinitionDto`: `{ id, entityType, fieldKey, label, description, fieldType, isRequired, options, defaultValue, sortOrder, archivedAt, createdAt, updatedAt }`
- `CompanyDto`: `{ id, name, domain, industry, employeeCount, annualRevenueCents, currency, websiteUrl, ownerUserId, ownerName, teamId, teamName, contactCount, customFields, externalSource, externalId, deletedAt, createdAt, updatedAt }`
- `ContactDto`: `{ id, companyId, companyName, firstName, lastName, email, phone, jobTitle, lifecycleStatus, ownerUserId, ownerName, teamId, teamName, customFields, externalSource, externalId, deletedAt, createdAt, updatedAt }`
- `LeadDto`: `{ id, status, firstName, lastName, email, phone, companyName, companyDomain, jobTitle, source, estimatedValueCents, currency, disqualifiedReason, ownerUserId, ownerName, teamId, teamName, customFields, externalSource, externalId, convertedAt, convertedCompanyId, convertedContactId, convertedDealId, deletedAt, createdAt, updatedAt }`
- `LeadConversionResultDto`: `{ lead: LeadDto, company: CompanyDto | null, contact: ContactDto, dealId: string | null, replayed: boolean }`
- `CoreRecordsSummaryDto`: `{ cards: Array<{ key: string; label: string; value: number; unit: "count" | "currency"; currency?: string; deltaLabel?: string }> }` *(4 cards per entity page; scoped identically to list query)*

---

## 5. API Routes

All routes live under `/api/workspaces/[tenantId]/...`, call `requireTenantAccess(req, tenantId)` (`401`/`404`) + `requirePermission(...)` (`403`), use `getCorrelationId(req)` + `handleRouteError`, wrap mutation + `audit_logs` insert in a **single DB transaction**, and use cursor pagination `(createdAt, id)` via `src/lib/pagination.ts`.

### 5.1 `custom-fields`
| Method & Path | Permission | Behavior |
|---|---|---|
| `GET /custom-fields?entityType=&includeArchived=` | `custom_field:read` | Lists definitions ordered by `(sort_order, id)` |
| `POST /custom-fields` | `custom_field:manage` | Creates field (`409` duplicate key or >50 active); logs `custom_field.created` |
| `PATCH /custom-fields/[fieldId]` | `custom_field:manage` | Updates mutable metadata (`404` cross-tenant); logs `custom_field.updated` |
| `DELETE /custom-fields/[fieldId]` | `custom_field:manage` | Soft-archives (`archived_at = now()`); logs `custom_field.archived` |

### 5.2 `companies`
| Method & Path | Permission | Behavior |
|---|---|---|
| `GET /companies` | `company:read` | Cursor-paginated scoped list + optional filters (`q`, `ownerUserId`, `teamId`, `externalSource`, `cf`) |
| `GET /companies/summary` | `company:read` | Scoped 4-card KPI strip aggregates (total, with domain, total annual revenue cents grouped/default-currency, unassigned) |
| `POST /companies` | `company:create` | Validates `customFields`, checks owner/team membership, dedupes domain/external key (`409`); logs `company.created` |
| `GET /companies/[companyId]` | `company:read` | Single record (`404` cross-tenant / out-of-scope / deleted) |
| `PATCH /companies/[companyId]` | `company:update` | Partial update + custom field merge/validate + audit diff (`company.updated`) |
| `DELETE /companies/[companyId]` | `company:delete` | Soft delete (`deleted_at`, `deleted_by_user_id`); logs `company.deleted` |
| `POST /companies/[companyId]/restore` | `company:delete` (`OWNER\|ADMIN`) | Restores soft-deleted row (`409` if active domain conflict); logs `company.restored` |

### 5.3 `contacts`
| Method & Path | Permission | Behavior |
|---|---|---|
| `GET /contacts` | `contact:read` | Cursor-paginated scoped list (filters: `q`, `companyId`, `lifecycleStatus`, `ownerUserId`, `teamId`, `cf`) |
| `GET /contacts/summary` | `contact:read` | Scoped 4-card KPI strip (total, MQL/SQL, customers, unlinked to company) |
| `POST /contacts` | `contact:create` | Verifies `companyId` same-tenant & in-scope (`404`), email/external dedupe (`409`); logs `contact.created` (PII redacted) |
| `GET /contacts/[contactId]` | `contact:read` | Single record (`404` cross-tenant / out-of-scope / deleted) |
| `PATCH /contacts/[contactId]` | `contact:update` | Partial update + audit diff (`contact.updated`, PII redacted) |
| `DELETE /contacts/[contactId]` | `contact:delete` | Soft delete; logs `contact.deleted` |
| `POST /contacts/[contactId]/restore` | `contact:delete` (`OWNER\|ADMIN`) | Restores (`409` if email conflict); logs `contact.restored` |

### 5.4 `leads` (+ Idempotent Atomic Conversion)
| Method & Path | Permission | Behavior |
|---|---|---|
| `GET /leads` | `lead:read` | Cursor-paginated scoped list (filters: `q`, `status`, `source`, `ownerUserId`, `teamId`, `cf`) |
| `GET /leads/summary` | `lead:read` | Scoped 4-card KPI strip (open leads, qualified, estimated pipeline value minor units, conversion rate %) |
| `POST /leads` | `lead:create` | Validates `customFields`, external key dedupe (`409`); logs `lead.created` (PII redacted) |
| `GET /leads/[leadId]` | `lead:read` | Single record (`404` cross-tenant / out-of-scope / deleted) |
| `PATCH /leads/[leadId]` | `lead:update` | Partial update (`409` if already `converted`); logs `lead.updated` (PII redacted) |
| `DELETE /leads/[leadId]` | `lead:delete` | Soft delete; logs `lead.deleted` |
| `POST /leads/[leadId]/restore` | `lead:delete` (`OWNER\|ADMIN`) | Restores; logs `lead.restored` |
| `POST /leads/[leadId]/convert` | `lead:convert` | Atomic idempotent `Lead -> Company + Contact [+ Deal in M3]` (details below) |

### 5.5 Atomic `Lead -> Company + Contact [+ Deal]` Conversion Contract
1. **Idempotency key check:** Read `Idempotency-Key` header (`1..128` chars; if omitted, reject `400 IDEMPOTENCY_KEY_REQUIRED` — see Open Questions). Compute `request_hash = sha256(canonicalJson({ leadId, body }))`.
2. **Single PostgreSQL transaction:**
   - Look up `idempotency_keys` by `(tenant_id, 'lead.convert', idempotency_key)`. If found: matching `request_hash` -> return cached `{ response_status, response_body }` with header `X-Idempotent-Replay: true`; mismatch -> `409 IDEMPOTENCY_KEY_REUSED`.
   - Lock lead row `SELECT ... FROM leads WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE` (plus owner/team scope check -> `404` if missing/out-of-scope).
   - Reject `409 LEAD_ALREADY_CONVERTED` if `status = 'converted'`; reject `409 LEAD_DISQUALIFIED` if `status = 'disqualified'`.
   - **M3 `deals` deferral boundary:** If `body.createDeal === true`, rollback and return `501 FEATURE_DEFERRED_M3` (`"Deal creation during lead conversion unlocks in M3 (pipelines-deals)."`). No stub `deals` table is created in M2.
   - **Company resolution:** If `existingCompanyId` set, verify same-tenant active company (`404`). Else if `createCompany !== false`, match existing active company by `lower(domain)` if present (reuse), or insert new `companies` row inheriting `owner_user_id`, `team_id`, `currency`, and overlapping custom fields (`company.created` audit log).
   - **Contact resolution:** If `existingContactId` set, verify same-tenant active contact (`404`). Else match existing active contact by `lower(email)` if present (reuse & optionally link `company_id`), or insert new `contacts` row linked to resolved `company_id` (`contact.created` audit log).
   - **Lead update:** Set `status = 'converted'`, `converted_at = now()`, `converted_by_user_id = actor.userId`, `converted_company_id`, `converted_contact_id`, `converted_deal_id = null`.
   - **Audit:** Insert `lead.converted` with `{ convertedCompanyId, convertedContactId, convertedDealId: null, reusedCompany, reusedContact }` (zero raw emails/phones).
   - **Persist idempotency record:** Insert into `idempotency_keys` with `response_status = 200`, `response_body`, `expires_at = now() + 24h`.
3. **Commit.** On concurrent race (`23505` unique violation on `idempotency_keys`), re-read the winning row and return it if `request_hash` matches (`409` otherwise).

---

## 6. UI Views (Concept #3 — Light Matte Default)

### 6.1 Navigation & Routes
Add links in existing left rail (`src/components/shell/sidebar-rail.tsx`, keeping **zero sign-out button in rail**):
- **Core Records:** `/companies`, `/contacts`, `/leads`
- **Settings sub-nav:** `/settings/custom-fields` (visible to all; manage controls hidden/403 state for non-`OWNER|ADMIN`)

### 6.2 Shared Page Architecture (Concept #3)
Every list route (`/companies`, `/contacts`, `/leads`) uses semantic CSS tokens from `src/app/globals.css` (`bg-canvas`, `bg-surface`, `bg-muted`, `border-border-subtle`, `text-text-primary`, `text-text-secondary`, `bg-accent-primary`, `Inter` + `tabular-nums`):
1. **Header Row:** Title, concise count badge (`tabular-nums`), primary Cobalt CTA (`+ New Company` / `+ New Contact` / `+ New Lead` — hidden/disabled for `VIEWER`/`INTEGRATION`).
2. **4-Card Midday KPI Strip:** 2×2 mobile / 4-col desktop matte cards (`bg-surface`, 1px `border-border-subtle`, label `text-text-secondary`, hero metric `tabular-nums`, compact delta/context subtext).
3. **Triage & Filter Bar (`nuqs` URL-synced):** Debounced search input, status/lifecycle/source quick-triage chips, owner/team filter (role-appropriate), custom field filter popover, active-filter reset chip.
4. **Responsive Data View (`TanStack Table v8` + `TanStack Virtual`):**
   - **Desktop (`>=768px`):** Virtualized matte table with sticky header, row hover `--bg-muted`, `tabular-nums` on money/counts/dates, cursor "Load more" footer. Clicking a row opens the right-side **overlay `DetailDrawer`** (`?id=<uuid>` via `nuqs`) **without resizing or shifting the table**.
   - **Mobile (`<768px`):** **Card-stack default** (zero horizontal overflow at `390×844`), key metadata + status badge + tap-to-open full-width sheet drawer.
5. **Actionable Empty States:**
   - First-run (0 records, no filters): concise explanation + primary `+ New ...` CTA (or read-only note for `VIEWER`).
   - Filtered (0 matches): `"No matching records"` + `"Clear filters"` button.
6. **Inline Validation & Forms:**
   - Create/edit drawers & dialogs render dynamic inputs from `GET /custom-fields?entityType=...` (respecting `isRequired`, `select`/`multiselect` options, integer-minor-unit currency input parsing `"1,250.50"` -> `125050` cents client-side before submit).
   - Server `error.fieldErrors` (including nested `customFields.<key>`) map directly beneath the matching input with `aria-invalid` + `aria-describedby`.
7. **Lead Conversion Drawer:** Clean step inside `DetailDrawer` (`Convert Lead` modal/panel) showing matched existing company/contact suggestions (by domain/email) to prevent accidental duplicates, currency/value preview (`tabular-nums`), disabled-in-M2 `"Also create Deal (Available in M3)"` toggle tooltip, and client-generated UUID v4 `Idempotency-Key` reused on retry.
8. **Keyboard Shortcuts** (ignored when typing inside inputs/textareas/selects/contenteditable):
   - `Cmd+K` / `Ctrl+K`: existing global palette (links to `/companies`, `/contacts`, `/leads`, `/settings/custom-fields`)
   - `/`: focus list search input
   - `n`: open New Record dialog (when caller has create permission)
   - `j` / `k`: move focused row/card down / up
   - `Enter`: open `DetailDrawer` for focused row
   - `Escape`: close `DetailDrawer` / modal
   - `c`: open Convert dialog on focused unconverted Lead (when caller has `lead:convert`)

---

## 7. Binary Acceptance Criteria, Testing Gates, Boundaries & Open Questions

### Binary Acceptance Criteria (M2 Done)
- [ ] M2 migration applies cleanly on top of M1 (`npm run db:migrate`) with zero destructive changes; `audit_action` enum expanded safely.
- [ ] All 5 new tables (`custom_field_definitions`, `companies`, `contacts`, `leads`, `idempotency_keys`) enforce tenant scoping, composite `(tenant_id, ...)` FKs, GIN indexes on `custom_fields`, and `CHECK` constraints (`currency` ISO 4217, non-negative `*_cents`, paired `external_source`/`external_id`, `status='converted' <=> converted_at IS NOT NULL`).
- [ ] `custom_fields` validator rejects unknown keys, invalid `select` options, float `currency` values, non-HTTP(S) `url`s, and missing required fields (`400 VALIDATION_ERROR` with `fieldErrors`).
- [ ] Archived custom field cannot be recreated with the same `field_key` (`409`), and existing records keep stored values intact.
- [ ] Cross-tenant access to any M2 route or cross-tenant `companyId`/`teamId`/`ownerUserId` reference returns `404`.
- [ ] `REP` sees/mutates only own records (`404` on sibling rep's record; `403` on `delete` and `custom_field:manage`).
- [ ] `MANAGER` sees/mutates only own `team_id` records (`404` on sibling team's record; `403` on `custom_field:manage`).
- [ ] `VIEWER` can read tenant records + KPIs and receives `403` on every mutation.
- [ ] `INTEGRATION` receives `403` on every M2 mutation via session (read scoped to `OWN_TEAM`).
- [ ] Duplicate active `companies.domain`, `contacts.email`, or `(external_source, external_id)` returns `409`.
- [ ] `POST .../leads/[leadId]/convert` executes atomically: same `Idempotency-Key` + same body replays cached response (`X-Idempotent-Replay: true`) with zero duplicate rows; same key + different body returns `409`; `createDeal: true` returns `501 FEATURE_DEFERRED_M3`; concurrent calls create at most 1 company + 1 contact.
- [ ] Every M2 mutation writes an `audit_logs` entry inside the same DB transaction; zero raw emails, phones, or secrets appear in `audit_logs.diff_summary` or structured logs.
- [ ] Soft-deleted records are excluded from default lists, KPIs, and single-record `GET` (`404`); `OWNER|ADMIN` can restore (`409` on active unique conflict).
- [ ] Light Matte default (`#F7F8FA`/`#FCFCFD`, Cobalt `#2563EB`) + Dark Matte toggle render with WCAG AA contrast, `Inter` + `tabular-nums`, 4-card KPI strip, desktop overlay drawer (zero table resize), mobile card-stack (`390×844`, zero horizontal overflow), zero sign-out in left rail, and keyboard shortcuts working.
- [ ] `npm run lint && npm run typecheck && npm test && npm run build && npm run test:e2e` exit `0`.

### Testing Gates
- **Unit (`tests/unit/`):** Extended 6-role RBAC matrix (`company:*`, `contact:*`, `lead:*`, `custom_field:*`), `getRecordScope`/`canAccessRecord`, `compileCustomFieldsSchema` (all 8 types, float currency rejection, `javascript:` URL block, required/update/archive semantics), domain/email normalization, money minor-unit parser/formatter, PII redaction on contact/lead diff summaries.
- **Integration (`tests/integration/` with `TEST_DATABASE_URL`):** Cross-tenant `404` across all routes; `REP`/`MANAGER`/`VIEWER`/`INTEGRATION` isolation & `403`/`404` semantics; composite DB FK rejecting cross-tenant `company_id`/`team_id`; partial unique indexes on domain, email, and `external_source`/`external_id`; `GIN` custom field containment query; soft-delete + restore + unique conflict; concurrent & replay idempotency tests on `POST .../leads/[leadId]/convert`; `501` on `createDeal: true`; `audit_logs` atomicity & zero raw PII check.
- **E2E (`tests/e2e/`):** Create custom field (admin) -> create company with currency custom field -> create contact linked to company -> create & convert lead via drawer (verify converted badge + linked company/contact) -> inline validation error display -> empty state clear-filter recovery -> keyboard shortcuts (`/`, `j`, `k`, `Enter`, `Esc`) -> desktop (`1440×900`) overlay drawer preserving table width + mobile (`390×844`) card-stack with zero overflow + Light/Dark matte verification.

### Boundaries
- **Always:** Enforce tenant + role/`team_id`/`owner_user_id` scope inside the repository `WHERE` clause; validate `custom_fields` server-side on every write; keep monetary values as integer minor units + ISO 4217 `currency`; wrap mutation + audit insert in one DB transaction; use `tabular-nums` on numeric/currency/date/ID cells.
- **Ask First:** Adding new npm packages; changing `Lead -> Deal` deferral strategy; making `Idempotency-Key` optional; weakening `contacts.email` uniqueness or `external_source`/`external_id` tombstone behavior.
- **Never:** Use `OFFSET` pagination; return raw ORM rows; store floats for money; store PAN/CVV/bank secrets; log raw emails/phones; allow unauthenticated CRM endpoints or cross-tenant FKs; put sign-out in the left rail.

### Open Questions (Confirm Before M2 Code Starts)
1. **`Lead -> Deal` conversion dependency (M2 vs M3):** Confirm whether `createDeal: true` should return `501 FEATURE_DEFERRED_M3` (zero stub table; recommended) OR whether you want a minimal `deals` table pulled forward into M2.
2. **External sync key + soft delete:** Should `(tenant_id, external_source, external_id)` remain unique **across soft-deleted rows** (prevents duplicate webhook forks; recommended) or add `AND deleted_at IS NULL`?
3. **`contacts.email` uniqueness scope:** Is `UNIQUE (tenant_id, lower(email)) WHERE deleted_at IS NULL` acceptable (1 contact record per email per tenant), or do you expect consultants/shared emails (`billing@`) attached to multiple companies?
4. **`owner_user_id` DB constraint vs M1 member removal:** Keep `owner_user_id FK -> user.id RESTRICT` + service-layer active membership check (zero change to M1 `DELETE /members/[membershipId]`; recommended), OR add composite FK `(tenant_id, owner_user_id) -> memberships(tenant_id, user_id)` and require reassignment (`409`) before member removal?
5. **`Idempotency-Key` requirement on `POST .../leads/[leadId]/convert`:** Require header (`400` if missing; strictest Fintech alignment) or allow optional fallback keyed on `leadId` alone?
6. **Custom field `options` deletion guard:** When an admin removes an option from a `select`/`multiselect` field, should existing rows keeping the old value remain valid until edited (recommended), or be blocked with `409`?
7. **`leads.status = 'converted'` enum value:** Confirm adding `'converted'` to `lead_status` (`new | working | qualified | disqualified | converted`) paired with `CHECK ((status = 'converted') = (converted_at IS NOT NULL))`.
