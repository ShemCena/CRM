import { and, asc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RevenueDashboardClient } from "@/components/dashboard/revenue-dashboard-client";
import { DbSetupScreen } from "@/components/dev/db-setup-screen";
import { getDb } from "@/db";
import { memberships, teams, tenants } from "@/db/schema";
import { safeParseEnv } from "@/lib/env";
import { getAuth } from "@/modules/auth-rbac/auth";

export const dynamic = "force-dynamic";

export default async function WorkspaceOverviewPage() {
  if (process.env.NODE_ENV === "development") {
    const envCheck = safeParseEnv(process.env);
    if (!envCheck.ok) {
      return <DbSetupScreen issues={envCheck.issues} />;
    }
  }

  const requestHeaders = await headers();
  const sessionResult = await getAuth().api.getSession({
    headers: requestHeaders,
  });

  if (!sessionResult?.session || !sessionResult?.user) {
    redirect("/login");
  }

  const db = getDb();
  const rows = await db
    .select({
      tenantId: tenants.id,
      tenantName: tenants.name,
      defaultCurrency: tenants.defaultCurrency,
      role: memberships.role,
      teamName: teams.name,
    })
    .from(memberships)
    .innerJoin(tenants, eq(memberships.tenantId, tenants.id))
    .leftJoin(
      teams,
      and(
        eq(memberships.teamId, teams.id),
        eq(memberships.tenantId, teams.tenantId),
      ),
    )
    .where(
      and(
        eq(memberships.userId, sessionResult.user.id),
        eq(memberships.status, "ACTIVE"),
      ),
    )
    .orderBy(asc(tenants.name));

  const activeTenantId =
    typeof sessionResult.session.activeTenantId === "string"
      ? sessionResult.session.activeTenantId
      : null;

  const active =
    rows.find((row) => row.tenantId === activeTenantId) ?? rows[0] ?? null;

  if (!active) {
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-border-subtle bg-surface p-6">
        <h1 className="text-lg font-semibold tracking-tight text-text-primary">
          No active workspace
        </h1>
        <p className="mt-1 text-sm text-text-secondary">
          Your account is not currently assigned to an active workspace. Contact
          your workspace administrator to request an invitation.
        </p>
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1600px] space-y-6">
          <div className="h-12 w-64 animate-pulse rounded-lg bg-muted" />
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-[138px] animate-pulse rounded-xl border border-border-subtle bg-surface"
              />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="h-[340px] animate-pulse rounded-xl border border-border-subtle bg-surface lg:col-span-7" />
            <div className="h-[340px] animate-pulse rounded-xl border border-border-subtle bg-surface lg:col-span-5" />
          </div>
        </div>
      }
    >
      <RevenueDashboardClient
        tenantId={active.tenantId}
        workspaceName={active.tenantName}
        role={active.role}
        defaultCurrency={active.defaultCurrency.trim()}
        teamName={active.teamName}
      />
    </Suspense>
  );
}
