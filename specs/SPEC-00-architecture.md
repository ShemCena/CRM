# SPEC-00: System Architecture & Engineering Standards

## 1. Objective
Build a secure, multi-tenant B2B Sales CRM using a modular monolith architecture (Next.js App Router + PostgreSQL + Drizzle ORM + Better Auth), designed around **UI Concept #3** (Light Matte primary default with Midday 4-card KPI strip, question-titled charts, and actionable triage panel; Dark Matte toggle supported) and ready to integrate with the upcoming **Fintech project**. Every request enforces strict tenant isolation (`404` cross-tenant, `403` in-tenant), canonical 6-role RBAC + `team_id` scoping, typed `zod` contracts, and append-only auditability inside a matte Light/Dark 3-zone shell.

### Fintech Interoperability Invariants
- **Money representation:** Store all monetary values as integer minor units (`*_cents` / `bigint` or `integer` safe range) paired with explicit ISO 4217 `currency` (`char(3)`). Never use floating-point columns for currency.
- **Deterministic external sync keys:** Core syncable records (`companies`, `contacts`, `deals`) include nullable `external_source` (`text`) + `external_id` (`text`) with partial unique index `(tenant_id, external_source, external_id) WHERE external_source IS NOT NULL AND external_id IS NOT NULL` to guarantee idempotent upserts.
- **Idempotency keys:** All inbound/outbound Fintech sync endpoints, webhooks, and conversion mutations accept and record an `Idempotency-Key` scoped to `(tenant_id, operation)` inside an atomic DB transaction.
- **SSRF-safe HMAC webhooks:** Outbound webhooks allow `https://` only, resolve & pin IPs blocking loopback/RFC1918/link-local/`169.254.169.254`/IPv4-mapped IPv6, disable/re-validate redirects, and sign payloads with HMAC-SHA256 + timestamp + delivery ID. Inbound webhooks verify raw-body HMAC in constant time + timestamp skew window + replay dedupe.
- **Zero raw financial PII/PAN/secrets:** Never store PAN/CVV/bank credentials in CRM tables; never log raw account numbers, emails, phones, tokens, API keys, or webhook secrets in logs or `audit_logs.diff_summary`.

## 2. Tech Stack
| Layer | Technology | Notes |
|---|---|---|
| Framework | Next.js App Router (TypeScript `strict: true`) | Server Components + Route Handlers; avoid client bundles for secrets/DB |
| Styling & UI | Tailwind CSS + Radix / `shadcn/ui` | Matte Light (`#F7F8FA`/`#FCFCFD`) & Dark (`#141517`/`#1B1C1F`), Cobalt `#2563EB`, `Inter` + `tabular-nums` |
| Data Grids & State | TanStack Table v8 + TanStack Virtual + TanStack Query | Desktop virtualized tables; mobile card-stack default; overlay drawer |
| Interaction & URL | `cmdk`, `nuqs`, `@dnd-kit` (installed in M3) | Command palette, URL-synced filters/drawer state, Kanban drag-and-drop |
| Database & ORM | **Cloudflare D1 (SQLite)** + Drizzle ORM (`drizzle-orm/d1` prod, `drizzle-orm/sqlite-proxy` + Node 24 `node:sqlite` local) | Composite `(tenant_id, ...)` indexes; `PRAGMA foreign_keys = ON`; cursor pagination `(created_at, id)`; SQL migrations in `src/db/migrations/` |
| Auth | Better Auth (Drizzle adapter) | `HttpOnly`/`Secure`/`SameSite=Lax` cookies; public signup disabled |
| Validation | `zod` (`strict()`) | Runtime env, request DTOs, query params, response serialization |
| Testing | Vitest (unit + DB integration) + Playwright (E2E) | Mandatory green gate per checkpoint |
| Package Manager | `npm` (v11+; `pnpm` not installed on host — keep scripts runner-agnostic) | Lockfile committed; CI uses `npm ci` |

## 3. Commands
```bash
pnpm dev              # Start local Next.js dev server
pnpm build            # Production build (zero TS/ESLint errors)
pnpm lint             # ESLint strict check
pnpm typecheck        # tsc --noEmit
pnpm db:generate      # Drizzle kit SQL migration generation
pnpm db:migrate       # Apply pending SQL migrations
pnpm db:seed          # Idempotent local owner + 2-tenant fixtures
pnpm test:unit        # Vitest unit suite (pure logic, RBAC, redactor, DTOs)
pnpm test:integration # Vitest integration suite (requires TEST_DATABASE_URL)
pnpm test             # Runs unit + integration suites
pnpm test:e2e         # Playwright headless Chromium E2E suite
```

