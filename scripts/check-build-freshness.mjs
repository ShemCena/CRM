import { existsSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const WATCHED_TARGETS = [
  "next.config.ts",
  "src/proxy.ts",
  "src/lib/env.ts",
  "src/db/schema",
  "src/app",
  "src/components",
  "src/modules",
];

function collectNewestSourceMtime(rootDir) {
  let newestMs = 0;
  let newestPath = "";

  function walk(targetPath) {
    if (!existsSync(targetPath)) {
      return;
    }
    const stat = statSync(targetPath);
    if (stat.isDirectory()) {
      for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
        walk(resolve(targetPath, entry.name));
      }
      return;
    }
    if (stat.mtimeMs > newestMs) {
      newestMs = stat.mtimeMs;
      newestPath = targetPath;
    }
  }

  for (const rel of WATCHED_TARGETS) {
    walk(resolve(rootDir, rel));
  }

  return { newestMs, newestPath };
}

export function checkBuildFreshness(rootDir = process.cwd()) {
  const buildIdPath = resolve(rootDir, ".next", "BUILD_ID");
  if (!existsSync(buildIdPath)) {
    return {
      ok: false,
      reason: ".next/BUILD_ID does not exist. Run a production build before starting or running E2E tests.",
    };
  }

  const buildStat = statSync(buildIdPath);
  const { newestMs, newestPath } = collectNewestSourceMtime(rootDir);

  if (newestMs > buildStat.mtimeMs) {
    return {
      ok: false,
      reason: `.next/BUILD_ID (${new Date(buildStat.mtimeMs).toISOString()}) is older than ${newestPath} (${new Date(newestMs).toISOString()}).`,
    };
  }

  return {
    ok: true,
    buildTime: new Date(buildStat.mtimeMs).toISOString(),
  };
}

export function assertBuildFreshness(rootDir = process.cwd()) {
  const result = checkBuildFreshness(rootDir);
  if (!result.ok) {
    const message = [
      `Build freshness check failed: ${result.reason}`,
      "Rebuild a clean production bundle before running `npm run start` or `npm run test:e2e`:",
      "  Remove-Item -Recurse -Force .next/dev, playwright-report, test-results -ErrorAction SilentlyContinue; npm run build",
    ].join("\n");
    throw new Error(message);
  }
  return result;
}

export default async function globalSetup() {
  assertBuildFreshness(process.cwd());
}

const isMainModule =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  try {
    const result = assertBuildFreshness(process.cwd());
    console.log(`Build freshness check passed (.next/BUILD_ID built at ${result.buildTime}).`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
