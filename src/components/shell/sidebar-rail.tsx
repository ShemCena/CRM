"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Bell,
  Briefcase,
  Building2,
  Check,
  ChevronsUpDown,
  Contact,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import type { ThemePreference, WorkspaceRole } from "@/db/schema/enums";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { hasPermission } from "@/modules/auth-rbac/permissions";
import type { DashboardDto } from "@/modules/dashboard/dto";

export interface ShellWorkspace {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  teamId: string | null;
  teamName: string | null;
  defaultCurrency: string;
  themePreference: ThemePreference;
}

type CountKey =
  | "attention"
  | "deals"
  | "leads"
  | "companies"
  | "contacts";

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  exact?: boolean;
  matchPath?: string;
  matchQuery?: { key: string; value: string };
  countKey?: CountKey;
}

interface NavSection {
  id: string;
  label: string;
  items: readonly NavItem[];
}

const NAV_SECTIONS: readonly NavSection[] = [
  {
    id: "workspace",
    label: "WORKSPACE",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard, exact: true },
      {
        href: "/activities?filter=overdue",
        label: "Attention",
        icon: Bell,
        matchPath: "/activities",
        matchQuery: { key: "filter", value: "overdue" },
        countKey: "attention",
      },
    ],
  },
  {
    id: "crm",
    label: "CRM",
    items: [
      { href: "/deals", label: "Deals", icon: Briefcase, countKey: "deals" },
      { href: "/leads", label: "Leads", icon: Sparkles, countKey: "leads" },
      {
        href: "/companies",
        label: "Companies",
        icon: Building2,
        countKey: "companies",
      },
      {
        href: "/contacts",
        label: "Contacts",
        icon: Contact,
        countKey: "contacts",
      },
      {
        href: "/activities",
        label: "Activities",
        icon: Activity,
        matchPath: "/activities",
      },
    ],
  },
  {
    id: "admin",
    label: "ADMIN",
    items: [
      { href: "/settings/members", label: "Members & Teams", icon: Users },
      {
        href: "/settings/custom-fields",
        label: "Custom Fields",
        icon: SlidersHorizontal,
      },
      { href: "/settings/audit", label: "Audit Log", icon: ShieldCheck },
      { href: "/settings", label: "Settings", icon: Settings, exact: true },
    ],
  },
];

export interface SidebarRailProps {
  workspaces: ShellWorkspace[];
  activeWorkspace: ShellWorkspace | null;
  collapsed: boolean;
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
  onSwitchWorkspace: (tenantId: string) => Promise<void>;
  switchingWorkspaceId: string | null;
}

export function useDashboardSummary(tenantId: string | null | undefined) {
  return useQuery({
    queryKey: ["workspace-dashboard-counts", tenantId ?? "none"],
    enabled: Boolean(tenantId),
    staleTime: 60_000,
    queryFn: async (): Promise<DashboardDto | null> => {
      const res = await fetch(`/api/workspaces/${tenantId}/dashboard?range=30d`);
      if (!res.ok) {
        return null;
      }
      const json = (await res.json()) as { data?: DashboardDto };
      return json.data ?? null;
    },
  });
}

export function useDashboardNavCounts(tenantId: string | null | undefined) {
  return useQuery({
    queryKey: ["workspace-dashboard-counts", tenantId ?? "none"],
    enabled: Boolean(tenantId),
    staleTime: 60_000,
    queryFn: async (): Promise<DashboardDto | null> => {
      const res = await fetch(`/api/workspaces/${tenantId}/dashboard?range=30d`);
      if (!res.ok) {
        return null;
      }
      const json = (await res.json()) as { data?: DashboardDto };
      return json.data ?? null;
    },
    select: (data) => data?.kpis ?? null,
  });
}