## 4. Project Structure
```text
src/
  app/
    (auth)/login/page.tsx
    (auth)/accept-invite/page.tsx
    (app)/layout.tsx                  # Auth + active workspace gate + 3-zone shell
    (app)/page.tsx                    # M1 authenticated workspace home
    (app)/settings/page.tsx
    (app)/settings/members/page.tsx
    (app)/settings/audit/page.tsx
    api/
      health/route.ts
      auth/[...all]/route.ts
      invites/accept/route.ts
      workspaces/route.ts
      workspaces/switch/route.ts
      workspaces/[tenantId]/{settings,preferences,teams,members,invites,audit}/...
    error.tsx | global-error.tsx | not-found.tsx
    globals.css | layout.tsx
  db/
    index.ts                          # Pool + Drizzle instance (strict timeouts)
    schema/{index,enums,auth,workspace,audit}.ts
    migrations/
    seed.ts
  lib/
    {env,errors,logger,correlation,pagination,crypto,http,rate-limit,utils}.ts
  modules/
    auth-rbac/{auth,auth-client,permissions,guards,dto}.ts
    workspaces/{dto,repository,service}.ts
    audit/{dto,redactor,repository,service}.ts
  components/
    ui/                               # Radix / shadcn matte primitives
    shell/{app-shell,sidebar-rail,top-bar,command-palette,detail-drawer,theme-provider}.tsx
    data/responsive-data-view.tsx     # TanStack Table v8/Virtual desktop + card-stack mobile
  middleware.ts                       # Next 15 (or proxy.ts on Next 16): header/UX guard only; NEVER sole auth boundary
tests/
  unit/ | integration/ | e2e/
```
Layered rule: `route.ts` (HTTP, `zod`, guard, error mapping) -> `service.ts` (pure invariants + transactions + audit) -> `repository.ts` (Drizzle SQL only; zero business rules).

## 5. Code Style Snippet
```ts
// src/app/api/workspaces/[tenantId]/settings/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getCorrelationId } from "@/lib/correlation";
import { handleRouteError } from "@/lib/errors";
import { requireTenantAccess, requirePermission } from "@/modules/auth-rbac/guards";
import { updateWorkspaceSettingsSchema } from "@/modules/workspaces/dto";
import { updateWorkspaceSettings } from "@/modules/workspaces/service";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const correlationId = getCorrelationId(req);
  try {
    const { tenantId } = await ctx.params;
    const actor = await requireTenantAccess(req, tenantId); // 401 unauth | 404 non-member
    requirePermission(actor, "workspace:update");           // 403 in-tenant

    const input = updateWorkspaceSettingsSchema.parse(await req.json());
    const data = await updateWorkspaceSettings(actor, input, correlationId);
    return NextResponse.json({ data, correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
```
Conventions: explicit DTO return objects (never return raw ORM rows); `zod.strict()` on every JSON input; composite DB indexes equality-first `(tenant_id, status, created_at DESC)`; cursor pagination over `OFFSET`; `const` & early returns; no `any`; Tailwind semantic CSS variables only (no hardcoded hex outside `globals.css`).

## 6. Testing Strategy
- **Unit (`tests/unit/`):** Pure tests for all 6 roles x permissions matrix, `team_id` scoping predicates, `audit/redactor.ts`, cursor encoder/decoder, `zod` DTO edge cases, and `guards.ts` status semantics (`401`/`403`/`404`).
- **Integration (`tests/integration/`):** Isolated PostgreSQL DB (`TEST_DATABASE_URL`) running real Drizzle migrations. Verifies cross-tenant `404` isolation, in-tenant `403`, last-`OWNER` invariant, composite FK rejecting cross-tenant `team_id`, atomic invite acceptance & single-use hash expiry, `REP` CSV export default-deny policy, and `audit_logs` DB immutability trigger (UPDATE/DELETE rejected).
- **E2E (`tests/e2e/`):** Playwright Chromium against production build (`pnpm build && pnpm start`): login flow, unauth redirect to `/login`, 3-zone shell structure, **no sign-out in left rail** (present in Account Menu only), Light/Dark matte token toggle persistence, `Cmd+K` palette navigation, desktop overlay drawer (`1440×900`) preserving table scroll/width, and mobile card-stack default (`390×844`) with zero horizontal overflow.

## 7. Boundaries
### Always
- Resolve `session` + active `memberships` server-side on every API route and Server Component (never trust client-sent `tenantId`/`role`/`teamId`).
- Return `404` for cross-tenant/non-member resource access and `403` for authenticated in-tenant permission denials.
- Wrap state mutation + `audit_logs` insert in a single DB transaction.
- Enforce security headers (`CSP`, `HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`).
- Use `tabular-nums` on numeric, currency, count, ID, and timestamp UI cells.
- Use integer minor units + ISO 4217 `currency` for all monetary fields and `(tenant_id, external_source, external_id)` for cross-system sync.

### Ask First
- Adding new runtime dependencies outside the locked stack (e.g., Redis, email provider, background queue).
- Relaxing `rep_csv_export_enabled` default, `audit:read` visibility, or `CSP` directives.
- Schema changes breaking backwards compatibility (use expand-and-contract migrations).

### Never
- Expose public unauthenticated CRM data routes or enable public self-signup.
- Place sign-out inside the left navigation rail.
- Log raw passwords, session tokens, invite tokens, API keys, raw emails, phones, or IPs.
- Use `OFFSET` pagination on `audit_logs` or high-row CRM tables.
- Add `UPDATE` or `DELETE` repository methods for `audit_logs`.
- Add speculative AI wrappers or unused boilerplate modules.

## 8. Success Criteria (v1 Architecture)
- Zero TypeScript (`tsc --noEmit`), ESLint, or `next build` errors.
- 100% of API routes pass automated `401` / cross-tenant `404` / in-tenant `403` tests.
- Audit log immutability enforced at both repository API and PostgreSQL trigger layers.
- Zero raw secrets/PII leaks in structured logs, audit `diff_summary`, or `.next/static` client bundles.
- Desktop (`1440×900`) and mobile (`390×844`) shells render Light & Dark matte tokens with WCAG AA contrast (`>=4.5:1`), `Inter` + `tabular-nums`, overlay drawer desktop, card-stack mobile default, zero console/hydration errors.
