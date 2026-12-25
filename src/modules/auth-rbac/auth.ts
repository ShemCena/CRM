import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "@/db";
import * as schema from "@/db/schema";
import { getEnv } from "@/lib/env";

function createAuth() {
  const env = getEnv();
  const isProd = env.NODE_ENV === "production";
  const trustedOrigin = new URL(env.BETTER_AUTH_URL).origin;

  return betterAuth({
    appName: "AutoApply CRM",
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [trustedOrigin],
    database: drizzleAdapter(getDb(), {
      provider: "sqlite",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        rateLimit: schema.rateLimit,
      },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      additionalFields: {
        activeTenantId: {
          type: "string",
          required: false,
          input: false,
        },
      },
    },
    advanced: {
      useSecureCookies: isProd,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProd,
        path: "/",
      },
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-real-ip"],
      },
    },
    rateLimit: {
      enabled: isProd,
      window: 60,
      max: 100,
      storage: "database",
      customRules: {
        "/sign-in/email": {
          window: 60,
          max: 10,
        },
        "/change-password": {
          window: 60,
          max: 5,
        },
      },
    },
    plugins: [nextCookies()],
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
export type AuthSession = AuthInstance["$Infer"]["Session"];

const globalForAuth = globalThis as unknown as {
  __autoapplyAuth?: AuthInstance;
};

export function getAuth(): AuthInstance {
  if (!globalForAuth.__autoapplyAuth) {
    globalForAuth.__autoapplyAuth = createAuth();
  }
  return globalForAuth.__autoapplyAuth;
}
