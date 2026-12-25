"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Globe, Lock, Palette, Settings2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTheme } from "@/components/shell/theme-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { ThemePreference, WorkspaceRole } from "@/db/schema/enums";
import { cn } from "@/lib/utils";

interface WorkspaceSummaryDto {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  teamId: string | null;
  defaultCurrency: string;
  repCsvExportEnabled: boolean;
  themePreference: ThemePreference;
}

interface SessionResponse {
  session?: {
    activeTenantId?: string | null;
  } | null;
}

interface ApiSuccess<T> {
  data: T;
  correlationId: string;
}

interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    correlationId?: string;
    fieldErrors?: Record<string, string[]>;
  };
}

class ClientApiError extends Error {
  status: number;
  correlationId: string | null;
  fieldErrors: Record<string, string[]>;

  constructor(
    status: number,
    message: string,
    correlationId: string | null = null,
    fieldErrors: Record<string, string[]> = {},
  ) {
    super(message);
    this.status = status;
    this.correlationId = correlationId;
    this.fieldErrors = fieldErrors;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ClientApiError(
      res.status,
      body?.error?.message ?? `Request failed (${res.status})`,
      body?.error?.correlationId ?? null,
      body?.error?.fieldErrors ?? {},
    );
  }
  return (await res.json()) as T;
}

interface SettingsFormProps {
  settings: WorkspaceSummaryDto;
  canEdit: boolean;
  onSaved: () => void;
}

const THEME_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
  description: string;
}[] = [
  {
    value: "light",
    label: "Light Matte",
    description: "Crisp neutral daylight canvas (default).",
  },
  {
    value: "dark",
    label: "Dark Obsidian",
    description: "Low-glare matte charcoal workspace.",
  },
  {
    value: "system",
    label: "System",
    description: "Match your operating system appearance.",
  },
];

