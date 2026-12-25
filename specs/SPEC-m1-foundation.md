# SPEC-m1-foundation: M1 Walking Skeleton Specification

> Modules covered: `core-config`, `auth-rbac`, `workspaces-settings`, `audit-compliance` + 3-zone matte shell.
> Deferred to M3: `@dnd-kit` package install & Kanban board.
> **DB Migration Note (D-007, 2026-12-25):** Implemented on **Cloudflare D1 / SQLite** (`drizzle-orm/d1` for Workers via `wrangler.jsonc` + `drizzle-orm/sqlite-proxy` over Node 24 `node:sqlite` locally via `scripts/migrate.mjs`). Enums use `text` + `CHECK`, timestamps use integer epoch-ms, `audit_logs` uses `BEFORE UPDATE`/`BEFORE DELETE` `RAISE(ABORT)` triggers, and `.data/local.sqlite` + `.data/test.sqlite` run zero-install locally.

## 1. Environment Variables (`src/lib/env.ts` — server-only `zod`)
| Variable | Type / Constraint | Purpose |
|---|---|---|
| `NODE_ENV` | `"development" \| "test" \| "production"` | Cookie `Secure` flag, error verbosity |
| `DATABASE_URL` | `url` (`postgres://` or `postgresql://`) | Primary PostgreSQL connection |
| `TEST_DATABASE_URL` | `url` optional (required in integration suite) | Isolated Vitest DB |
| `BETTER_AUTH_SECRET` | `string.min(32)` | Session signing secret |
| `BETTER_AUTH_URL` | `url` | Trusted origin & callback base |
| `AUDIT_IP_SALT` | `string.min(16)` | HMAC/SHA-256 salt for `audit_logs.ip_hash` |
| `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` | optional (dev seed only) | Idempotent `db:seed` bootstrap |

Fail fast at startup on invalid/missing required variables; never import `env.ts` from Client Components.

## 2. Exact Database Schema (Drizzle `pg-core`)

### 2.1 Enums (`src/db/schema/enums.ts`)
- `workspace_role`: `'OWNER' | 'ADMIN' | 'MANAGER' | 'REP' | 'VIEWER' | 'INTEGRATION'`
- `membership_status`: `'ACTIVE' | 'SUSPENDED'`
- `theme_preference`: `'system' | 'light' | 'dark'`
- `audit_action`: `'tenant.created' | 'tenant.updated' | 'workspace.switched' | 'team.created' | 'team.updated' | 'team.deleted' | 'invite.created' | 'invite.revoked' | 'invite.accepted' | 'member.role_updated' | 'member.team_updated' | 'member.suspended' | 'member.removed' | 'auth.signed_in' | 'auth.signed_out' | 'auth.denied'`

### 2.2 Auth Tables (`src/db/schema/auth.ts` — Better Auth Drizzle adapter)
- `user`: `id text PK`, `name text NOT NULL`, `email text NOT NULL UNIQUE`, `email_verified boolean NOT NULL DEFAULT false`, `image text NULL`, `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`
- `session`: `id text PK`, `expires_at timestamptz NOT NULL`, `token text NOT NULL UNIQUE`, `ip_address text NULL`, `user_agent text NULL`, `user_id text NOT NULL FK -> user.id CASCADE`, `active_tenant_id uuid NULL FK -> tenants.id SET NULL`, `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`
- `account`: `id text PK`, `account_id text NOT NULL`, `provider_id text NOT NULL`, `user_id text NOT NULL FK -> user.id CASCADE`, `password text NULL`, `access_token text NULL`, `refresh_token text NULL`, `id_token text NULL`, `scope text NULL`, `expires_at timestamptz NULL`, `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`
- `verification`: `id text PK`, `identifier text NOT NULL`, `value text NOT NULL`, `expires_at timestamptz NOT NULL`, `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`

