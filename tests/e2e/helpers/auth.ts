import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import {
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

export function loadEnvLocalValue(key: string): string | undefined {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return undefined;
  const content = readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    if (line.slice(0, eqIndex).trim() !== key) continue;
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    return value;
  }
  return undefined;
}

export const OWNER_EMAIL =
  process.env.E2E_OWNER_EMAIL?.trim() || loadEnvLocalValue("SEED_OWNER_EMAIL");
export const OWNER_PASSWORD =
  process.env.E2E_OWNER_PASSWORD || loadEnvLocalValue("SEED_OWNER_PASSWORD");

export const REP_EMAIL = process.env.E2E_REP_EMAIL?.trim() || undefined;
export const REP_PASSWORD = process.env.E2E_REP_PASSWORD || undefined;

export type CachedStorageState = Awaited<
  ReturnType<BrowserContext["storageState"]>
>;

interface CachedAuthBundle {
  email: string;
  tenantId: string;
  storageState: CachedStorageState;
}

const AUTH_CACHE_FILE = resolve(
  process.cwd(),
  "test-results",
  ".auth-cache.json",
);
const AUTH_CACHE_TTL_MS = 5 * 60 * 1000;
let memoryAuthCache: CachedAuthBundle | null = null;

export async function loginAs(
  page: Page,
  email: string,
  password: string,
): Promise<void> {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 20_000 });
}

export async function loginAsOwner(page: Page): Promise<void> {
  if (!OWNER_EMAIL || !OWNER_PASSWORD) {
    throw new Error(
      "Missing owner credentials: set E2E_OWNER_EMAIL/E2E_OWNER_PASSWORD or SEED_OWNER_EMAIL/SEED_OWNER_PASSWORD in .env.local.",
    );
  }
  await loginAs(page, OWNER_EMAIL, OWNER_PASSWORD);
}

export async function resolveActiveTenantId(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const sessRes = await fetch("/api/auth/get-session");
    const sessJson = (await sessRes.json().catch(() => null)) as {
      session?: { activeTenantId?: string | null } | null;
    } | null;
    const active = sessJson?.session?.activeTenantId;
    if (typeof active === "string" && active.length > 0) {
      return active;
    }
    const wsRes = await fetch("/api/workspaces");
    const wsJson = (await wsRes.json().catch(() => null)) as {
      data?: Array<{ id?: string }>;
    } | null;
    return wsJson?.data?.[0]?.id ?? "";
  });
}

function readDiskAuthCache(): CachedAuthBundle | null {
  if (!OWNER_EMAIL || !existsSync(AUTH_CACHE_FILE)) return null;
  try {
    const stat = statSync(AUTH_CACHE_FILE);
    if (Date.now() - stat.mtimeMs > AUTH_CACHE_TTL_MS) return null;
    const parsed = JSON.parse(
      readFileSync(AUTH_CACHE_FILE, "utf8"),
    ) as CachedAuthBundle;
    if (
      parsed?.email === OWNER_EMAIL &&
      parsed?.tenantId &&
      Array.isArray(parsed?.storageState?.cookies) &&
      parsed.storageState.cookies.length > 0
    ) {
      return parsed;
    }
  } catch {
    // Ignore corrupt cache and re-authenticate.
  }
  return null;
}

export async function getCachedOwnerAuthState(browser: Browser): Promise<{
  storageState: CachedStorageState;
  tenantId: string;
}> {
  if (memoryAuthCache && memoryAuthCache.email === OWNER_EMAIL) {
    return {
      storageState: memoryAuthCache.storageState,
      tenantId: memoryAuthCache.tenantId,
    };
  }

  const diskCached = readDiskAuthCache();
  if (diskCached) {
    const verifyCtx = await browser.newContext();
    try {
      await verifyCtx.addCookies(diskCached.storageState.cookies);
      const res = await verifyCtx.request.get("/api/workspaces");
      if (res.ok()) {
        memoryAuthCache = diskCached;
        return {
          storageState: diskCached.storageState,
          tenantId: diskCached.tenantId,
        };
      }
    } catch {
      // Fall through to fresh login.
    } finally {
      await verifyCtx.close();
    }
  }

  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await loginAsOwner(page);
    const tenantId = await resolveActiveTenantId(page);
    expect(tenantId).toBeTruthy();
    const storageState = await context.storageState();
    const bundle: CachedAuthBundle = {
      email: OWNER_EMAIL ?? "",
      tenantId,
      storageState,
    };
    memoryAuthCache = bundle;
    try {
      mkdirSync(resolve(process.cwd(), "test-results"), { recursive: true });
      writeFileSync(AUTH_CACHE_FILE, JSON.stringify(bundle), "utf8");
    } catch {
      // Ignore disk cache write issues.
    }
    return { storageState, tenantId };
  } finally {
    await context.close();
  }
}

export async function applyStorageState(
  context: BrowserContext,
  storageState: CachedStorageState | undefined,
): Promise<void> {
  if (storageState?.cookies?.length) {
    await context.addCookies(storageState.cookies);
  }
}

export async function apiDeleteAll(page: Page, paths: string[]): Promise<void> {
  if (paths.length === 0 || page.isClosed()) return;
  await Promise.all(
    paths.map((p) => page.request.delete(p).catch(() => {})),
  );
}
