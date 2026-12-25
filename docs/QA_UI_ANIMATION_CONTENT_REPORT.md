# AutoApply CRM — QA, UI, Animation & Content Report

- **Date:** 2026-12-25
- **Workspace:** `c:\Users\USER\Desktop\AutoApply`
- **Stack:** Next.js `16.5.3` (Turbopack), React `19.3.1`, TypeScript `5.9.3`, Tailwind CSS `4.3.5`, Drizzle ORM + `node:sqlite`, Better Auth `1.7.32`, TanStack Table v8 + Virtual + Query v5, Radix UI, `cmdk`, `nuqs`, Vitest `5.1.2`, Playwright `1.56.1`
- **Playwright Browser:** Cached `chromium-1255` (`C:\Users\USER\AppData\Local\ms-playwright\chromium-1255\chrome-win64\chrome.exe`, zero browser downloads)
- **Playwright Server:** Isolated production `npx next start -p 3105` (`BETTER_AUTH_URL=http://localhost:3105`, `workers: 1`)

---

## 1. Executive Summary & Verified Gate Metrics

All post-implementation verification gates pass cleanly against the production Next.js build with zero product-code failures and zero owner-flow skips when `.env.local` seeded credentials are configured:

| Gate | Command | Exit | Duration | Result |
|---|---|:---:|---:|---|
| Environment | `npm run doctor` | `0` | `1.25s` | `Environment check passed (NODE_ENV=development).` |
| Lint | `npm run lint` | `0` | `34.22s` | **0 errors**, 1 pre-existing warning (`react-hooks/incompatible-library` in `src/components/data/responsive-data-view.tsx:66:17` for TanStack Table `useReactTable()`) |
| Typecheck | `npm run typecheck` | `0` | `10.95s` | **0 errors** (`tsc --noEmit`) |
| Unit Tests | `npm run test:unit` | `0` | `9.23s` (`6.58s` vitest) | **7 files, 47 tests passed** (`pagination-bar.test.ts` expanded to 17 tests, including boundary & clamping checks) |
| Integration Tests | `npm run test:integration` | `0` | `15.52s` (`13.35s` vitest) | **8 files, 44 tests passed** (SQLite/Drizzle DB integration) |
| Production Build | `npm run build` | `0` | `35.99s` | Compiled in `6.8s`, TS in `17.0s`, 7 static + dynamic App Router routes built cleanly |
| Playwright E2E | `npm run test:e2e` | `0` | `209.06s` (`3.4m`) | **28 passed, 0 failed, 1 skipped** (`REP` RBAC test gated on optional `E2E_REP_EMAIL`/`E2E_REP_PASSWORD`; **0 owner tests skipped**) |

### Baseline vs. Post-Fix Delta
- **Baseline (`BASELINE_QA.md`):** `npm run test:e2e` exited `1` (`7 passed, 7 failed, 5 skipped, 6 did not run`) due to `:3000` dev-server reuse / SQLite worker saturation and the `Companies` Archive drawer lifecycle stall, plus `+213px` horizontal overflow on `/` at `375px` mobile and `51%` orphan cells in `CustomFieldsForm`.
- **Post-Fix:** All 6 E2E spec files (`auth-shell`, `crud-flows`, `full-crm-qa`, `layout-stability`, `responsive`, `workspace-rbac`) pass **28/28** runnable tests (`1` optional REP-env skip) with **0 console errors**, **0 uncaught `pageerror`s**, and **0 unexpected HTTP `>= 400` responses**.

---

## 2. Per-Route Playwright QA Results

Verified across desktop (`1440×900`, `1280×720`) and mobile (`390×844` / `375×812`), Light Matte (`:root`) and Dark Obsidian (`.dark`).

### Global Shell (`AppShell`, `SidebarRail`, `TopBar`, `CommandPalette`, `ToastProvider`)
- **Sidebar Rail (`sidebar-rail`):** Identical `(x, width, height)` bounding box (`0px` delta) across all 10 authenticated routes at `1440×900`; collapses cleanly from `240px` to `64px` and expands back; zero sign-out links/buttons inside the rail; mobile hamburger opens `mobile-sidebar-sheet` (`Sheet`) and closes on `Escape`.
- **TopBar (`top-bar`):** `56px` height; `workspace-pill-trigger` and `account-menu-trigger` open with `0px` `<main>` shift and zero `body[data-scroll-locked]`; `[data-testid="theme-toggle"]` toggles `.dark` and persists via `PATCH /api/workspaces/[tenantId]/preferences` across reload; `attention-bell-trigger` opens `Attention Queue` with valid `/activities?filter=overdue` and `/deals?id=...` links (`0` 404 prefetches); `quick-create-trigger` exposes all 5 `?new=1` shortcuts; `account-sign-out` signs out cleanly to `/login`.
- **Command Palette (`Ctrl+K`):** Opens `[data-testid="command-palette"]`, searches `"Northstar"` via `/api/workspaces/[tenantId]/search`, renders `Records` hits, and closes on `Escape`.
- **Toasts (`toast-item`):** Enter (`aa-toast-in`), dismiss (`closing` state), progress bar, and `Undo` actions verified on Company archive, Contact archive, Deal Closed Lost, and Task Complete/Snooze.

