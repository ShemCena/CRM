# Implementation Plan: M1 Foundation Walking Skeleton

## Overview
Deliver M1 of the multi-tenant B2B Sales CRM (`core-config`, `auth-rbac`, `workspaces-settings`, `audit-compliance`, and 3-zone matte shell) as ordered S/M (`<=5` files each) slices ending with full Vitest (unit + DB integration) and Playwright E2E green gates.

## Architecture Decisions
- **Bottom-up dependency order:** Bootstrap -> Core primitives -> DB schema/trigger -> RBAC pure logic -> Better Auth + guards -> Shell/UI primitives -> Audit -> Workspaces/Settings -> Teams/Members -> Invites -> Responsive tables/drawers -> E2E.
- **No horizontal waste:** Each domain slice wires DTO -> Service -> Repository -> Route -> Tests together; UI binds directly to real APIs (no mock arrays).
- **Lean M1 deps:** Defer `@dnd-kit` installation to M3 (`pipelines-deals`) so M1 stays minimal; keep TanStack Table v8, TanStack Virtual, TanStack Query, `cmdk`, `nuqs`, Radix/`shadcn/ui`, Drizzle, Better Auth, Vitest, Playwright.
- **Fail-closed security:** Public self-signup disabled; first `OWNER` + 2-tenant fixtures created via idempotent `src/db/seed.ts`; `404` cross-tenant / `403` in-tenant enforced centrally in `guards.ts`.

## Dependency Flow
```text
T1 (Bootstrap) -> T2 (core-config) -> T3 (DB Schema + Trigger + Seed)
  -> T4 (RBAC Matrix + Redactor) -> T5 (Better Auth + Guards) -> T6 (Login + App Gate)
  -> T7 (Matte Tokens + UI Primitives) -> T8 (3-Zone Shell + Cmd+K)
  -> T9 (Audit API + Tests) -> T10 (Workspaces Core) -> T11 (Settings/Prefs Slice)
  -> T12 (Teams/Members API + Tests) -> T13 (Invites Slice)
  -> T14 (Responsive Data Views + Overlay Drawer + Settings UI) -> T15 (Playwright E2E)
```

## Task List

### Phase 1: Bootstrap & Foundation
- [ ] **T1 (M):** Scaffold Next.js App Router (TS strict), Tailwind, Vitest/Playwright configs, security headers, `/api/health`
- [ ] **T2 (M):** Implement `core-config` server primitives (`env`, `errors`, `logger`, `correlation`, `pagination`, `crypto`)
- [ ] **T3 (M):** Drizzle schema (`enums`, `auth`, `workspace`, `audit`), initial migration + `audit_logs` immutability trigger, idempotent `seed.ts`
- **Checkpoint 1:** `pnpm typecheck && pnpm lint && pnpm db:migrate && pnpm db:seed`

### Phase 2: Auth, RBAC & Shell
- [ ] **T4 (M):** Pure RBAC matrix + `team_id` predicates + audit redactor + unit tests
- [ ] **T5 (M):** Better Auth config (signup disabled) + `guards.ts` (`401`/`404`/`403`) + `/api/auth/[...all]`
- [ ] **T6 (M):** Root layout (`Inter` font), `globals.css` matte tokens, `/login` sign-in slice, `(app)/layout.tsx` session gate, `error.tsx`
- **Checkpoint 2:** `pnpm typecheck && pnpm test:unit && pnpm build`
- [ ] **T7 (M):** `theme-provider.tsx` + core Radix/`shadcn/ui` matte primitives (`button`, `dropdown-menu`, `dialog`, `sheet`, `badge`)
- [ ] **T8 (M):** 3-zone matte shell (`app-shell`, `sidebar-rail` [no sign-out], `top-bar` [Account Menu sign-out], `command-palette`), `(app)/page.tsx`

### Phase 3: Audit, Workspaces, Teams & Invites
- [ ] **T9 (M):** `audit` DTO/repo (insert+read only)/service + `GET .../audit` + DB integration tests
- [ ] **T10 (M):** `workspaces` DTO/repo/service + `GET /api/workspaces` + `POST /api/workspaces/switch`
- [ ] **T11 (M):** `settings` & `preferences` API routes + `/settings` UI + integration tests
- **Checkpoint 3:** `pnpm typecheck && pnpm test && pnpm build`
- [ ] **T12 (M):** `teams` & `members` API routes + last-`OWNER`/`ADMIN->OWNER`/cross-tenant FK integration tests
- [ ] **T13 (M):** `invites` API routes + `POST /api/invites/accept` + `/accept-invite` UI + integration tests

### Phase 4: Responsive Views & E2E Gate
- [ ] **T14 (M):** `responsive-data-view.tsx` (TanStack Table v8 + Virtual desktop / card-stack mobile) + `detail-drawer.tsx` (`nuqs`) + `/settings/members` + `/settings/audit` + `global-error.tsx`
- [ ] **T15 (M):** Playwright E2E specs (`auth-shell`, `workspace-rbac`, `responsive`) + `not-found.tsx`
- **Checkpoint 4 (M1 Complete):** `pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e`

## Risks & Open Items
- **Next.js 15 vs 16 filename:** `create-next-app` may install Next 16 (`proxy.ts`) or 15 (`middleware.ts`); align in T1 — auth never depends on middleware alone.
- **Database provisioning:** Execution phase needs reachable PostgreSQL (`DATABASE_URL` + `TEST_DATABASE_URL`, e.g., Neon branch or local Docker Postgres) before Checkpoint 1.
- **Invite delivery in M1:** Returns `invitePath` once in API response (manual copy) since transactional email queue is deferred post-M1.
- **First-run token hygiene:** Never commit `.env` or seed credentials; `.env.example` holds placeholders only.
