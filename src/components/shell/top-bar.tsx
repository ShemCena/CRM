"use client";

import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  Clock,
  Contact,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useTheme } from "@/components/shell/theme-provider";
import {
  useDashboardSummary,
  type ShellWorkspace,
} from "@/components/shell/sidebar-rail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/modules/auth-rbac/auth-client";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
}

export interface TopBarProps {
  user: ShellUser;
  workspaces: ShellWorkspace[];
  activeWorkspace: ShellWorkspace | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenMobileMenu: () => void;
  onOpenCommandPalette: () => void;
  onSwitchWorkspace: (tenantId: string) => Promise<void>;
  switchingWorkspaceId: string | null;
}

function getBreadcrumbs(pathname: string): { label: string; href?: string }[] {
  if (pathname === "/") {
    return [{ label: "Overview" }];
  }
  if (pathname === "/deals" || pathname.startsWith("/deals/")) {
    return [{ label: "Deals" }];
  }
  if (pathname === "/leads" || pathname.startsWith("/leads/")) {
    return [{ label: "Leads" }];
  }
  if (pathname === "/companies" || pathname.startsWith("/companies/")) {
    return [{ label: "Companies" }];
  }
  if (pathname === "/contacts" || pathname.startsWith("/contacts/")) {
    return [{ label: "Contacts" }];
  }
  if (pathname === "/activities" || pathname.startsWith("/activities/")) {
    return [{ label: "Activities" }];
  }
  if (pathname === "/settings") {
    return [{ label: "Settings", href: "/settings" }, { label: "General" }];
  }
  if (pathname.startsWith("/settings/members")) {
    return [
      { label: "Settings", href: "/settings" },
      { label: "Members & Teams" },
    ];
  }
  if (pathname.startsWith("/settings/custom-fields")) {
    return [
      { label: "Settings", href: "/settings" },
      { label: "Custom Fields" },
    ];
  }
  if (pathname.startsWith("/settings/audit")) {
    return [{ label: "Settings", href: "/settings" }, { label: "Audit Log" }];
  }
  const segments = pathname.split("/").filter(Boolean);
  return segments.map((segment, index) => ({
    label: segment.charAt(0).toUpperCase() + segment.slice(1).replace(/-/g, " "),
    href:
      index < segments.length - 1
        ? `/${segments.slice(0, index + 1).join("/")}`
        : undefined,
  }));
}

function getInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase() || "U";
}

