"use client";

import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import {
  Activity,
  Bell,
  Briefcase,
  Building2,
  Contact,
  LayoutDashboard,
  Loader2,
  Monitor,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ShellWorkspace } from "@/components/shell/sidebar-rail";
import { useTheme } from "@/components/shell/theme-provider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { GlobalSearchDto, SearchHitDto } from "@/modules/dashboard/dto";

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: ShellWorkspace[];
  activeWorkspaceId: string | null;
  onSwitchWorkspace: (tenantId: string) => Promise<void>;
}

const ITEM_CLASS =
  "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium text-text-primary outline-none select-none data-[selected=true]:bg-muted data-[selected=true]:text-text-primary md:min-h-0";

const GROUP_CLASS =
  "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.06em] [&_[cmdk-group-heading]]:text-text-muted";

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function buildHitHref(entity: "deals" | "leads" | "companies" | "contacts", hit: SearchHitDto): string {
  return hit.href || `/${entity}?id=${encodeURIComponent(hit.id)}`;
}

export function CommandPalette({
  open,
  onOpenChange,
  workspaces,
  activeWorkspaceId,
  onSwitchWorkspace,
}: CommandPaletteProps) {
  const router = useRouter();
  const { setTheme } = useTheme();
  const [search, setSearch] = useState("");
  const debouncedQuery = useDebouncedValue(search.trim(), 200);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setSearch("");
    }
    onOpenChange(next);
  };

  const searchEnabled =
    open && Boolean(activeWorkspaceId) && debouncedQuery.length >= 2;

  const searchQuery = useQuery({
    queryKey: ["command-search", activeWorkspaceId, debouncedQuery],
    enabled: searchEnabled,
    staleTime: 10_000,
    queryFn: async ({ signal }) => {
      const res = await fetch(
        `/api/workspaces/${activeWorkspaceId}/search?q=${encodeURIComponent(debouncedQuery)}`,
        { signal },
      );
      if (!res.ok) {
        return null;
      }
      const json = (await res.json()) as { data?: GlobalSearchDto };
      return json.data ?? null;
    },
  });

  const hits = searchQuery.data;
  const hasRecordHits = Boolean(
    hits &&
      (hits.deals.length > 0 ||
        hits.leads.length > 0 ||
        hits.companies.length > 0 ||
        hits.contacts.length > 0),
  );

  const navigate = (href: string) => {
    handleOpenChange(false);
    router.push(href);
  };

  const switchWs = (tenantId: string) => {
    handleOpenChange(false);
    void onSwitchWorkspace(tenantId);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        hideClose
        className="max-w-lg overflow-hidden p-0"
        data-testid="command-palette"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search CRM records, jump to pages, create records, or switch workspaces.
        </DialogDescription>
        <Command label="Command menu" className="flex flex-col bg-elevated">
          <div className="flex items-center gap-2 border-b border-border-subtle px-3.5 focus-within:ring-2 focus-within:ring-inset focus-within:ring-focus-ring">
            {searchEnabled && searchQuery.isFetching ? (
              <Loader2
                className="h-4 w-4 shrink-0 animate-spin text-text-muted"
                aria-hidden="true"
              />
            ) : (
              <Search
                className="h-4 w-4 shrink-0 text-text-muted"
                aria-hidden="true"
              />
            )}
            <Command.Input
              value={search}
              onValueChange={setSearch}
              placeholder="Search records, jump to page, or create..."
              className="h-11 w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
            />
            <kbd className="rounded border border-border-subtle bg-muted px-1.5 py-0.5 text-[10px] font-medium text-text-muted">
              Esc
            </kbd>
          </div>

          <Command.List className="max-h-96 overflow-y-auto p-1.5">
            <Command.Empty className="py-8 text-center text-xs text-text-muted">
              {searchEnabled && searchQuery.isFetching
                ? "Searching records..."
                : "No matching records or commands."}
            </Command.Empty>

            {searchEnabled && hasRecordHits && hits ? (
              <Command.Group
                forceMount
                heading="Records"
                className={`mb-1 border-b border-border-subtle pb-1 ${GROUP_CLASS}`}
              >
                {hits.deals.map((hit) => (
                  <Command.Item
                    key={`deal-${hit.id}`}
                    forceMount
                    value={`record deal ${hit.label} ${hit.subtitle ?? ""} ${debouncedQuery}`}
                    onSelect={() => navigate(buildHitHref("deals", hit))}
                    className={ITEM_CLASS}
                  >
                    <Briefcase
                      className="h-4 w-4 shrink-0 text-accent-text"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{hit.label}</span>
                    <span className="shrink-0 text-[10px] text-text-muted">
                      {hit.subtitle ?? "Deal"}
                    </span>
                  </Command.Item>
                ))}
                {hits.leads.map((hit) => (
                  <Command.Item
                    key={`lead-${hit.id}`}
                    forceMount
                    value={`record lead ${hit.label} ${hit.subtitle ?? ""} ${debouncedQuery}`}
                    onSelect={() => navigate(buildHitHref("leads", hit))}
                    className={ITEM_CLASS}
                  >
                    <Sparkles
                      className="h-4 w-4 shrink-0 text-accent-text"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{hit.label}</span>
                    <span className="shrink-0 text-[10px] text-text-muted">
                      {hit.subtitle ?? "Lead"}
                    </span>
                  </Command.Item>
                ))}
                {hits.companies.map((hit) => (
                  <Command.Item
                    key={`company-${hit.id}`}
                    forceMount
                    value={`record company ${hit.label} ${hit.subtitle ?? ""} ${debouncedQuery}`}
                    onSelect={() => navigate(buildHitHref("companies", hit))}
                    className={ITEM_CLASS}
                  >
                    <Building2
                      className="h-4 w-4 shrink-0 text-accent-text"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{hit.label}</span>
                    <span className="shrink-0 text-[10px] text-text-muted">
                      {hit.subtitle ?? "Company"}
                    </span>
                  </Command.Item>
                ))}
                {hits.contacts.map((hit) => (
                  <Command.Item
                    key={`contact-${hit.id}`}
                    forceMount
                    value={`record contact ${hit.label} ${hit.subtitle ?? ""} ${debouncedQuery}`}
                    onSelect={() => navigate(buildHitHref("contacts", hit))}
                    className={ITEM_CLASS}
                  >
                    <Contact
                      className="h-4 w-4 shrink-0 text-accent-text"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{hit.label}</span>
                    <span className="shrink-0 text-[10px] text-text-muted">
                      {hit.subtitle ?? "Contact"}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group heading="Quick Create" className={GROUP_CLASS}>
              <Command.Item
                value="new create deal opportunity"
                onSelect={() => navigate("/deals?new=1")}
                className={ITEM_CLASS}
              >
                <Plus className="h-4 w-4 text-text-muted" aria-hidden="true" />
                New Deal
              </Command.Item>
              <Command.Item
                value="new create lead prospect"
                onSelect={() => navigate("/leads?new=1")}
                className={ITEM_CLASS}
              >
                <Plus className="h-4 w-4 text-text-muted" aria-hidden="true" />
                New Lead
              </Command.Item>
              <Command.Item
                value="new create company account organization"
                onSelect={() => navigate("/companies?new=1")}
                className={ITEM_CLASS}
              >
                <Plus className="h-4 w-4 text-text-muted" aria-hidden="true" />
                New Company
              </Command.Item>
              <Command.Item
                value="new create contact person"
                onSelect={() => navigate("/contacts?new=1")}
                className={ITEM_CLASS}
              >
                <Plus className="h-4 w-4 text-text-muted" aria-hidden="true" />
                New Contact
              </Command.Item>
              <Command.Item
                value="new create task todo follow up"
                onSelect={() => navigate("/activities?new=task")}
                className={ITEM_CLASS}
              >
                <Plus className="h-4 w-4 text-text-muted" aria-hidden="true" />
                New Task
              </Command.Item>
              <Command.Item
                value="new create activity call note meeting email"
                onSelect={() => navigate("/activities?new=activity")}
                className={ITEM_CLASS}
              >
                <Plus className="h-4 w-4 text-text-muted" aria-hidden="true" />
                New Activity
              </Command.Item>
            </Command.Group>

            <Command.Group
              heading="Navigation"
              className={`mt-1 border-t border-border-subtle pt-1 ${GROUP_CLASS}`}
            >
              <Command.Item
                value="overview home dashboard"
                onSelect={() => navigate("/")}
                className={ITEM_CLASS}
              >
                <LayoutDashboard
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Overview
              </Command.Item>
              <Command.Item
                value="attention overdue stale triage queue"
                onSelect={() => navigate("/activities?filter=overdue")}
                className={ITEM_CLASS}
              >
                <Bell className="h-4 w-4 text-text-muted" aria-hidden="true" />
                Attention Queue
              </Command.Item>
              <Command.Item
                value="deals pipeline board revenue"
                onSelect={() => navigate("/deals")}
                className={ITEM_CLASS}
              >
                <Briefcase
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Deals
              </Command.Item>
              <Command.Item
                value="leads triage convert"
                onSelect={() => navigate("/leads")}
                className={ITEM_CLASS}
              >
                <Sparkles
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Leads
              </Command.Item>
              <Command.Item
                value="companies accounts organizations"
                onSelect={() => navigate("/companies")}
                className={ITEM_CLASS}
              >
                <Building2
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Companies
              </Command.Item>
              <Command.Item
                value="contacts people directory"
                onSelect={() => navigate("/contacts")}
                className={ITEM_CLASS}
              >
                <Contact
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Contacts
              </Command.Item>
              <Command.Item
                value="activities tasks timeline notes"
                onSelect={() => navigate("/activities")}
                className={ITEM_CLASS}
              >
                <Activity
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Activities
              </Command.Item>
              <Command.Item
                value="members teams invites roles"
                onSelect={() => navigate("/settings/members")}
                className={ITEM_CLASS}
              >
                <Users
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Members & Teams
              </Command.Item>
              <Command.Item
                value="custom fields schema admin"
                onSelect={() => navigate("/settings/custom-fields")}
                className={ITEM_CLASS}
              >
                <SlidersHorizontal
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Custom Fields
              </Command.Item>
              <Command.Item
                value="audit log history compliance"
                onSelect={() => navigate("/settings/audit")}
                className={ITEM_CLASS}
              >
                <ShieldCheck
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Audit Log
              </Command.Item>
              <Command.Item
                value="workspace settings general"
                onSelect={() => navigate("/settings")}
                className={ITEM_CLASS}
              >
                <Settings
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Workspace Settings
              </Command.Item>
            </Command.Group>

            {workspaces.length > 1 ? (
              <Command.Group
                heading="Switch Workspace"
                className={`mt-1 border-t border-border-subtle pt-1 ${GROUP_CLASS}`}
              >
                {workspaces
                  .filter((ws) => ws.id !== activeWorkspaceId)
                  .map((ws) => (
                    <Command.Item
                      key={ws.id}
                      value={`switch workspace ${ws.name} ${ws.slug}`}
                      onSelect={() => switchWs(ws.id)}
                      className={ITEM_CLASS}
                    >
                      <Building2
                        className="h-4 w-4 text-text-muted"
                        aria-hidden="true"
                      />
                      <span className="flex-1 truncate">{ws.name}</span>
                      <span className="text-[10px] font-medium text-text-muted">
                        {ws.role}
                      </span>
                    </Command.Item>
                  ))}
              </Command.Group>
            ) : null}

            <Command.Group
              heading="Appearance"
              className={`mt-1 border-t border-border-subtle pt-1 ${GROUP_CLASS}`}
            >
              <Command.Item
                value="theme light mode"
                onSelect={() => {
                  setTheme("light");
                  handleOpenChange(false);
                }}
                className={ITEM_CLASS}
              >
                <Sun className="h-4 w-4 text-text-muted" aria-hidden="true" />
                Switch to Light mode
              </Command.Item>
              <Command.Item
                value="theme dark mode"
                onSelect={() => {
                  setTheme("dark");
                  handleOpenChange(false);
                }}
                className={ITEM_CLASS}
              >
                <Moon className="h-4 w-4 text-text-muted" aria-hidden="true" />
                Switch to Dark mode
              </Command.Item>
              <Command.Item
                value="theme system default"
                onSelect={() => {
                  setTheme("system");
                  handleOpenChange(false);
                }}
                className={ITEM_CLASS}
              >
                <Monitor
                  className="h-4 w-4 text-text-muted"
                  aria-hidden="true"
                />
                Use system theme
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
