"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { RotateCcw, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { parseAsString, useQueryState } from "nuqs";
import { Suspense, useMemo } from "react";
import {
  PaginationBar,
  useCursorPagination,
} from "@/components/data/pagination-bar";
import { ResponsiveDataView } from "@/components/data/responsive-data-view";
import {
  DetailDrawer,
  useDrawerParam,
} from "@/components/shell/detail-drawer";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  auditActionValues,
  type AuditAction,
  type ThemePreference,
  type WorkspaceRole,
} from "@/db/schema/enums";
import { hasPermission } from "@/modules/auth-rbac/permissions";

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

interface AuditLogDto {
  id: string;
  actorUserId: string | null;
  actorName?: string | null;
  actorEmail?: string | null;
  actorRole: WorkspaceRole | null;
  actorTeamId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  diffSummary: Record<string, unknown>;
  correlationId: string;
  createdAt: string;
}

interface AuditPageData {
  items: AuditLogDto[];
  nextCursor: string | null;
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
  };
}

class ClientApiError extends Error {
  status: number;
  correlationId: string | null;

  constructor(
    status: number,
    message: string,
    correlationId: string | null = null,
  ) {
    super(message);
    this.status = status;
    this.correlationId = correlationId;
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ClientApiError(
      res.status,
      body?.error?.message ?? `Request failed (${res.status})`,
      body?.error?.correlationId ?? null,
    );
  }
  return (await res.json()) as T;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

function actionBadgeVariant(action: AuditAction): BadgeVariant {
  if (action === "auth.denied" || action.endsWith(".deleted") || action.endsWith(".removed") || action.endsWith(".revoked")) {
    return "danger";
  }
  if (action.endsWith(".suspended")) {
    return "warning";
  }
  if (action.endsWith(".created") || action.endsWith(".accepted")) {
    return "success";
  }
  return "accent";
}

function toIsoBoundary(dateStr: string, endOfDay: boolean): string | null {
  const trimmed = dateStr.trim();
  if (!trimmed) {
    return null;
  }
  const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
  const parsed = new Date(`${trimmed}${suffix}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function AccessDeniedState({
  role,
  correlationId,
}: {
  role?: WorkspaceRole | null;
  correlationId?: string | null;
}) {
  return (
    <section
      data-testid="audit-forbidden-state"
      className="rounded-xl border border-border-subtle bg-surface p-8 text-center"
    >
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-danger-bg text-danger-text">
        <ShieldAlert className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="mt-4 text-xs font-semibold tracking-wider text-text-muted uppercase tabular-nums">
        403
      </div>
      <h2 className="mt-1 text-base font-semibold tracking-tight text-text-primary">
        Access restricted
      </h2>
      <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-text-secondary">
        Audit logs contain security-sensitive workspace events and require{" "}
        <strong className="text-text-primary">OWNER</strong>,{" "}
        <strong className="text-text-primary">ADMIN</strong>, or{" "}
        <strong className="text-text-primary">FINANCE</strong> privileges
        {role ? (
          <>
            {" "}
            (your current role is{" "}
            <strong className="text-text-primary">{role}</strong>)
          </>
        ) : null}
        .
      </p>
      {correlationId ? (
        <p className="mt-3 font-mono text-[11px] text-text-muted tabular-nums">
          Ref: {correlationId}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link
          href="/settings"
          className="inline-flex h-8 items-center justify-center rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          Back to Settings
        </Link>
        <Link
          href="/"
          className="inline-flex h-8 items-center justify-center rounded-lg bg-accent-primary px-3 text-xs font-medium text-accent-foreground transition-colors hover:bg-accent-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          Go to overview
        </Link>
      </div>
    </section>
  );
}

function AuditLogContent() {
  const drawer = useDrawerParam("event");
  const [actionFilter, setActionFilter] = useQueryState(
    "action",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const [entityTypeFilter, setEntityTypeFilter] = useQueryState(
    "entityType",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const [fromFilter, setFromFilter] = useQueryState(
    "from",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const [toFilter, setToFilter] = useQueryState(
    "to",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );

  const sessionQuery = useQuery({
    queryKey: ["session-active-tenant"],
    queryFn: () => fetchJson<SessionResponse>("/api/auth/get-session"),
  });

  const workspacesQuery = useQuery({
    queryKey: ["workspaces"],
    queryFn: () =>
      fetchJson<ApiSuccess<WorkspaceSummaryDto[]>>("/api/workspaces"),
  });

  const activeTenantId =
    typeof sessionQuery.data?.session?.activeTenantId === "string"
      ? sessionQuery.data.session.activeTenantId
      : null;

  const workspaces = workspacesQuery.data?.data ?? [];
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeTenantId) ?? workspaces[0] ?? null;

  const tenantId = activeWorkspace?.id ?? "";
  const canReadAudit = activeWorkspace
    ? hasPermission(activeWorkspace.role, "audit:read")
    : false;

  const fromIso = fromFilter ? toIsoBoundary(fromFilter, false) : null;
  const toIso = toFilter ? toIsoBoundary(toFilter, true) : null;

  const resetKey = `${tenantId}|${actionFilter ?? ""}|${entityTypeFilter ?? ""}|${fromIso ?? ""}|${toIso ?? ""}`;
  const pagination = useCursorPagination({
    defaultLimit: 25,
    resetKey,
  });

  const auditQuery = useQuery<ApiSuccess<AuditPageData>, ClientApiError>({
    queryKey: [
      "audit-logs",
      tenantId,
      actionFilter ?? "",
      entityTypeFilter ?? "",
      fromIso ?? "",
      toIso ?? "",
      pagination.limit,
      pagination.cursor ?? "",
    ],
    enabled: Boolean(tenantId) && canReadAudit,
    placeholderData: keepPreviousData,
    queryFn: () => {
      const params = new URLSearchParams();
      params.set("limit", String(pagination.limit));
      if (pagination.cursor) {
        params.set("cursor", pagination.cursor);
      }
      if (actionFilter) {
        params.set("action", actionFilter);
      }
      if (entityTypeFilter?.trim()) {
        params.set("entityType", entityTypeFilter.trim());
      }
      if (fromIso) {
        params.set("from", fromIso);
      }
      if (toIso) {
        params.set("to", toIso);
      }
      return fetchJson<ApiSuccess<AuditPageData>>(
        `/api/workspaces/${tenantId}/audit?${params.toString()}`,
      );
    },
  });

  const events = useMemo(
    () => auditQuery.data?.data.items ?? [],
    [auditQuery.data],
  );
  const nextCursor = auditQuery.data?.data.nextCursor ?? null;

  const selectedEvent = useMemo(
    () => events.find((item) => item.id === drawer.id) ?? null,
    [events, drawer.id],
  );

  const columns = useMemo<ColumnDef<AuditLogDto, unknown>[]>(
    () => [
      {
        id: "createdAt",
        header: "Timestamp",
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-text-secondary tabular-nums whitespace-nowrap">
            {formatTimestamp(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "action",
        header: "Action",
        cell: ({ row }) => (
          <Badge variant={actionBadgeVariant(row.original.action)}>
            {row.original.action}
          </Badge>
        ),
      },
      {
        id: "entity",
        header: "Entity",
        cell: ({ row }) => (
          <div className="min-w-0 max-w-52">
            <span className="font-medium text-text-primary">
              {row.original.entityType}
            </span>
            <div className="truncate font-mono text-[10px] text-text-muted tabular-nums">
              {row.original.entityId}
            </div>
          </div>
        ),
      },
      {
        id: "actor",
        header: "Actor",
        cell: ({ row }) => (
          <div className="min-w-0">
            {row.original.actorName || row.original.actorEmail ? (
              <div className="truncate text-xs font-medium text-text-primary">
                {row.original.actorName ?? row.original.actorEmail}
              </div>
            ) : null}
            {row.original.actorRole ? (
              <Badge variant="neutral">{row.original.actorRole}</Badge>
            ) : (
              <span className="text-[11px] text-text-muted">System</span>
            )}
          </div>
        ),
      },
      {
        id: "correlationId",
        header: "Correlation ID",
        cell: ({ row }) => (
          <span className="block max-w-36 truncate font-mono text-[11px] text-text-muted tabular-nums">
            {row.original.correlationId}
          </span>
        ),
      },
    ],
    [],
  );

  const activeFilterCount = [
    actionFilter,
    entityTypeFilter,
    fromFilter,
    toFilter,
  ].filter(Boolean).length;
  const hasFilters = activeFilterCount > 0;

  const clearFilters = () => {
    void setActionFilter(null);
    void setEntityTypeFilter(null);
    void setFromFilter(null);
    void setToFilter(null);
  };

  const apiError = auditQuery.error instanceof ClientApiError ? auditQuery.error : null;
  const isForbidden =
    (activeWorkspace && !canReadAudit) || apiError?.status === 403;

  const initialLoading =
    sessionQuery.isLoading ||
    workspacesQuery.isLoading ||
    (Boolean(tenantId) && canReadAudit && auditQuery.isLoading);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-text-primary">
            Audit Log
          </h1>
          <p className="mt-1 text-xs text-text-secondary">
            Immutable, redacted trail of workspace, membership, and security
            events.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasFilters ? (
            <Badge variant="accent">
              {activeFilterCount} {activeFilterCount === 1 ? "filter" : "filters"} active
            </Badge>
          ) : null}
          {events.length > 0 ? (
            <Badge variant="neutral">
              Page {pagination.page} · {events.length} shown
            </Badge>
          ) : null}
        </div>
      </header>

      {isForbidden ? (
        <AccessDeniedState
          role={activeWorkspace?.role}
          correlationId={apiError?.correlationId}
        />
      ) : (
        <>
          {/* Filters */}
          <section
            aria-label="Audit log filters"
            className="aa-card-interactive grid gap-3 rounded-xl border border-border-subtle bg-surface p-4 sm:grid-cols-2 lg:grid-cols-5"
          >
            <div className="space-y-1">
              <label
                htmlFor="audit-filter-action"
                className="block text-[11px] font-medium text-text-muted"
              >
                Action
              </label>
              <select
                id="audit-filter-action"
                value={actionFilter ?? ""}
                onChange={(event) =>
                  void setActionFilter(event.target.value || null)
                }
                className="block h-8 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
              >
                <option value="">All actions</option>
                {auditActionValues.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="audit-filter-entity"
                className="block text-[11px] font-medium text-text-muted"
              >
                Entity type
              </label>
              <input
                id="audit-filter-entity"
                type="text"
                value={entityTypeFilter ?? ""}
                onChange={(event) =>
                  void setEntityTypeFilter(event.target.value || null)
                }
                placeholder="tenant, team, member..."
                className="block h-8 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="audit-filter-from"
                className="block text-[11px] font-medium text-text-muted"
              >
                From date
              </label>
              <input
                id="audit-filter-from"
                type="date"
                value={fromFilter ?? ""}
                onChange={(event) =>
                  void setFromFilter(event.target.value || null)
                }
                className="block h-8 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="audit-filter-to"
                className="block text-[11px] font-medium text-text-muted"
              >
                To date
              </label>
              <input
                id="audit-filter-to"
                type="date"
                value={toFilter ?? ""}
                onChange={(event) =>
                  void setToFilter(event.target.value || null)
                }
                className="block h-8 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
              />
            </div>

            <div className="flex items-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!hasFilters}
                onClick={clearFilters}
                className="w-full"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset filters
              </Button>
            </div>
          </section>

          {auditQuery.error && apiError?.status !== 403 ? (
            <div
              role="alert"
              className="aa-banner-enter rounded-xl border border-border-subtle bg-danger-bg p-4 text-xs text-danger-text"
            >
              <p className="font-semibold">Unable to load audit log</p>
              <p className="mt-1">
                {auditQuery.error instanceof Error
                  ? auditQuery.error.message
                  : "Unexpected error."}
              </p>
            </div>
          ) : (
            <>
              <div className="[&_tbody_tr]:[animation:aa-row-enter_var(--dur-row)_var(--ease-expo-out)_both]">
                <ResponsiveDataView<AuditLogDto>
                  data={events}
                  columns={columns}
                  getRowId={(row) => row.id}
                  ariaLabel="Audit log events"
                  tableTestId="audit-table"
                  cardStackTestId="audit-card-stack"
                  virtualized
                  estimatedRowHeight={56}
                  loading={initialLoading}
                  fetching={auditQuery.isPlaceholderData}
                  selectedId={drawer.id}
                  onRowSelect={(row) => drawer.openItem(row.id)}
                  emptyState={
                    <p className="text-xs text-text-secondary">
                      No audit events match the current filters.
                    </p>
                  }
                  renderCard={(event) => (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge variant={actionBadgeVariant(event.action)}>
                          {event.action}
                        </Badge>
                        <span className="font-mono text-[10px] text-text-muted tabular-nums">
                          {formatTimestamp(event.createdAt)}
                        </span>
                      </div>
                      <div className="min-w-0 text-xs">
                        <span className="font-medium text-text-primary">
                          {event.entityType}
                        </span>{" "}
                        <span className="font-mono text-[11px] text-text-muted break-all tabular-nums">
                          {event.entityId}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-secondary">
                        <span>
                          Actor:{" "}
                          <strong className="font-medium text-text-primary">
                            {event.actorRole ?? "System"}
                          </strong>
                        </span>
                        <span className="max-w-full truncate font-mono text-[10px] text-text-muted tabular-nums">
                          {event.correlationId}
                        </span>
                      </div>
                    </div>
                  )}
                />
              </div>

              {events.length > 0 || pagination.canPrevious ? (
                <PaginationBar
                  page={pagination.page}
                  itemCount={events.length}
                  pageSize={pagination.limit}
                  onPageSizeChange={pagination.setLimit}
                  canPrevious={pagination.canPrevious}
                  canNext={Boolean(nextCursor)}
                  onFirst={pagination.goFirst}
                  onPrevious={pagination.goPrevious}
                  onNext={() => pagination.goNext(nextCursor)}
                  loading={auditQuery.isPlaceholderData || auditQuery.isFetching}
                  testId="audit-pagination-bar"
                />
              ) : null}
            </>
          )}

          {/* Event Diff Overlay Drawer */}
          <DetailDrawer
            open={Boolean(drawer.id && selectedEvent)}
            onOpenChange={(open) => {
              if (!open) {
                drawer.close();
              }
            }}
            title={selectedEvent?.action ?? "Audit event"}
            description={
              selectedEvent ? formatTimestamp(selectedEvent.createdAt) : undefined
            }
            headerBadge={
              selectedEvent ? (
                <Badge variant={actionBadgeVariant(selectedEvent.action)}>
                  {selectedEvent.entityType}
                </Badge>
              ) : null
            }
            testId="audit-detail-drawer"
          >
            {selectedEvent ? (
              <div className="space-y-5">
                <dl className="grid gap-3 rounded-lg border border-border-subtle bg-muted p-3.5 text-xs">
                  <div>
                    <dt className="text-[11px] font-medium text-text-muted">
                      Event ID
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-text-primary tabular-nums">
                      {selectedEvent.id}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium text-text-muted">
                      Entity
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-text-primary tabular-nums">
                      {selectedEvent.entityType} · {selectedEvent.entityId}
                    </dd>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <dt className="text-[11px] font-medium text-text-muted">
                        Actor role
                      </dt>
                      <dd className="mt-0.5 text-text-primary">
                        {selectedEvent.actorRole ?? "System"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-text-muted">
                        Actor user ID
                      </dt>
                      <dd className="mt-0.5 truncate font-mono text-[11px] text-text-secondary tabular-nums">
                        {selectedEvent.actorUserId ?? "—"}
                      </dd>
                    </div>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium text-text-muted">
                      Correlation ID
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-text-primary tabular-nums">
                      {selectedEvent.correlationId}
                    </dd>
                  </div>
                </dl>

                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-text-primary">
                    Diff summary (redacted)
                  </h3>
                  <pre className="overflow-x-auto rounded-lg border border-border-subtle bg-muted p-3.5 font-mono text-[11px] leading-relaxed text-text-primary">
                    {JSON.stringify(selectedEvent.diffSummary ?? {}, null, 2)}
                  </pre>
                </div>
              </div>
            ) : null}
          </DetailDrawer>
        </>
      )}
    </div>
  );
}

export default function AuditSettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1600px] space-y-6">
          <div className="h-8 w-40 animate-pulse rounded bg-muted" />
          <div className="h-24 animate-pulse rounded-xl border border-border-subtle bg-surface" />
        </div>
      }
    >
      <AuditLogContent />
    </Suspense>
  );
}