### Route-by-Route Matrix

| Route | Desktop (`1440×900` / `1280×720`) | Mobile (`390×844`) | Key Flows & Checks Verified |
|---|---|---|---|
| `/login` | Dual-pane SaaS showcase (`Pipeline clarity and revenue execution in one workspace.`, `Workspace Standards`), elevated auth card, Light Matte default, `Show password` / `Hide password` toggle, zero `login-theme-toggle`, zero signup/register links, inline `role="alert"` on invalid login | Single-column centered card, `0px` overflow | `auth-shell.spec.ts`, `responsive.spec.ts` |
| `/accept-invite` | Missing token shows `invite-missing-token` + `Go to sign in`; invalid token `?token=invalid-probe` renders form and surfaces `"Invalid or expired invitation link."` | `0px` overflow | `workspace-rbac.spec.ts`, `responsive.spec.ts` |
| `/` (Overview) | `4` KPI cards (`KpiStrip`), `KpiInfoTooltip` click/second-click/Escape, `7D`/`30D`/`90D`/`QTD` range toggle, `StageBarChart` `Value`/`Count`/`Weighted` (`0px` sibling height delta), `TriagePanel` tabs, Recent Activity chips (`0px` sibling delta), Workspace Summary, Key Accounts table (`0px` table scroll) | `0px` overflow (`StageBarChart` `<table className="sr-only">` wrapped safely) | `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts` |
| `/companies` | Table (`8` rows), `New Company` modal (`512px` wide, fits `1280×720`, `0` internal scroll, `0` orphan cells), `company-detail-drawer` (5 tabs), `archive-company-dialog` linked counts, archive closes drawer cleanly without 404 flash -> Toast Undo, `companies-pagination` (`Showing 1–8 of 8`, `Page 1 of 1`, `First`) | Card stack (`companies-card-stack`), `0px` overflow | `crud-flows.spec.ts`, `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts` |
| `/contacts` | Table (`16` rows), `New Contact` modal (`512px` wide, fits `1280×720`, `0` internal scroll, `Buying Role` spans full width — `0` orphan cells), `contact-detail-drawer` (`Overview`/`Activities`/`Deals`), `contacts-pagination` (`10 / page` -> `Page 1 of 2` -> `Next` -> `Page 2 of 2` -> `First`) | Card stack (`contacts-card-stack`), `0px` overflow | `crud-flows.spec.ts`, `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts` |
| `/leads` | Table (`10` rows), `New Lead` modal (`540px` wide, fits `1280×720`, `0` internal scroll, `Target Go-Live` spans full width — `0` orphan cells), 4-step `convert-lead-dialog` (no auto-submit from Step 3), `leads-pagination` (`of N` + `Page 1 of 2` -> `Next` -> `First` verified with temp leads) | Card stack (`leads-card-stack`), `0px` overflow | `crud-flows.spec.ts`, `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts` |
| `/deals` | Board (`6` stage columns) & Table (`12` rows) toggle, `?status=won|lost` URL drill-down + `Filter by status` select + `Reset`, `New Deal` modal (`512px` wide, `0` internal scroll, `0` orphan cells), `deal-detail-drawer`, `close-stage-validation-dialog` blocks empty `lostReason`, Toast Undo, `deals-pagination-bar` (`Page 1 of 2` -> `Next` -> `Previous`) | Card stack on `?view=table`, `0px` overflow | `crud-flows.spec.ts`, `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts` |
| `/activities` | Task tabs (`My Attention`, `Due Today`, `Overdue`, `High Priority`, `Unassigned`, `Completed`, `Activity Log`), `New Task` (`Link to` stable 2-col row) & `Log Activity` modals (`512px`, `0` internal scroll, `0` orphan cells), Complete & Snooze 3d + Undo, `tasks-pagination-bar` (`of N`) & `activities-pagination-bar` (cursor-only `Page 1` -> `Next` -> `Page 2` -> `First`) | Card stack (`tasks-card-stack`), `0px` overflow | `crud-flows.spec.ts`, `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts` |
| `/settings` | `max-w-[1600px]`, zero `Settings sections` sub-nav, all 4 sections (`General`, `Localization`, `Security & Access`, `Appearance`), reversible save + Toast | `0px` overflow | `crud-flows.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts`, `workspace-rbac.spec.ts` |
| `/settings/members` | Teams CRUD (`New team` -> `Edit` -> `Delete`), `Invite member` -> `one-time-invite-path` -> `Revoke`, `member-detail-drawer` overlays with `0px` table width delta, `members-pagination-bar` visible even at 3 members (`Showing 1–3 of 3`, `Page 1 of 1`) | Card stack (`members-card-stack`), `0px` overflow | `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts`, `workspace-rbac.spec.ts` |
| `/settings/custom-fields` | Entity tabs, `New Field` modal (`512px`, `0` internal scroll, `0` orphan cells), `custom-field-detail-drawer` (`Used on N records`), `archive-custom-field-dialog`, `custom-fields-pagination-bar` (`Showing 1–4 of 4`, `Page 1 of 1`) | Card stack (`custom-fields-card-stack`), `0px` overflow | `crud-flows.spec.ts`, `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts` |
| `/settings/audit` | Filters (`Action`, `Entity type`, `From`/`To`, `Reset filters`), virtualized `audit-table`, `audit-detail-drawer` redacted JSON diff, `audit-pagination-bar` (`Showing 1–10`, `Page 1` -> `Next` -> `Page 2` -> `First`) | Card stack (`audit-card-stack`), `0px` overflow | `full-crm-qa.spec.ts`, `layout-stability.spec.ts`, `responsive.spec.ts`, `workspace-rbac.spec.ts` |