function isNavActive(
  pathname: string,
  searchParams: URLSearchParams | null,
  item: NavItem,
): boolean {
  if (item.matchQuery && item.matchPath) {
    return (
      pathname === item.matchPath &&
      searchParams?.get(item.matchQuery.key) === item.matchQuery.value
    );
  }
  if (item.matchPath === "/activities") {
    return (
      (pathname === "/activities" || pathname.startsWith("/activities/")) &&
      searchParams?.get("filter") !== "overdue"
    );
  }
  if (item.exact) {
    return pathname === item.href;
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function WorkspaceBrandMark() {
  return (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-primary text-accent-foreground"
      aria-hidden="true"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M8 2L13.5 12.5H10.7L8 7.1L5.3 12.5H2.5L8 2Z"
          fill="currentColor"
        />
      </svg>
    </span>
  );
}

function RailNavLinks({
  collapsed,
  onNavigate,
  counts,
  isAdmin,
  canReadAudit,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
  counts: Record<CountKey, number | null>;
  isAdmin: boolean;
  canReadAudit: boolean;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const sections = NAV_SECTIONS.map((section) => {
    if (section.id !== "admin" || isAdmin) {
      return section;
    }
    return {
      ...section,
      items: section.items.filter(
        (item) =>
          item.href === "/settings" ||
          (canReadAudit && item.href === "/settings/audit"),
      ),
    };
  });

  return (
    <nav
      aria-label="Primary navigation"
      className="flex-1 overflow-y-auto px-2 py-2"
    >
      {sections.map((section, sectionIndex) => (
        <div
          key={section.id}
          className={cn(sectionIndex > 0 && "mt-3")}
        >
          {collapsed ? (
            sectionIndex > 0 ? (
              <div
                aria-hidden="true"
                className="mx-1.5 my-2 h-px bg-border-subtle"
              />
            ) : null
          ) : (
            <div className="px-2.5 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
              {section.label}
            </div>
          )}

          <div className="space-y-0.5">
            {section.items.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(pathname, searchParams, item);
              const rawCount = item.countKey ? counts[item.countKey] : null;
              const showCount =
                !collapsed && typeof rawCount === "number" && rawCount > 0;
              const isAttention = item.countKey === "attention";

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  title={collapsed ? item.label : undefined}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors md:min-h-0 md:py-1.5",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    active
                      ? "bg-accent-subtle text-accent-text"
                      : "text-text-secondary hover:bg-surface hover:text-text-primary",
                    collapsed && "justify-center px-0",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {collapsed ? (
                    <span className="sr-only">{item.label}</span>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate">
                        {item.label}
                      </span>
                      {showCount ? (
                        <span
                          className={cn(
                            "shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums",
                            isAttention
                              ? "bg-warning-bg text-warning-text"
                              : active
                                ? "bg-surface text-accent-text"
                                : "bg-surface text-text-muted",
                          )}
                        >
                          {rawCount > 99 ? "99+" : rawCount}
                        </span>
                      ) : null}
                    </>
                  )}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

function RailContent({
  workspaces,
  activeWorkspace,
  collapsed,
  onNavigate,
  onSwitchWorkspace,
  switchingWorkspaceId,
}: {
  workspaces: ShellWorkspace[];
  activeWorkspace: ShellWorkspace | null;
  collapsed: boolean;
  onNavigate?: () => void;
  onSwitchWorkspace: (tenantId: string) => Promise<void>;
  switchingWorkspaceId: string | null;
}) {
  const [switchError, setSwitchError] = useState<string | null>(null);
  const countsQuery = useDashboardNavCounts(activeWorkspace?.id);
  const kpis = countsQuery.data;

  const counts: Record<CountKey, number | null> = {
    attention: kpis ? kpis.overdueTasksCount + kpis.staleDealsCount : null,
    deals: kpis ? kpis.dealsCount : null,
    leads: kpis ? kpis.openLeadsCount : null,
    companies: kpis ? kpis.companiesCount : null,
    contacts: kpis ? kpis.contactsCount : null,
  };

  const handleSelectWorkspace = async (tenantId: string) => {
    if (tenantId === activeWorkspace?.id || switchingWorkspaceId) {
      return;
    }
    setSwitchError(null);
    try {
      await onSwitchWorkspace(tenantId);
      onNavigate?.();
    } catch {
      setSwitchError("Could not switch workspace.");
    }
  };

  return (
    <div className="flex h-full flex-col bg-muted">
      {/* Workspace switcher header */}
      <div
        className={cn(
          "flex h-14 shrink-0 items-center border-b border-border-subtle",
          collapsed ? "justify-center px-2" : "px-3",
        )}
      >
        {workspaces.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Switch workspace"
              className={cn(
                "flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-surface md:min-h-0",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                collapsed && "w-auto justify-center p-1",
              )}
            >
              <WorkspaceBrandMark />
              {collapsed ? null : (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-text-primary">
                      {activeWorkspace?.name ?? "Select workspace"}
                    </div>
                    <div className="truncate text-[10px] font-medium text-text-muted">
                      {activeWorkspace?.role ?? "Workspace"}
                    </div>
                  </div>
                  <ChevronsUpDown
                    className="h-3.5 w-3.5 shrink-0 text-text-muted"
                    aria-hidden="true"
                  />
                </>
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspace?.id;
                return (
                  <DropdownMenuItem
                    key={ws.id}
                    disabled={switchingWorkspaceId === ws.id}
                    onSelect={() => {
                      void handleSelectWorkspace(ws.id);
                    }}
                    className="justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-text-primary">
                        {ws.name}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <Badge variant={isActive ? "accent" : "neutral"}>
                          {ws.role}
                        </Badge>
                        <span className="truncate text-[10px] text-text-muted tabular-nums">
                          {ws.defaultCurrency}
                        </span>
                      </div>
                    </div>
                    {isActive ? (
                      <Check
                        className="h-3.5 w-3.5 shrink-0 text-accent-text"
                        aria-hidden="true"
                      />
                    ) : null}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <div className="flex items-center gap-2">
            <WorkspaceBrandMark />
            {collapsed ? null : (
              <span className="text-xs font-semibold text-text-primary">
                AutoApply CRM
              </span>
            )}
          </div>
        )}
      </div>

      {switchError && !collapsed ? (
        <div
          role="alert"
          className="mx-3 mt-2 rounded-md border border-border-subtle bg-danger-bg px-2.5 py-1.5 text-[11px] text-danger-text"
        >
          {switchError}
        </div>
      ) : null}

      {/* Grouped navigation */}
      <Suspense fallback={<div className="flex-1" />}>
        <RailNavLinks
          collapsed={collapsed}
          onNavigate={onNavigate}
          counts={counts}
          isAdmin={
            activeWorkspace?.role === "OWNER" ||
            activeWorkspace?.role === "ADMIN"
          }
          canReadAudit={
            activeWorkspace
              ? hasPermission(activeWorkspace.role, "audit:read")
              : false
          }
        />
      </Suspense>

      {/* Subtle footer metadata */}
      {collapsed ? null : (
        <div className="shrink-0 border-t border-border-subtle px-3 py-2.5">
          <div className="truncate text-[11px] font-medium text-text-muted">
            {activeWorkspace?.teamName ?? "All teams"}
          </div>
          <div className="truncate text-[10px] text-text-muted tabular-nums">
            {activeWorkspace?.slug ?? "autoapply"}
          </div>
        </div>
      )}
    </div>
  );
}

export function SidebarRail({
  workspaces,
  activeWorkspace,
  collapsed,
  mobileOpen,
  onMobileOpenChange,
  onSwitchWorkspace,
  switchingWorkspaceId,
}: SidebarRailProps) {
  return (
    <>
      <aside
        data-testid="sidebar-rail"
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden h-dvh shrink-0 flex-col overflow-hidden border-r border-border-subtle bg-muted md:flex",
          collapsed ? "w-16" : "w-[240px]",
        )}
      >
        <RailContent
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          collapsed={collapsed}
          onSwitchWorkspace={onSwitchWorkspace}
          switchingWorkspaceId={switchingWorkspaceId}
        />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent
          side="left"
          hideClose
          className="w-[240px] max-w-[85vw] p-0"
          data-testid="mobile-sidebar-sheet"
        >
          <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Switch workspaces or navigate between pages.
          </SheetDescription>
          <RailContent
            workspaces={workspaces}
            activeWorkspace={activeWorkspace}
            collapsed={false}
            onNavigate={() => onMobileOpenChange(false)}
            onSwitchWorkspace={onSwitchWorkspace}
            switchingWorkspaceId={switchingWorkspaceId}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}