function WorkspaceSettingsForm({ settings, canEdit, onSaved }: SettingsFormProps) {
  const { toast } = useToast();
  const { theme, setTheme } = useTheme();
  const [name, setName] = useState(settings.name);
  const [defaultCurrency, setDefaultCurrency] = useState(
    settings.defaultCurrency.trim().toUpperCase(),
  );
  const [repCsvExportEnabled, setRepCsvExportEnabled] = useState(
    settings.repCsvExportEnabled,
  );
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<ClientApiError | null>(null);
  const [themeError, setThemeError] = useState<string | null>(null);
  const [savingTheme, setSavingTheme] = useState<ThemePreference | null>(null);

  const mutation = useMutation({
    mutationFn: async (patch: {
      name?: string;
      defaultCurrency?: string;
      repCsvExportEnabled?: boolean;
    }) => {
      return fetchJson<ApiSuccess<WorkspaceSummaryDto>>(
        `/api/workspaces/${settings.id}/settings`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      );
    },
    onSuccess: () => {
      setFormError(null);
      setSavedNotice("Workspace settings updated.");
      toast({
        title: "Workspace settings saved",
        variant: "success",
      });
      onSaved();
    },
    onError: (err) => {
      setSavedNotice(null);
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to update settings.");
      setFormError(clientErr);
      toast({
        title: "Could not save settings",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleThemeSelect = async (next: ThemePreference) => {
    setThemeError(null);
    const previous = theme;
    setTheme(next);
    setSavingTheme(next);
    try {
      await fetchJson<
        ApiSuccess<{ tenantId: string; themePreference: ThemePreference }>
      >(`/api/workspaces/${settings.id}/preferences`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ themePreference: next }),
      });
      toast({
        title: "Appearance updated",
        description: `Switched to ${THEME_OPTIONS.find((o) => o.value === next)?.label ?? next}.`,
        variant: "success",
      });
      onSaved();
    } catch (err) {
      setTheme(previous);
      const message =
        err instanceof ClientApiError
          ? err.message
          : "Failed to save theme preference.";
      setThemeError(message);
      toast({
        title: "Could not update appearance",
        description: message,
        variant: "error",
      });
    } finally {
      setSavingTheme(null);
    }
  };

  const normalizedName = name.trim();
  const normalizedCurrency = defaultCurrency.trim().toUpperCase();
  const isDirty =
    normalizedName !== settings.name ||
    normalizedCurrency !== settings.defaultCurrency.trim().toUpperCase() ||
    repCsvExportEnabled !== settings.repCsvExportEnabled;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEdit || !isDirty || mutation.isPending) {
      return;
    }

    const patch: {
      name?: string;
      defaultCurrency?: string;
      repCsvExportEnabled?: boolean;
    } = {};

    if (normalizedName !== settings.name) {
      patch.name = normalizedName;
    }
    if (normalizedCurrency !== settings.defaultCurrency.trim().toUpperCase()) {
      patch.defaultCurrency = normalizedCurrency;
    }
    if (repCsvExportEnabled !== settings.repCsvExportEnabled) {
      patch.repCsvExportEnabled = repCsvExportEnabled;
    }

    mutation.mutate(patch);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {!canEdit ? (
        <div
          data-testid="settings-readonly-banner"
          className="flex items-start gap-2.5 rounded-lg border border-border-subtle bg-muted px-3.5 py-2.5 text-xs text-text-secondary"
        >
          <Lock
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted"
            aria-hidden="true"
          />
          <span>
            Read-only view. Only{" "}
            <strong className="text-text-primary">OWNER</strong> and{" "}
            <strong className="text-text-primary">ADMIN</strong> roles can
            update workspace settings. Appearance preferences remain editable
            for your account.
          </span>
        </div>
      ) : null}

      {savedNotice ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-border-subtle bg-success-bg px-3.5 py-2.5 text-xs font-medium text-success-text"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          {savedNotice}
        </div>
      ) : null}

      {formError ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3.5 py-2.5 text-xs text-danger-text"
        >
          <p className="font-medium">{formError.message}</p>
          {formError.correlationId ? (
            <p className="mt-1 font-mono text-[10px] opacity-80 tabular-nums">
              Ref: {formError.correlationId}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Section 1: General */}
        <section
          aria-labelledby="settings-section-general"
          className="space-y-4 rounded-xl border border-border-subtle bg-surface p-5 md:p-6"
        >
          <div className="flex items-start gap-2.5 border-b border-border-subtle pb-3">
            <Settings2
              className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
            <div>
              <h2
                id="settings-section-general"
                className="text-sm font-semibold text-text-primary"
              >
                General
              </h2>
              <p className="mt-0.5 text-xs text-text-secondary">
                Workspace identity, URL slug, and tenant reference.
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="workspace-name"
                className="block text-xs font-medium text-text-primary"
              >
                Workspace name
              </label>
              <input
                id="workspace-name"
                name="name"
                type="text"
                required
                maxLength={120}
                disabled={!canEdit || mutation.isPending}
                value={name}
                onChange={(event) => {
                  setSavedNotice(null);
                  setName(event.target.value);
                }}
                className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary md:h-9"
              />
              {formError?.fieldErrors.name?.[0] ? (
                <p className="text-[11px] text-danger-text">
                  {formError.fieldErrors.name[0]}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="workspace-slug"
                className="block text-xs font-medium text-text-primary"
              >
                Workspace slug
              </label>
              <input
                id="workspace-slug"
                type="text"
                readOnly
                disabled
                value={settings.slug}
                className="block h-10 w-full rounded-lg border border-border-subtle bg-muted px-3 font-mono text-xs text-text-secondary md:h-9"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="workspace-id"
                className="block text-xs font-medium text-text-primary"
              >
                Workspace ID
              </label>
              <input
                id="workspace-id"
                type="text"
                readOnly
                disabled
                value={settings.id}
                className="block h-10 w-full rounded-lg border border-border-subtle bg-muted px-3 font-mono text-[11px] text-text-secondary tabular-nums md:h-9"
              />
            </div>
          </div>
        </section>

        {/* Section 2: Localization */}
        <section
          aria-labelledby="settings-section-localization"
          className="space-y-4 rounded-xl border border-border-subtle bg-surface p-5 md:p-6"
        >
          <div className="flex items-start gap-2.5 border-b border-border-subtle pb-3">
            <Globe
              className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
            <div>
              <h2
                id="settings-section-localization"
                className="text-sm font-semibold text-text-primary"
              >
                Localization
              </h2>
              <p className="mt-0.5 text-xs text-text-secondary">
                Default currency used for new deals, leads, and revenue totals.
              </p>
            </div>
          </div>

          <div className="max-w-xs space-y-1.5">
            <label
              htmlFor="workspace-currency"
              className="block text-xs font-medium text-text-primary"
            >
              Default currency (ISO 4217)
            </label>
            <input
              id="workspace-currency"
              name="defaultCurrency"
              type="text"
              required
              maxLength={3}
              pattern="[A-Z]{3}"
              disabled={!canEdit || mutation.isPending}
              value={defaultCurrency}
              onChange={(event) => {
                setSavedNotice(null);
                setDefaultCurrency(event.target.value.toUpperCase());
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 font-mono text-sm text-text-primary uppercase tabular-nums transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary md:h-9"
            />
            {formError?.fieldErrors.defaultCurrency?.[0] ? (
              <p className="text-[11px] text-danger-text">
                {formError.fieldErrors.defaultCurrency[0]}
              </p>
            ) : null}
          </div>
        </section>

        {/* Section 3: Security & Access */}
        <section
          aria-labelledby="settings-section-security"
          className="space-y-4 rounded-xl border border-border-subtle bg-surface p-5 md:p-6"
        >
          <div className="flex items-start gap-2.5 border-b border-border-subtle pb-3">
            <Lock
              className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
            <div>
              <h2
                id="settings-section-security"
                className="text-sm font-semibold text-text-primary"
              >
                Security &amp; Access
              </h2>
              <p className="mt-0.5 text-xs text-text-secondary">
                Control data export privileges across workspace roles.
              </p>
            </div>
          </div>

          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <label
                htmlFor="rep-csv-export"
                className="block text-xs font-semibold text-text-primary"
              >
                Rep CSV export policy
              </label>
              <p className="text-xs leading-relaxed text-text-secondary">
                Disabled by default. When off, only Owners, Admins, and Managers
                (scoped to their team) can export CSV data.
              </p>
            </div>
            <input
              id="rep-csv-export"
              type="checkbox"
              checked={repCsvExportEnabled}
              disabled={!canEdit || mutation.isPending}
              onChange={(event) => {
                setSavedNotice(null);
                setRepCsvExportEnabled(event.target.checked);
              }}
              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded-sm accent-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed"
            />
          </div>
          <div>
            <Badge variant={repCsvExportEnabled ? "warning" : "neutral"}>
              {repCsvExportEnabled ? "REP export enabled" : "REP export disabled"}
            </Badge>
          </div>
        </section>

        {/* Section 4: Appearance */}
        <section
          aria-labelledby="settings-section-appearance"
          className="space-y-4 rounded-xl border border-border-subtle bg-surface p-5 md:p-6"
        >
          <div className="flex items-start gap-2.5 border-b border-border-subtle pb-3">
            <Palette
              className="mt-0.5 h-4 w-4 shrink-0 text-text-muted"
              aria-hidden="true"
            />
            <div>
              <h2
                id="settings-section-appearance"
                className="text-sm font-semibold text-text-primary"
              >
                Appearance
              </h2>
              <p className="mt-0.5 text-xs text-text-secondary">
                Choose your theme preference for this workspace.
              </p>
            </div>
          </div>

          {themeError ? (
            <div
              role="alert"
              className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
            >
              {themeError}
            </div>
          ) : null}

          <div
            role="radiogroup"
            aria-label="Theme preference"
            className="grid gap-2.5 sm:grid-cols-3"
          >
            {THEME_OPTIONS.map((option) => {
              const active = theme === option.value;
              const pending = savingTheme === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={savingTheme !== null}
                  onClick={() => void handleThemeSelect(option.value)}
                  className={cn(
                    "flex min-h-16 cursor-pointer flex-col items-start rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-60",
                    active
                      ? "border-accent-primary bg-accent-subtle text-text-primary"
                      : "border-border-subtle bg-canvas text-text-secondary hover:bg-muted hover:text-text-primary",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-text-primary">
                      {option.label}
                    </span>
                    {active ? (
                      <Badge variant="accent">
                        {pending ? "Saving…" : "Active"}
                      </Badge>
                    ) : null}
                  </div>
                  <span className="mt-1 text-[11px] leading-4 text-text-secondary">
                    {option.description}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {canEdit ? (
        <div className="flex items-center justify-end gap-3">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={!isDirty || mutation.isPending || !normalizedName}
          >
            {mutation.isPending ? "Saving..." : "Save changes"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

export default function WorkspaceSettingsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const sessionQuery = useQuery({
    queryKey: ["session-active-tenant"],
    queryFn: () => fetchJson<SessionResponse>("/api/auth/get-session"),
  });

  const workspacesQuery = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => fetchJson<ApiSuccess<WorkspaceSummaryDto[]>>("/api/workspaces"),
  });

  const activeTenantId =
    typeof sessionQuery.data?.session?.activeTenantId === "string"
      ? sessionQuery.data.session.activeTenantId
      : null;

  const workspaces = workspacesQuery.data?.data ?? [];
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeTenantId) ?? workspaces[0] ?? null;

  const settingsQuery = useQuery({
    queryKey: ["workspace-settings", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: () =>
      fetchJson<ApiSuccess<WorkspaceSummaryDto>>(
        `/api/workspaces/${activeWorkspace?.id}/settings`,
      ),
  });

  const loading =
    sessionQuery.isLoading ||
    workspacesQuery.isLoading ||
    (Boolean(activeWorkspace?.id) && settingsQuery.isLoading);

  const error =
    workspacesQuery.error ?? sessionQuery.error ?? settingsQuery.error;

  const settings = settingsQuery.data?.data ?? activeWorkspace;
  const canEdit =
    settings?.role === "OWNER" || settings?.role === "ADMIN";

  const handleSaved = () => {
    void queryClient.invalidateQueries({
      queryKey: ["workspace-settings", activeWorkspace?.id],
    });
    void queryClient.invalidateQueries({ queryKey: ["workspaces"] });
    router.refresh();
  };

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-text-primary">
            Workspace Settings
          </h1>
          <p className="mt-1 text-xs text-text-secondary">
            Manage workspace identity, default currency, and export policy.
          </p>
        </div>
        {settings ? <Badge variant="accent">{settings.role}</Badge> : null}
      </header>

      {loading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="h-48 animate-pulse rounded-xl border border-border-subtle bg-surface" />
          <div className="h-48 animate-pulse rounded-xl border border-border-subtle bg-surface" />
          <div className="h-40 animate-pulse rounded-xl border border-border-subtle bg-surface" />
          <div className="h-40 animate-pulse rounded-xl border border-border-subtle bg-surface" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-xl border border-border-subtle bg-danger-bg p-5 text-xs text-danger-text"
        >
          <p className="font-semibold">Unable to load workspace settings</p>
          <p className="mt-1">
            {error instanceof Error ? error.message : "Unexpected error."}
          </p>
        </div>
      ) : !settings ? (
        <div className="rounded-xl border border-border-subtle bg-surface p-6 text-sm text-text-secondary">
          No active workspace found for your account.
        </div>
      ) : (
        <WorkspaceSettingsForm
          key={`${settings.id}-${settings.name}-${settings.defaultCurrency}-${String(settings.repCsvExportEnabled)}`}
          settings={settings}
          canEdit={canEdit}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}
