# M1 Task Checklist (`tasks/todo.md`)

> Tracked in `tasks/todo.md`. All M1 code, unit tests, offline SQL migration, build, and Security/Design remediation passes are complete. Live DB migrations, integration tests, and Playwright E2E require `DATABASE_URL` / `TEST_DATABASE_URL` (and Chromium binary).

## Completed (Verified Green)
- [x] **T1:** Bootstrap Next.js `16.5.3` (TS strict, Tailwind `4.3.5`, Vitest `5.1.2`, Playwright `1.66.1`, Better Auth `1.7.32`, Drizzle `0.45.4`, Zod `4.6.7`; `@dnd-kit` deferred to M3), security headers (`next.config.ts`), `GET /api/health`.
- [x] **T2:** `core-config` server primitives (`env`, `errors`, `logger`, `correlation`, `pagination`, `crypto`, `utils`).
- [x] **T3 (code + offline SQL):** Drizzle schema (`enums`, `auth`, `workspace`, `audit`), `0000_init_m1_foundation.sql` (composite FKs, partial unique pending invite index, `BEFORE UPDATE OR DELETE` + `BEFORE TRUNCATE` immutability triggers on `audit_logs`), idempotent `src/db/seed.ts`.
- [x] **T4:** Pure 6-role RBAC matrix (`permissions.ts`), `audit/redactor.ts` (including IPv6, phone, `sk-`/`ghp_`/`AIza`/`AKIA`), unit tests (`17/17` passing).
- [x] **T5:** Better Auth v1.7 server/client config (`disableSignUp: true`, `rateLimit`, secure cookies), `guards.ts` (`401`/`404`/`403`), `/api/auth/[...all]` (explicit `403` on sign-up paths).
- [x] **T6:** Matte Light/Dark tokens (`globals.css`, WCAG AA verified after Design audit), `Inter` (`layout.tsx` + `global-error.tsx`), `/login` (zero signup link), `(app)/layout.tsx` auth gate, `error.tsx`.
- [x] **T7:** `theme-provider.tsx` + Radix matte primitives (`button`, `dropdown-menu`, `dialog`, `sheet`, `badge`) with mobile `>=40px` tap targets.
- [x] **T8:** 3-zone matte shell (`app-shell`, `sidebar-rail` [NO sign-out], `top-bar` [Sign out exclusively in Account Menu], `command-palette` [`cmdk`]), `(app)/page.tsx`.
- [x] **T9 (code + tests):** `audit-compliance` DTO/repo (insert+list only)/service + `GET .../audit` + `tests/integration/audit.test.ts`.
- [x] **T10:** `workspaces` DTO/repo/service + `GET /api/workspaces` + `POST /api/workspaces/switch`.
- [x] **T11 (code + tests):** `settings` & `preferences` API routes + `/settings` UI + `tests/integration/workspace-settings.test.ts`.
- [x] **T12 (code + tests):** `teams` & `members` API routes (atomic audit txs, last-`OWNER` `409`, `ADMIN->OWNER` `403`) + `tests/integration/teams-members.test.ts`.
- [x] **T13 (code + tests):** `invites` API routes (`revokeWorkspaceInvite` role check fixed, SHA-256 `token_hash`), hardened `POST /api/invites/accept` (no password attachment on existing users, matching session required, neutral `400`, IP/token rate limits), `/accept-invite` UI + `tests/integration/invites.test.ts`.
- [x] **T14:** `responsive-data-view.tsx` (TanStack Table v8 + Virtual desktop / card-stack mobile, ARIA fixed), `detail-drawer.tsx` (`nuqs` overlay), `/settings/members`, `/settings/audit` (`text-sm sm:text-xs` filters), `global-error.tsx`, `not-found.tsx`.
- [x] **T15 (specs written):** `tests/e2e/{auth-shell,workspace-rbac,responsive}.spec.ts`.
- [x] **QA Remediation Round:** Fixed all 4 Design Blockers + 3 Majors + focus-ring polish (`0` hex outside `globals.css`) and all 6 Security P1s + `BEFORE TRUNCATE` + prod placeholder env check (`typecheck=0`, `test:unit=17/17`, `build=0`).

## Pending Environment / Before Production Launch
- [ ] **Checkpoint 1 & 3 (DB):** Provision PostgreSQL (`DATABASE_URL` + `TEST_DATABASE_URL`, e.g., Neon branch), then run `npm run db:migrate && npm run db:seed && npm run test:integration`.
- [ ] **Checkpoint 4 (E2E):** Set `E2E_OWNER_*`/`E2E_REP_*` + install Playwright Chromium (or run in CI given ~2.18 GB free on `C:`), then run `npm run test:e2e`.
- [ ] **Pre-Prod Security Follow-Up 1 (CSP):** Adopt per-request nonce CSP in `src/proxy.ts` with dynamic rendering so Next.js 16 inline RSC/Turbopack bootstrap scripts on `/login`, `/accept-invite`, `/_not-found` are allowed without `'unsafe-inline'`.
- [ ] **Pre-Prod Security Follow-Up 2 (Auth Rate Limit):** Add Better Auth `rateLimit` DB table (`id`, `key`, `count`, `lastRequest`) migration and switch `storage` from `"memory"` to `"database"` (or Redis) for multi-instance production deployments.
- [ ] **Re-Audit (optional quick pass):** Confirm M1 Design + Security fixes before kicking off M2 (`custom-fields`, `companies`, `contacts`, `leads`).
