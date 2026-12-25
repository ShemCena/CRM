import { and, asc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DbSetupScreen } from "@/components/dev/db-setup-screen";
import { AppShell } from "@/components/shell/app-shell";
import type { ShellWorkspace } from "@/components/shell/sidebar-rail";
import { getDb } from "@/db";
import { memberships, teams, tenants } from "@/db/schema";
import { safeParseEnv } from "@/lib/env";
import { getAuth } from "@/modules/auth-rbac/auth";

export const dynamic = "force-dynamic";

export default async function AuthenticatedAppLayout({
  children,
}: {
  children: ReactNode;
}) {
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
      id: tenants.id,
      name: tenants.name,
      slug: tenants.slug,
      role: memberships.role,
      teamId: memberships.teamId,
      teamName: teams.name,
      defaultCurrency: tenants.defaultCurrency,
      themePreference: memberships.themePreference,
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

  const workspaces: ShellWorkspace[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    role: row.role,
    teamId: row.teamId,
    teamName: row.teamName ?? null,
    defaultCurrency: row.defaultCurrency.trim(),
    themePreference: row.themePreference,
  }));

  const activeTenantId =
    typeof sessionResult.session.activeTenantId === "string"
      ? sessionResult.session.activeTenantId
      : null;

  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeTenantId) ?? workspaces[0] ?? null;

  return (
    <AppShell
      user={{
        id: sessionResult.user.id,
        name: sessionResult.user.name,
        email: sessionResult.user.email,
      }}
      workspaces={workspaces}
      activeWorkspace={activeWorkspace}
    >
      {children}
    </AppShell>
  );
}
