import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, defineConfig, devices } from "@playwright/test";

const port = process.env.PLAYWRIGHT_PORT?.trim() || "3105";
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${port}`;
const reuseExistingServer = process.env.PLAYWRIGHT_REUSE_SERVER === "1";

function resolveChromiumExecutablePath(): string | undefined {
  const explicitPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (explicitPath) {
    return explicitPath;
  }

  try {
    if (existsSync(chromium.executablePath())) {
      return undefined;
    }
  } catch {
    // Fall through to cached binary lookup.
  }

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) {
      const msPlaywrightDir = join(localAppData, "ms-playwright");
      const preferred = join(
        msPlaywrightDir,
        "chromium-1255",
        "chrome-win64",
        "chrome.exe",
      );
      if (existsSync(preferred)) {
        return preferred;
      }
      if (existsSync(msPlaywrightDir)) {
        const candidates = readdirSync(msPlaywrightDir)
          .filter((name) => name.startsWith("chromium-"))
          .sort((a, b) => b.localeCompare(a));
        for (const dir of candidates) {
          const candidateExe = join(
            msPlaywrightDir,
            dir,
            "chrome-win64",
            "chrome.exe",
          );
          if (existsSync(candidateExe)) {
            return candidateExe;
          }
        }
      }
    }
  }

  return undefined;
}

const chromiumExecutablePath = resolveChromiumExecutablePath();

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./scripts/check-build-freshness.mjs",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(chromiumExecutablePath
          ? { launchOptions: { executablePath: chromiumExecutablePath } }
          : {}),
      },
    },
  ],
  webServer: process.env.PLAYWRIGHT_SKIP_WEBSERVER
    ? undefined
    : {
        command: `npx next start -p ${port}`,
        url: `${baseURL}/api/health`,
        reuseExistingServer,
        timeout: 60_000,
        env: {
          ...process.env,
          PORT: port,
          BETTER_AUTH_URL: baseURL,
        },
      },
});
