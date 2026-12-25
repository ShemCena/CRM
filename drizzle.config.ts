import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

const envLocalPath = resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath) && process.env.NODE_ENV !== "production") {
  process.loadEnvFile(envLocalPath);
}

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./src/db/migrations",
  dialect: "sqlite",
  dbCredentials: {
    // Allow offline `drizzle-kit generate` without a live database URL.
    url: process.env.DATABASE_URL ?? "file:./.data/local.sqlite",
  },
  strict: true,
  verbose: true,
});