export function TopBar({
  user,
  workspaces,
  activeWorkspace,
  collapsed,
  onToggleCollapse,
  onOpenMobileMenu,
  onOpenCommandPalette,
  onSwitchWorkspace,
  switchingWorkspaceId,
}: TopBarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { resolvedTheme, toggleTheme } = useTheme();
  const [signingOut, setSigningOut] = useState(false);

  const dashboardQuery = useDashboardSummary(activeWorkspace?.id);
  const kpis = dashboardQuery.data?.kpis ?? null;
  const overdueTasks = dashboardQuery.data?.triage.overdueTasks ?? [];
  const staleDeals = dashboardQuery.data?.triage.staleDeals ?? [];
  const attentionCount = kpis
    ? kpis.overdueTasksCount + kpis.staleDealsCount
    : 0;

  const isAdmin =
    activeWorkspace?.role === "OWNER" || activeWorkspace?.role === "ADMIN";
  const canWrite =
    isAdmin ||
    activeWorkspace?.role === "MANAGER" ||
    activeWorkspace?.role === "REP";

  const breadcrumbs = getBreadcrumbs(pathname);
  const initials = getInitials(user.name, user.email);

  const handleThemeToggle = () => {
    const nextTheme = resolvedTheme === "dark" ? "light" : "dark";
    toggleTheme();
    if (activeWorkspace) {
      void fetch(`/api/workspaces/${activeWorkspace.id}/preferences`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ themePreference: nextTheme }),
      }).catch(() => {
        // Local preference is already persisted; ignore offline/missing API errors.
      });
    }
  };

  const handleSelectWorkspace = async (tenantId: string) => {
    if (tenantId === activeWorkspace?.id || switchingWorkspaceId) {
      return;
    }
    try {
      await onSwitchWorkspace(tenantId);
    } catch {
      // Handled gracefully by parent/toast if surfaced.
    }
  };

  const handleSignOut = async () => {
    if (signingOut) {
      return;
    }
    setSigningOut(true);
    try {
      await authClient.signOut();
    } finally {
      router.push("/login");
      router.refresh();
    }
  };

  const previewTasks = overdueTasks.slice(0, 3);
  const previewDeals = staleDeals.slice(0, 3);
  const hasPreviewItems = previewTasks.length > 0 || previewDeals.length > 0;

  return (
    <header
      data-testid="top-bar"
      className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-surface/95 px-3 backdrop-blur-sm md:px-5"
    >
      {/* Left: mobile menu / rail toggle + crisp breadcrumb */}
      <div className="flex min-w-0 items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="md:hidden"
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onToggleCollapse}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden md:inline-flex"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          ) : (
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>

        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-1.5 text-xs"
        >
          {breadcrumbs.map((crumb, idx) => (
            <span
              key={`${crumb.label}-${idx}`}
              className="flex min-w-0 items-center gap-1.5"
            >
              {idx > 0 ? (
                <span className="text-text-muted" aria-hidden="true">
                  /
                </span>
              ) : null}
              {crumb.href ? (
                <Link
                  href={crumb.href}
                  className="truncate rounded-sm text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span className="truncate text-sm font-semibold text-text-primary">
                  {crumb.label}
                </span>
              )}
            </span>
          ))}
        </nav>
      </div>

      {/* Center: wide rounded omni-search bar */}
      <div className="hidden min-w-0 flex-1 justify-center px-2 md:flex">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Search deals, contacts, companies"
          className="flex h-9 w-full max-w-md cursor-pointer items-center gap-2.5 rounded-full border border-border-subtle bg-muted px-3.5 text-xs text-text-muted transition-colors hover:border-border-strong hover:bg-surface-hover hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-left">
            Search deals, contacts, companies…
          </span>
          <kbd className="shrink-0 rounded border border-border-subtle bg-surface px-1.5 py-0.5 font-sans text-[10px] font-medium text-text-muted tabular-nums">
            ⌘K
          </kbd>
        </button>
      </div>

      {/* Right: mobile search + workspace pill + quick create + attention popover + theme + account */}
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onOpenCommandPalette}
          aria-label="Open command palette"
          className="md:hidden"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
        </Button>

        {workspaces.length > 0 && activeWorkspace ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Switch active workspace"
              data-testid="workspace-pill-trigger"
              className="hidden h-8 max-w-52 cursor-pointer items-center gap-1.5 rounded-full border border-border-subtle bg-muted px-3 text-xs font-medium text-text-primary transition-colors hover:border-border-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring lg:inline-flex"
            >
              <span className="truncate">{activeWorkspace.name}</span>
              <span className="text-text-muted" aria-hidden="true">
                ·
              </span>
              <span className="shrink-0 text-[10px] font-semibold tracking-wide text-accent-text">
                {activeWorkspace.role}
              </span>
              <ChevronDown
                className="h-3 w-3 shrink-0 text-text-muted"
                aria-hidden="true"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspace.id;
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
        ) : null}

        {canWrite ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Quick create"
              data-testid="quick-create-trigger"
              className="inline-flex h-10 min-w-10 cursor-pointer items-center justify-center gap-1 rounded-lg bg-accent-primary px-2.5 text-xs font-medium text-accent-foreground transition-colors hover:bg-accent-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8 md:min-w-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New</span>
              <ChevronDown
                className="hidden h-3 w-3 opacity-80 sm:inline"
                aria-hidden="true"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuLabel>Create record</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/deals?new=1">
                  <Briefcase
                    className="h-3.5 w-3.5 text-text-muted"
                    aria-hidden="true"
                  />
                  New Deal
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/leads?new=1">
                  <Sparkles
                    className="h-3.5 w-3.5 text-text-muted"
                    aria-hidden="true"
                  />
                  New Lead
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/contacts?new=1">
                  <Contact
                    className="h-3.5 w-3.5 text-text-muted"
                    aria-hidden="true"
                  />
                  New Contact
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/companies?new=1">
                  <Building2
                    className="h-3.5 w-3.5 text-text-muted"
                    aria-hidden="true"
                  />
                  New Company
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/activities?new=1">
                  <Activity
                    className="h-3.5 w-3.5 text-text-muted"
                    aria-hidden="true"
                  />
                  New Activity
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}

        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={
              attentionCount > 0
                ? `Attention queue (${attentionCount} items)`
                : "Attention queue"
            }
            data-testid="attention-bell-trigger"
            className="relative inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8 md:w-8"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {attentionCount > 0 ? (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger-solid px-1 text-[9px] font-semibold leading-none text-danger-foreground tabular-nums">
                {attentionCount > 99 ? "99+" : attentionCount}
              </span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80 p-0">
            <div className="flex items-center justify-between border-b border-border-subtle px-3 py-2.5">
              <span className="text-xs font-semibold text-text-primary">
                Attention Queue
              </span>
              {attentionCount > 0 ? (
                <Badge variant="warning">{attentionCount} open</Badge>
              ) : (
                <Badge variant="success">All clear</Badge>
              )}
            </div>

            <div className="max-h-72 overflow-y-auto p-1">
              {dashboardQuery.isLoading ? (
                <div className="px-2.5 py-4 text-center text-xs text-text-muted">
                  Loading triage items…
                </div>
              ) : !hasPreviewItems ? (
                <div className="px-2.5 py-4 text-center text-xs text-text-secondary">
                  No overdue tasks or stale deals right now.
                </div>
              ) : (
                <>
                  {previewTasks.length > 0 ? (
                    <>
                      <DropdownMenuLabel className="flex items-center justify-between py-1">
                        <span>Overdue tasks</span>
                        <span className="tabular-nums">
                          {kpis?.overdueTasksCount ?? previewTasks.length}
                        </span>
                      </DropdownMenuLabel>
                      {previewTasks.map((task) => (
                        <DropdownMenuItem
                          key={task.id}
                          asChild
                          className="items-start gap-2 py-2"
                        >
                          <Link href="/activities?filter=overdue">
                            <Clock
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger-text"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-text-primary">
                                {task.title}
                              </div>
                              <div className="truncate text-[11px] font-normal text-text-muted tabular-nums">
                                {task.daysOverdue}d overdue
                                {task.dealTitle ? ` · ${task.dealTitle}` : ""}
                              </div>
                            </div>
                          </Link>
                        </DropdownMenuItem>
                      ))}
                    </>
                  ) : null}

                  {previewDeals.length > 0 ? (
                    <>
                      {previewTasks.length > 0 ? (
                        <DropdownMenuSeparator className="mx-0" />
                      ) : null}
                      <DropdownMenuLabel className="flex items-center justify-between py-1">
                        <span>Stale deals</span>
                        <span className="tabular-nums">
                          {kpis?.staleDealsCount ?? previewDeals.length}
                        </span>
                      </DropdownMenuLabel>
                      {previewDeals.map((deal) => (
                        <DropdownMenuItem
                          key={deal.id}
                          asChild
                          className="items-start gap-2 py-2"
                        >
                          <Link href={`/deals?id=${encodeURIComponent(deal.id)}`}>
                            <AlertTriangle
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-text"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-text-primary">
                                {deal.title}
                              </div>
                              <div className="truncate text-[11px] font-normal text-text-muted tabular-nums">
                                {deal.daysInStage}d in {deal.stageName}
                              </div>
                            </div>
                          </Link>
                        </DropdownMenuItem>
                      ))}
                    </>
                  ) : null}
                </>
              )}
            </div>

            <div className="border-t border-border-subtle p-1">
              <DropdownMenuItem asChild className="justify-between text-accent-text">
                <Link href="/activities?filter=overdue">
                  <span>View all attention</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </DropdownMenuItem>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleThemeToggle}
          aria-label={
            resolvedTheme === "dark"
              ? "Switch to light mode"
              : "Switch to dark mode"
          }
          data-testid="theme-toggle"
        >
          {resolvedTheme === "dark" ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="Account menu"
            data-testid="account-menu-trigger"
            className="inline-flex h-10 min-w-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border-subtle bg-surface px-1.5 text-xs font-medium text-text-primary transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8 md:min-w-0"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent-subtle text-[10px] font-semibold text-accent-text tabular-nums">
              {initials}
            </span>
            <span className="hidden max-w-28 truncate lg:inline">
              {user.name}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel className="py-2">
              <div className="truncate text-xs font-semibold text-text-primary">
                {user.name}
              </div>
              <div className="truncate text-[11px] font-normal text-text-secondary">
                {user.email}
              </div>
              {activeWorkspace ? (
                <div className="mt-1.5 flex items-center gap-1.5">
                  <Badge variant="accent">{activeWorkspace.role}</Badge>
                  <span className="truncate text-[10px] font-normal text-text-muted">
                    {activeWorkspace.name}
                  </span>
                </div>
              ) : null}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings
                  className="h-3.5 w-3.5 text-text-muted"
                  aria-hidden="true"
                />
                Workspace Settings
              </Link>
            </DropdownMenuItem>
            {isAdmin ? (
              <>
                <DropdownMenuItem asChild>
                  <Link href="/settings/members">
                    <Users
                      className="h-3.5 w-3.5 text-text-muted"
                      aria-hidden="true"
                    />
                    Members & Teams
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/settings/custom-fields">
                    <SlidersHorizontal
                      className="h-3.5 w-3.5 text-text-muted"
                      aria-hidden="true"
                    />
                    Custom Fields
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/settings/audit">
                    <ShieldCheck
                      className="h-3.5 w-3.5 text-text-muted"
                      aria-hidden="true"
                    />
                    Audit Log
                  </Link>
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              destructive
              disabled={signingOut}
              data-testid="account-sign-out"
              onSelect={() => {
                void handleSignOut();
              }}
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              {signingOut ? "Signing out..." : "Sign out"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