### 2.3 Workspace Tables (`src/db/schema/workspace.ts`)
- **`tenants`**: `id uuid PK defaultRandom()`, `name text NOT NULL`, `slug text NOT NULL UNIQUE`, `default_currency char(3) NOT NULL DEFAULT 'USD'`, `rep_csv_export_enabled boolean NOT NULL DEFAULT false`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`
- **`teams`**: `id uuid PK defaultRandom()`, `tenant_id uuid NOT NULL FK -> tenants.id CASCADE`, `name text NOT NULL`, `description text NOT NULL DEFAULT ''`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`. Unique indexes: `(tenant_id, lower(name))`, `(tenant_id, id)` (target for composite FKs).
- **`memberships`**: `id uuid PK defaultRandom()`, `tenant_id uuid NOT NULL FK -> tenants.id CASCADE`, `user_id text NOT NULL FK -> user.id CASCADE`, `role workspace_role NOT NULL`, `team_id uuid NULL`, `status membership_status NOT NULL DEFAULT 'ACTIVE'`, `theme_preference theme_preference NOT NULL DEFAULT 'system'`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`. Composite FK: `(tenant_id, team_id) -> teams(tenant_id, id)` (prevents cross-tenant `team_id` injection at DB layer). Unique: `(tenant_id, user_id)`. Indexes: `(user_id, status)`, `(tenant_id, role, status)`, `(tenant_id, team_id)`.
- **`workspace_invites`**: `id uuid PK defaultRandom()`, `tenant_id uuid NOT NULL FK -> tenants.id CASCADE`, `email_normalized text NOT NULL`, `role workspace_role NOT NULL`, `team_id uuid NULL`, `token_hash char(64) NOT NULL UNIQUE`, `invited_by_user_id text NOT NULL FK -> user.id RESTRICT`, `expires_at timestamptz NOT NULL`, `accepted_at timestamptz NULL`, `revoked_at timestamptz NULL`, `created_at timestamptz NOT NULL DEFAULT now()`. Composite FK: `(tenant_id, team_id) -> teams(tenant_id, id)`. Partial unique index: `(tenant_id, email_normalized) WHERE accepted_at IS NULL AND revoked_at IS NULL`. Index: `(tenant_id, expires_at DESC)`.

### 2.4 Audit Table (`src/db/schema/audit.ts`)
- **`audit_logs`**: `id uuid PK defaultRandom()`, `tenant_id uuid NOT NULL FK -> tenants.id RESTRICT`, `actor_user_id text NULL FK -> user.id SET NULL`, `actor_role workspace_role NULL`, `actor_team_id uuid NULL`, `action audit_action NOT NULL`, `entity_type text NOT NULL`, `entity_id text NOT NULL`, `diff_summary jsonb NOT NULL DEFAULT '{}'::jsonb`, `correlation_id text NOT NULL`, `ip_hash char(64) NULL`, `user_agent text NULL`, `created_at timestamptz NOT NULL DEFAULT now()`.
- Indexes: `(tenant_id, created_at DESC, id DESC)`, `(tenant_id, entity_type, entity_id, created_at DESC)`, `(tenant_id, action, created_at DESC)`.
- Immutability trigger in SQL migration: `BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation()` raising exception.

## 3. Canonical RBAC Matrix (`src/modules/auth-rbac/permissions.ts`)

| Permission | `OWNER` | `ADMIN` | `MANAGER` | `REP` | `VIEWER` | `INTEGRATION` |
|---|---|---|---|---|---|---|
| `workspace:read` | Allow | Allow | Allow | Allow | Allow | Allow |
| `workspace:update` | Allow | Allow | Deny | Deny | Deny | Deny |
| `workspace:delete` / `ownership:transfer` | Allow | Deny | Deny | Deny | Deny | Deny |
| `team:read` | All | All | Own+Dir | Own+Dir | All | Own+Dir |
| `team:manage` | Allow | Allow | Deny | Deny | Deny | Deny |
| `member:read` | All | All | All | All | All | All |
| `member:invite` / `member:update` / `member:remove` | Allow | Allow* | Deny | Deny | Deny | Deny |
| `audit:read` | Allow | Allow | Deny | Deny | Deny | Deny |
| `csv:export` (policy baseline for M4) | Allow | Allow | Team | **Policy flag** (`false` default) | Deny | Deny |

`*` Invariants enforced in `workspaces/service.ts`:
- `ADMIN` cannot invite, promote, modify, suspend, or remove an `OWNER` (`403`).
- Last `ACTIVE` `OWNER` in a tenant cannot be demoted, suspended, or removed (`409 Conflict`).
- Cross-tenant `tenantId` or non-member access always returns `404` (never `403`).
- `team_id` supplied on member/invite mutations must belong to the same `tenant_id` (verified in service + composite DB FK; `404` if missing/other tenant).

## 4. `zod` DTOs & Error Envelope
Standard error response:
```ts
{ error: { code: string; message: string; correlationId: string; fieldErrors?: Record<string, string[]> } }
```
Request DTOs (all `.strict()`):
- `switchWorkspaceSchema`: `{ tenantId: uuid }`
- `updateWorkspaceSettingsSchema`: `{ name?: string(1..120), defaultCurrency?: regex(/^[A-Z]{3}$/), repCsvExportEnabled?: boolean }` (at least 1 field)
- `updatePreferencesSchema`: `{ themePreference: enum("system" | "light" | "dark") }`
- `createTeamSchema`: `{ name: string(1..80), description?: string(0..240) }`
- `updateTeamSchema`: `{ name?: string(1..80), description?: string(0..240) }` (at least 1 field)
- `updateMemberSchema`: `{ role?: WorkspaceRole, teamId?: uuid | null, status?: "ACTIVE" | "SUSPENDED" }` (at least 1 field)
- `createInviteSchema`: `{ email: email.transform(toLowerCase.trim), role: WorkspaceRole, teamId?: uuid | null }`
- `acceptInviteSchema`: `{ token: string(32..128), name?: string(1..100), password?: string(12..128) }`
- `auditQuerySchema`: `{ cursor?: string, limit?: coerce.number().int().min(1).max(100).default(25), action?: AuditAction, entityType?: string, entityId?: string, actorUserId?: string, from?: datetime, to?: datetime }`

Response DTOs (explicit field picks — zero password/tokenHash/internal columns):
- `WorkspaceSummaryDto`: `{ id, name, slug, role, teamId, defaultCurrency, repCsvExportEnabled, themePreference }`
- `TeamDto`: `{ id, name, description, memberCount, createdAt, updatedAt }`
- `MemberDto`: `{ id, userId, name, email, role, teamId, teamName, status, createdAt }`
- `InviteDto`: `{ id, email, role, teamId, expiresAt, acceptedAt, revokedAt, createdAt }` *(never returns `tokenHash`)*
- `AuditLogDto`: `{ id, actorUserId, actorRole, actorTeamId, action, entityType, entityId, diffSummary, correlationId, createdAt }` *(never returns `ipHash` unless requested by future compliance export)*

## 5. Routes (API + App Router)

### API Routes
| Method & Path | Guard / Permission | Behavior |
|---|---|---|
| `GET /api/health` | Public (liveness only) | Returns `{ status: "ok" }` |
| `GET\|POST /api/auth/[...all]` | Better Auth handler | Email/password sign-in, sign-out, session check; **public signup disabled**; CSRF/origin enforced |
| `GET /api/workspaces` | `requireSession` | Lists active memberships (`WorkspaceSummaryDto[]`) |
| `POST /api/workspaces/switch` | `requireSession` + member check (`404` non-member) | Updates `session.active_tenant_id`; logs `workspace.switched` |
| `GET /api/workspaces/[tenantId]/settings` | `workspace:read` | Returns workspace DTO (`404` cross-tenant) |
| `PATCH /api/workspaces/[tenantId]/settings` | `workspace:update` | Atomic update + `tenant.updated` audit log |
| `PATCH /api/workspaces/[tenantId]/preferences` | `requireTenantAccess` | Updates caller's `theme_preference` only |
| `GET /api/workspaces/[tenantId]/teams` | `team:read` | Lists teams with scoped member counts |
| `POST /api/workspaces/[tenantId]/teams` | `team:manage` | Creates team + `team.created` audit log (`409` duplicate name) |
| `PATCH /api/workspaces/[tenantId]/teams/[teamId]` | `team:manage` | Updates team (`404` cross-tenant/missing) + `team.updated` |
| `DELETE /api/workspaces/[tenantId]/teams/[teamId]` | `team:manage` | Nulls `memberships.team_id` in tx + deletes team + `team.deleted` |
| `GET /api/workspaces/[tenantId]/members` | `member:read` | Lists `MemberDto[]` |
| `PATCH /api/workspaces/[tenantId]/members/[membershipId]` | `member:update` | Role/team/status update; last-`OWNER` & `ADMIN->OWNER` invariants + audit log |
| `DELETE /api/workspaces/[tenantId]/members/[membershipId]` | `member:remove` | Removes membership; last-`OWNER` & `ADMIN->OWNER` invariants + audit log |
| `GET /api/workspaces/[tenantId]/invites` | `member:invite` | Lists pending/recent `InviteDto[]` |
| `POST /api/workspaces/[tenantId]/invites` | `member:invite` | 32B CSPRNG token -> SHA-256 `token_hash`; returns `{ invite, invitePath }` once (never logged) |
| `DELETE /api/workspaces/[tenantId]/invites/[inviteId]` | `member:invite` | Sets `revoked_at` + `invite.revoked` audit log |
| `POST /api/invites/accept` | Token-authenticated tx | Verifies hash, unrevoked, unaccepted, unexpired; creates user (if new) + membership; marks `accepted_at`; logs `invite.accepted`; generic `400` on invalid/expired |
| `GET /api/workspaces/[tenantId]/audit` | `audit:read` (`OWNER\|ADMIN`) | Cursor-paginated `(createdAt, id)` `AuditLogDto[]`; `403` for other roles |

### UI Routes
- `/login` — Sole unauthenticated sign-in page (matte card, no public signup link)
- `/accept-invite` — Invite acceptance form (submits token to `POST /api/invites/accept`)
- `/` — Authenticated M1 home inside 3-zone matte shell (active workspace, role/team badges, nav cards to Settings/Members/Audit)
- `/settings` — General workspace settings & `repCsvExportEnabled` policy (read-only for non-`OWNER`/`ADMIN`)
- `/settings/members` — Teams CRUD, Members Table v8 (desktop) / card-stack (mobile), overlay detail drawer (`nuqs` `?member=<id>`), Invite dialog
- `/settings/audit` — Virtualized Audit Log Table v8 (desktop) / card-stack (mobile), `nuqs` filters, cursor "Load more", overlay diff drawer (`403` matte screen for non-`OWNER`/`ADMIN`)

## 6. Design Tokens & 3-Zone Matte Shell
- **Light matte:** `--bg-canvas: #F7F8FA`, `--bg-surface: #FCFCFD`, `--bg-muted: #F1F3F6`, `--border-subtle: #E4E7EC`, `--text-primary: #111318`, `--text-secondary: #5B616E`
- **Dark matte:** `--bg-canvas: #141517`, `--bg-surface: #1B1C1F`, `--bg-muted: #23252A`, `--border-subtle: #2B2E35`, `--text-primary: #F3F4F6`, `--text-secondary: #9CA3AF`
- **Cobalt accent:** `--accent-primary: #2563EB` (hover `#1D4ED8`, dark-surface text link `#60A5FA`), foreground on button `#FFFFFF`
- **Type:** `Inter` (`next/font/google`, `--font-inter`) + `tabular-nums` on counts, timestamps, currencies, IDs
- **3-Zone Shell:**
  1. Left Rail (`w-56` / `w-14` collapsed desktop; sheet drawer mobile `<768px`): Workspace switcher + nav links. **NO sign-out button in rail.**
  2. Top Bar (`h-12` sticky): Menu/collapse toggle, breadcrumb, `Cmd+K` trigger (`cmdk` palette), Light/Dark toggle, **Account Menu** (`Radix DropdownMenu` — Sign out lives **exclusively** here).
  3. Main Viewport (`flex-1 min-w-0`): Matte canvas `#F7F8FA` / `#141517`.
