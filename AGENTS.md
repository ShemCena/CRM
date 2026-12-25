<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Error Prevention Guardrails

- **Every runtime/build error becomes a permanent guard:** When fixing a bug or console error, add an automated ESLint rule, TypeScript constraint, or regression test **and** record the insight in the Graphify Vault (`node C:\Users\USER\Desktop\Graphify\vault.mjs --learn <role_id> "<insight>"`) so it cannot recur.
- **No raw `<script>` tags or `<Script strategy="beforeInteractive" />` in React 19 / Next.js 16 JSX:** Enforced by ESLint `no-restricted-syntax` across `src/**/*.{tsx,jsx}`. Next.js `16.5.3` `beforeInteractive` emits a literal `<script dangerouslySetInnerHTML>` in App Router (`node_modules/next/dist/client/script.js`), triggering React 19's client render error. Run theme/client init in `useEffect`, read an SSR cookie class, or use `strategy="afterInteractive"`.
- **No direct `process.env.DATABASE_URL` / `process.env.TEST_DATABASE_URL` reads outside `src/lib/env.ts`:** Enforced by ESLint `no-restricted-syntax` across `src/**/*.{ts,tsx}` (ignoring `src/lib/env.ts`). Validate env via `getEnv()`, `parseEnv()`, or `safeParseEnv()`; run `npm run doctor` (also wired as `predev`) before local development. Keep production and test strictly fail-closed (`DbSetupScreen` is gated behind `NODE_ENV === "development"`).
