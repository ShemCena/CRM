"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import {
  useCallback,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { CommandPalette } from "@/components/shell/command-palette";
import {
  SidebarRail,
  type ShellWorkspace,
} from "@/components/shell/sidebar-rail";
import { TopBar, type ShellUser } from "@/components/shell/top-bar";
import { ToastProvider } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

const RAIL_STORAGE_KEY = "autoapply-rail-collapsed";
const RAIL_EVENT = "autoapply-rail-change";

function readRailCollapsed(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(RAIL_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribeRailCollapsed(callback: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  window.addEventListener(RAIL_EVENT, callback);
  return () => window.removeEventListener(RAIL_EVENT, callback);
}

export interface AppShellProps {
  user: ShellUser;
  workspaces: ShellWorkspace[];
  activeWorkspace: ShellWorkspace | null;
  children: ReactNode;
}

export function AppShell({
  user,
  workspaces,
  activeWorkspace,
  children,
}: AppShellProps) {
  const router = useRouter();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );

  const collapsed = useSyncExternalStore(
    subscribeRailCollapsed,
    readRailCollapsed,
    () => false,
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [switchingWorkspaceId, setSwitchingWorkspaceId] = useState<
    string | null
  >(null);

  const handleToggleCollapse = useCallback(() => {
    const next = !readRailCollapsed();
    try {
      window.localStorage.setItem(RAIL_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage errors.
    }
    window.dispatchEvent(new Event(RAIL_EVENT));
  }, []);

  const handleSwitchWorkspace = useCallback(
    async (tenantId: string) => {
      setSwitchingWorkspaceId(tenantId);
      try {
        const res = await fetch("/api/workspaces/switch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId }),
        });
        if (!res.ok) {
          throw new Error("Workspace switch failed");
        }
        await queryClient.invalidateQueries();
        router.refresh();
      } finally {
        setSwitchingWorkspaceId(null);
      }
    },
    [queryClient, router],
  );

  return (
    <NuqsAdapter>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <div className="flex min-h-screen w-full overflow-x-clip bg-canvas text-text-primary">
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-accent-primary focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-foreground focus:shadow-md focus:outline-none focus:ring-2 focus:ring-focus-ring"
            >
              Skip to main content
            </a>
            <SidebarRail
              workspaces={workspaces}
              activeWorkspace={activeWorkspace}
              collapsed={collapsed}
              mobileOpen={mobileOpen}
              onMobileOpenChange={setMobileOpen}
              onSwitchWorkspace={handleSwitchWorkspace}
              switchingWorkspaceId={switchingWorkspaceId}
            />

            <div
              className={cn(
                "flex min-w-0 flex-1 flex-col",
                collapsed ? "md:pl-16" : "md:pl-[240px]",
              )}
            >
              <TopBar
                user={user}
                workspaces={workspaces}
                activeWorkspace={activeWorkspace}
                collapsed={collapsed}
                onToggleCollapse={handleToggleCollapse}
                onOpenMobileMenu={() => setMobileOpen(true)}
                onOpenCommandPalette={() => setCommandOpen(true)}
                onSwitchWorkspace={handleSwitchWorkspace}
                switchingWorkspaceId={switchingWorkspaceId}
              />

              <main
                id="main-content"
                tabIndex={-1}
                className="flex-1 min-w-0 bg-canvas p-4 focus:outline-none md:p-6"
              >
                {children}
              </main>
            </div>
          </div>

          <CommandPalette
            open={commandOpen}
            onOpenChange={setCommandOpen}
            workspaces={workspaces}
            activeWorkspaceId={activeWorkspace?.id ?? null}
            onSwitchWorkspace={handleSwitchWorkspace}
          />
        </ToastProvider>
      </QueryClientProvider>
    </NuqsAdapter>
  );
}