---

## 3. Bugs Discovered & Permanent Guardrails

| # | Bug & Root Cause | Fix Applied | Permanent Regression Guardrail & Graphify Vault ID |
|---|---|---|---|
| 1 | **Dashboard Mobile Horizontal Overflow (`+213px` at 375px–390px):** `<table className="sr-only">` in `src/components/dashboard/stage-bar-chart.tsx` evaluated with `display: table`, ignoring `.sr-only`'s `width: 1px` and expanding `documentElement.scrollWidth` to `588px`. | Wrapped `<table className="w-full">` inside `<div className="sr-only">` (`src/components/dashboard/stage-bar-chart.tsx`). | `tests/e2e/responsive.spec.ts` asserts `scrollWidth <= clientWidth` on `/` at `390×844`. Graphify: `ins_46191cbbed2977f6` |
| 2 | **TopBar Attention Queue 404 Stale Deal Links:** `src/components/shell/top-bar.tsx` used `<Link href={`/deals/${deal.id}`}>` instead of `/deals?id=...`, causing HTTP `404` RSC prefetches and broken navigation when clicking stale deals in the bell popover. | Updated `src/components/shell/top-bar.tsx` to `href={`/deals?id=${encodeURIComponent(deal.id)}`}`. | `tests/e2e/full-crm-qa.spec.ts` opens `attention-bell-trigger`, asserts `/^\/deals\?id=/` on deal links, and asserts `0` HTTP `>= 400` responses. Graphify: `ins_622069b897107e2a` |
| 3 | **`KpiInfoTooltip` Click-to-Open Immediately Closed:** `src/components/dashboard/kpi-strip.tsx` shared one `open` boolean across `onMouseEnter`/`onFocus` and `onClick(!prev)`, so clicking the `?`/`i` icon inverted hover-opened state back to `false`. | Split `hovered`, `focused`, and `pinned` states (`open = pinned || hovered || focused`) with Escape / outside-click / second-click dismissal. | `tests/e2e/full-crm-qa.spec.ts` clicks `"How Open Pipeline is calculated"`, verifies `tooltip` is visible, closes on second click, re-opens, and dismisses on `Escape`. Graphify: `ins_3e59d330554aa338` |
| 4 | **`CustomFieldsForm` 51% Empty Right-Half Orphan Cells:** `grid sm:grid-cols-2` in `src/components/crm/custom-fields-form.tsx` left a `321px` (`51%`) blank slot when an entity had 1 or an odd number of non-spanning fields (`Buying Role`, `Target Go-Live`, 3rd company field). | Added `shouldSpanTwoCols()` to span trailing unpaired non-spanning fields across `sm:col-span-2`, plus `compact` modal mode. | `tests/e2e/full-crm-qa.spec.ts` measures every grid row across all 9 Add modals at `1280×720` and asserts `orphanRows` is `[]`. Graphify: `ins_3b2d44b3e17202e7` |
| 5 | **`/leads` Pagination Omitted `of N` Total Count:** `src/app/(app)/leads/page.tsx` looked up non-existent KPI card key `"totalLeads"`/`"total"`, leaving `totalCount` undefined on `leads-pagination`. | Exposed `totalCount` on `LeadsSummaryDto` (`src/modules/leads/dto.ts`, `service.ts`) and wired it to header badge & `PaginationBar`. | `tests/e2e/full-crm-qa.spec.ts` verifies `Showing 1–10 of N` and `Page 1 of 2` on `/leads`. Graphify: `ins_88bd5cd82230b0f5` |
| 6 | **`Companies` Archive Drawer Left Stale / Stalled When `includeDeleted=false`:** `CompanyDrawerEditor` triggered `onMutated` without closing `DetailDrawer` on archive success, risking stale drawer/404 flashes before `Toast Undo`. | Added `onArchived` callback in `src/app/(app)/companies/page.tsx` (and `leads/page.tsx`) to close the drawer cleanly when `!includeDeleted`. | `tests/e2e/crud-flows.spec.ts` asserts `archive-company-dialog` & `company-detail-drawer` close cleanly with 0 `"not found"` text before `Toast Undo` restores. Graphify: `ins_36760d626927f316` |
| 7 | **Playwright Config `:3000` Dev-Server Hijack & SQLite Contention:** `reuseExistingServer: !CI` on `:3000` silently hit a running `next dev` server and unbounded workers saturated `node:sqlite`, causing `30s` `load` timeouts. | Hardened `playwright.config.ts` to isolated port `3105`, `BETTER_AUTH_URL` matching `baseURL`, `reuseExistingServer` opt-in via `PLAYWRIGHT_REUSE_SERVER=1`, and `workers: 1`. | `npm run test:e2e` executes cleanly in `3.4m` with `0` timeouts. Graphify: `ins_ce1ce241d7441dd4` |
| 8 | **`/deals?status=won\|lost` URL Drill-Down Unwired:** `src/app/(app)/deals/page.tsx` ignored `?status=` query params linked from Overview KPI cards, had no `Filter by status` UI control, and leaked unfiltered `totalCount` summaries when filtered. | Wired `?status=` (`open`/`won`/`lost`) via `nuqs` in `src/app/(app)/deals/page.tsx`, added `Filter by status` `<select>`, included in `Reset`/`Clear filters`, forwarded to `/api/workspaces/[tenantId]/deals`, and omitted unfiltered `totalCount` while filtered. | `tests/e2e/full-crm-qa.spec.ts` verifies `/deals?status=won&view=table`, `/deals?status=lost&view=table`, and `Reset` clearing `?status=`. Graphify: `ins_c4f8a96953b8b7e9` |
| 9 | **`PaginationBar` Non-Finite/Unclamped Boundaries & `beforeAll` Auth Timeout:** Non-finite/negative `totalCount` could render `"of NaN"`/`"of -1"` and `page > totalPages` rendered impossible `"Page 5 of 1"`; repeated E2E `beforeAll` logins risked hitting the `30s` hook timeout under `node:sqlite`. | Sanitized `safeTotalCount` (`Number.isFinite && >= 0`) and clamped `displayPage = Math.min(safePage, totalPages)` in `src/components/data/pagination-bar.tsx`; added `.auth-cache.json` disk/memory cache & `60_000ms` `beforeAll` timeouts in `tests/e2e/helpers/auth.ts` & E2E specs. | `tests/unit/pagination-bar.test.ts` asserts omission of `"of NaN"`/`"of -1"`/`"of Infinity"` and `Page 5 of 1` -> `Page 1 of 1` clamping; `npm run test:e2e` passes `28/28` runnable specs with `0` hook timeouts. Graphify: `ins_e8d4df90de9a1870` |