- **Responsive data:** Desktop (`>=768px`) opens details in right-side overlay drawer (no table reflow, `Escape` closes, focus trapped). Mobile (`<768px`) renders **card-stack by default** with zero horizontal overflow.

## 7. Binary Acceptance Criteria (M1 Done)
- [ ] `GET /api/health` returns `200 { status: "ok" }` with security headers (`CSP`, `HSTS`, `XFO: DENY`, `nosniff`, `Referrer-Policy`).
- [ ] Unauthenticated requests to `/` or any `/api/workspaces/**` route redirect to `/login` (pages) or return `401` (API).
- [ ] Public signup endpoint is disabled (`403`/`404` on Better Auth sign-up).
- [ ] Authenticated user from Tenant A receives `404` on every Tenant B endpoint (`settings`, `teams`, `members`, `invites`, `audit`, `switch`).
- [ ] `REP`, `MANAGER`, `VIEWER`, and `INTEGRATION` receive `403` on `PATCH settings`, `team:manage`, `member:invite/update/remove`, and `GET audit`.
- [ ] `ADMIN` receives `403` attempting to invite/modify/remove `OWNER`; demoting/removing last `OWNER` returns `409`.
- [ ] Composite FK rejects cross-tenant `team_id` assignment at DB level.
- [ ] `audit_logs` rejects `UPDATE` and `DELETE` via PostgreSQL trigger; cursor pagination returns stable non-overlapping pages; `diff_summary` contains zero raw secrets/tokens/passwords/emails/IPs.
- [ ] `rep_csv_export_enabled` defaults to `false` on new tenants.
- [ ] 3-zone matte shell renders Light (`#F7F8FA`/`#FCFCFD`) & Dark (`#141517`/`#1B1C1F`) tokens with Cobalt `#2563EB` and `Inter` + `tabular-nums`; zero sign-out button in left rail; sign-out works from Top Bar Account Menu.
- [ ] Desktop overlay drawer does not resize underlying table; mobile (`390×844`) defaults to card-stack with zero horizontal scroll overflow.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` exit `0`.