---

## 4. UI, Modal & Pagination Audit + Recommendations

### Implemented Improvements Verified
- **SaaS Login Redesign (`/login`):** Dual-pane desktop layout with `Workspace Standards` showcase, elevated auth card, password show/hide toggle, Light Matte default, zero signup links, and `login-theme-toggle` removed.
- **Compact Balanced Add Modals:** Narrowed `CreateCompanyDialog`, `CreateContactDialog`, `CreateDealDialog`, `CreateTaskDialog`, `LogActivityDialog`, `CreateCustomFieldDialog` to `max-w-lg` (`512px`) and `CreateLeadDialog` to `540px`; tightened vertical gaps; stabilized `CreateTaskDialog` `Link to` 2-col row; replaced misaligned checkbox in `CreateCustomFieldDialog` with a full-width bordered toggle row; `0` internal scrollbars and `0` orphan cells at `1280×720`.
- **Unified `PaginationBar`:** Added `First` jump (`onFirst` / `goFirst`), `computeTotalPages` (`Page X of Y`), `of N` on all count-backed views (`/companies`, `/contacts`, `/leads`, `/deals?view=table`, client task tabs, `/settings/members`, `/settings/custom-fields`), and clean cursor-only `Page X` + `First` on `/settings/audit` and server-paginated `/activities` tabs.

### Future UI Polish Recommendations
1. **`/settings` Localization Card Balance:** Currently holds a single `max-w-xs` ISO currency input inside a `lg:grid-cols-2` card next to the 3-field `General` card; consider adding workspace timezone / fiscal-year start / number-format preferences when scoped in future milestones to balance visual density.
2. **Kanban Board Page-Size / Cap Indicator (`/deals`):** When a pipeline exceeds 100 deals, surface a subtle inline count indicator beside the `View` toggle in addition to the cap banner so reps immediately see total vs. displayed deal counts.
3. **Custom-Height Scrollbar Styling on Kanban Board:** Apply subtle `scrollbar-thin` styling on the horizontal `deals-kanban-board` scroller so Windows Chromium scrollbars blend into the matte surface tokens.

---

## 5. CSS & Interactive Animation Audit + Suggestions

### Audited Motion System (`src/app/globals.css`)
- **Implemented:**
  - Exponential ease-out (`cubic-bezier(0.19, 1, 0.22, 1)`) and exit curves across overlays (`aa-overlay`), dialogs (`aa-dialog`), right/left sheets (`aa-sheet`), popovers (`aa-popover`), and toasts (`aa-toast` with spring success icon & shake error icon + linear progress bar).
  - GPU-composited interactive classes (`transform`, `opacity`, `border-color`, `box-shadow` only — preserving `0px` sibling layout locks): `.aa-press`, `.aa-press-icon`, `.aa-chip`, `.aa-tab`, `.aa-card-interactive`, `.aa-kpi-stagger`, `.aa-bar-fill`, `.aa-panel-enter`, `.aa-banner-enter`, `.aa-row-enter`, `.aa-row-optimistic`, `.aa-row-exit`.
  - Strict `@media (prefers-reduced-motion: reduce)` override verified in `globals.css`.

### Concrete Future Motion Recommendations
1. **Smooth Height/Crossfade in `ConvertLeadDialog`:** Steps 1–4 currently change dialog height abruptly (`476px -> 716px -> 286px -> 361px`). Adding `.aa-panel-enter` on the step container (already added on Step bodies) and a consistent `min-h-[340px]` on the step viewport would eliminate jarring vertical jumps between steps.
2. **Optimistic Row Exit on Archive (`aa-row-exit`):** Wire `.aa-row-exit` (`160ms`) briefly on archived table rows before query invalidation removes them so row archival feels continuous with the `Toast Undo` appearance.
3. **Kanban Column Drop Highlight:** Enhance `deals-kanban-board` drop target transitions with a `150ms` border + subtle background pulse rather than an instant border color swap.

---

## 6. CRM Content, Copy & Visual Hierarchy Recommendations

1. **Overview (`/`):**
   - Section eyebrow labels (`KEY METRICS`, `PIPELINE & TRIAGE`, `ACTIVITY & WORKSPACE`) and question-framed chart headers (`Pipeline value by stage`, `Needs Attention Today`) establish strong visual hierarchy.
   - *Suggestion:* On KPI cards with `No prior data`, consider replacing `"No prior data"` with `"Baseline window"` or `"New period"` when seeded/newly created workspaces lack prior-period closed deals, reducing perceived emptiness.
2. **Deals & Leads (`/deals`, `/leads`):**
   - *Suggestion:* Standardize empty-state CTA phrasing across `/companies`, `/contacts`, `/leads`, and `/deals` (`Create company`, `Create contact`, `Create lead`, `Create deal`) with matching icon + one-sentence operational value statement.
3. **Activities & Tasks (`/activities`):**
   - *Suggestion:* Clarify the distinction between `My Attention` (prioritized open tasks) and `Activity Log` (historical calls, emails, meetings, notes) via a subtle helper subtitle when switching between task tabs and `Activity Log`.
4. **Auth & Invites (`/login`, `/accept-invite`):**
   - `/accept-invite` now clearly communicates `"Invalid or expired invitation link."` for malformed/invalid tokens while `/login` cleanly frames private multi-tenant workspace standards with zero unauthorized signup links or premature Fintech sync badges.
