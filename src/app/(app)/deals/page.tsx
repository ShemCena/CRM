"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  Columns3,
  GripVertical,
  Plus,
  RotateCcw,
  Search,
  Table2,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { parseAsBoolean, parseAsString, useQueryState } from "nuqs";
import {
  Suspense,
  useMemo,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
} from "react";
import { ActivityTimeline } from "@/components/crm/activity-timeline";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import type {
  DealStatus,
  ThemePreference,
  WorkspaceRole,
} from "@/db/schema/enums";
import { formatMoneyCents, parseMoneyInputToCents } from "@/lib/money";
import { cn } from "@/lib/utils";
import type {
  DealDto,
  DealPageDto,
  DealsSummaryDto,
} from "@/modules/deals/dto";
import type { PipelineDto, PipelineStageDto } from "@/modules/pipelines/dto";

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

interface CompanyOption {
  id: string;
  name: string;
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

const STAGE_DOT_CLASSES: Record<string, string> = {
  slate: "bg-slate-400",
  gray: "bg-zinc-400",
  blue: "bg-blue-500",
  indigo: "bg-indigo-500",
  violet: "bg-violet-500",
  purple: "bg-purple-500",
  cyan: "bg-cyan-500",
  teal: "bg-teal-500",
  emerald: "bg-emerald-500",
  green: "bg-green-500",
  amber: "bg-amber-500",
  yellow: "bg-yellow-500",
  orange: "bg-orange-500",
  red: "bg-red-500",
  rose: "bg-rose-500",
};

function getStageDotClass(color: string | undefined): string {
  if (!color) return "bg-text-muted";
  return STAGE_DOT_CLASSES[color.toLowerCase()] ?? "bg-accent-primary";
}

function daysInStage(stageEnteredAt: string): number {
  const ts = new Date(stageEnteredAt).getTime();
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24)));
}

function formatLastActivityAge(lastActivityAt: string | null): string {
  if (!lastActivityAt) return "No activity";
  const ts = new Date(lastActivityAt).getTime();
  if (Number.isNaN(ts)) return "No activity";
  const days = Math.max(0, Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24)));
  if (days === 0) return "Activity today";
  return `Activity ${days}d ago`;
}

function computeWeightedCents(
  valueCents: number,
  probability: number | null,
): number {
  const pct = Math.max(0, Math.min(100, probability ?? 0));
  return Math.round(valueCents * (pct / 100));
}

function renderDealHealthBadge(deal: DealDto) {
  if (deal.status !== "open") return null;
  if (deal.health === "at_risk") {
    return <Badge variant="danger">At Risk</Badge>;
  }
  return <Badge variant="success">Healthy</Badge>;
}

function formatCloseDate(dateStr: string | null): string {
  if (!dateStr) return "No close date";
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(parsed);
}

function getInitials(name: string | null): string {
  if (!name?.trim()) return "—";
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? "";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + second).toUpperCase() || "?";
}

function dealStatusVariant(status: DealStatus): BadgeVariant {
  if (status === "won") return "success";
  if (status === "lost") return "danger";
  return "accent";
}

function centsToInputString(cents: number): string {
  if (!Number.isFinite(cents) || cents === 0) return "0";
  const major = cents / 100;
  return Number.isInteger(major) ? String(major) : major.toFixed(2);
}

function groupTotalsByCurrency(deals: readonly DealDto[]): Array<{
  currency: string;
  totalCents: number;
}> {
  const totals = new Map<string, number>();
  for (const deal of deals) {
    const code = deal.currency.trim().toUpperCase();
    totals.set(code, (totals.get(code) ?? 0) + deal.valueCents);
  }
  return Array.from(totals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, totalCents]) => ({ currency, totalCents }));
}

function formatCurrencySafe(cents: number, currency: string): string {
  try {
    return formatMoneyCents(cents, currency);
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
}

const COMMON_CURRENCIES = ["USD", "EUR", "GBP"] as const;

function buildCurrencyOptions(
  ...codes: Array<string | null | undefined>
): string[] {
  const set = new Set<string>(COMMON_CURRENCIES);
  for (const raw of codes) {
    const code = raw?.trim().toUpperCase();
    if (code && /^[A-Z]{3}$/.test(code)) {
      set.add(code);
    }
  }
  return Array.from(set);
}

interface DealDrawerEditorProps {
  tenantId: string;
  deal: DealDto;
  defaultCurrency?: string;
  stages: PipelineStageDto[];
  companies: CompanyOption[];
  canWrite: boolean;
  canDelete: boolean;
  onMoveStage: (stageId: string, lostReason?: string | null) => void;
  isMoving: boolean;
  onMutated: () => void;
  onDeleted: () => void;
}

interface LinkedContactItem {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
}

function DealLinkedContacts({
  tenantId,
  companyId,
}: {
  tenantId: string;
  companyId: string | null;
}) {
  const contactsQuery = useQuery({
    queryKey: ["deal-linked-contacts", tenantId, companyId ?? "none"],
    enabled: Boolean(tenantId && companyId),
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const res = await fetch(
        `/api/workspaces/${tenantId}/contacts?companyId=${encodeURIComponent(companyId ?? "")}&limit=10`,
        { signal },
      );
      if (!res.ok) return [] as LinkedContactItem[];
      const json = (await res.json()) as {
        data?: { items?: LinkedContactItem[] };
      };
      return json.data?.items ?? [];
    },
  });

  if (!companyId) return null;

  const contacts = contactsQuery.data ?? [];

  return (
    <section
      aria-label="Linked contacts"
      className="space-y-2.5 border-t border-border-subtle pt-4"
    >
      <h3 className="text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
        Linked Contacts
      </h3>
      {contactsQuery.isLoading ? (
        <div className="h-10 animate-pulse rounded-lg bg-muted" />
      ) : contacts.length === 0 ? (
        <p className="text-xs text-text-muted">
          No contacts linked to this company yet.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {contacts.map((contact) => {
            const name =
              `${contact.firstName} ${contact.lastName}`.trim() || "Unnamed";
            return (
              <li
                key={contact.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <Link
                    href={`/contacts?id=${encodeURIComponent(contact.id)}`}
                    className="block truncate font-medium text-accent-text hover:underline"
                  >
                    {name}
                  </Link>
                  {contact.jobTitle ? (
                    <span className="block truncate text-[11px] text-text-muted">
                      {contact.jobTitle}
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[11px]">
                  {contact.email ? (
                    <a
                      href={`mailto:${contact.email}`}
                      className="text-text-secondary hover:text-accent-text hover:underline"
                    >
                      Email
                    </a>
                  ) : null}
                  {contact.phone ? (
                    <a
                      href={`tel:${contact.phone}`}
                      className="text-text-secondary hover:text-accent-text hover:underline"
                    >
                      Call
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function DealDrawerEditor({
  tenantId,
  deal,
  defaultCurrency,
  stages,
  companies,
  canWrite,
  canDelete,
  onMoveStage,
  isMoving,
  onMutated,
  onDeleted,
}: DealDrawerEditorProps) {
  const { toast } = useToast();
  const [title, setTitle] = useState(deal.title);
  const [valueInput, setValueInput] = useState(
    centsToInputString(deal.valueCents),
  );
  const [currency, setCurrency] = useState(deal.currency.trim().toUpperCase());
  const currencyOptions = useMemo(
    () => buildCurrencyOptions(defaultCurrency, deal.currency, currency),
    [defaultCurrency, deal.currency, currency],
  );
  const [companyId, setCompanyId] = useState(deal.companyId ?? "");
  const [expectedCloseDate, setExpectedCloseDate] = useState(
    deal.expectedCloseDate ?? "",
  );
  const [lostReason, setLostReason] = useState(deal.lostReason ?? "");
  const [targetStageId, setTargetStageId] = useState(deal.stageId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<ClientApiError | null>(null);

  const stageDays = daysInStage(deal.stageEnteredAt);
  const selectedTargetStage = stages.find((s) => s.id === targetStageId);

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      fetchJson<ApiSuccess<DealDto>>(
        `/api/workspaces/${tenantId}/deals/${deal.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => {
      setFormError(null);
      setNotice("Deal updated.");
      toast({
        title: `Updated "${title.trim() || deal.title}"`,
        variant: "success",
      });
      onMutated();
    },
    onError: (err) => {
      setNotice(null);
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to update deal.");
      setFormError(clientErr);
      toast({
        title: "Failed to update deal",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<{ deleted: boolean }>>(
        `/api/workspaces/${tenantId}/deals/${deal.id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setFormError(null);
      toast({
        title: `Archived "${deal.title}"`,
        variant: "success",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              await fetchJson(
                `/api/workspaces/${tenantId}/deals/${deal.id}/restore`,
                { method: "POST" },
              );
              onMutated();
              toast({
                title: `Restored "${deal.title}"`,
                variant: "success",
              });
            } catch (err) {
              toast({
                title: "Could not restore deal",
                description:
                  err instanceof ClientApiError
                    ? err.message
                    : "Restore failed.",
                variant: "error",
              });
            }
          },
        },
      });
      onDeleted();
    },
    onError: (err) => {
      setNotice(null);
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to delete deal.");
      setFormError(clientErr);
      toast({
        title: "Failed to archive deal",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWrite || updateMutation.isPending) return;
    setFormError(null);
    setNotice(null);

    const normalizedCurrency = currency.trim().toUpperCase();
    let parsedCents: number;
    try {
      parsedCents = parseMoneyInputToCents(valueInput || "0", normalizedCurrency);
    } catch (err) {
      setFormError(
        new ClientApiError(
          400,
          err instanceof Error ? err.message : "Invalid monetary value.",
        ),
      );
      return;
    }

    const patch: Record<string, unknown> = {};
    if (title.trim() !== deal.title) patch.title = title.trim();
    if (parsedCents !== deal.valueCents) patch.valueCents = parsedCents;
    if (normalizedCurrency !== deal.currency.trim().toUpperCase()) {
      patch.currency = normalizedCurrency;
    }
    const nextCompanyId = companyId || null;
    if (nextCompanyId !== deal.companyId) patch.companyId = nextCompanyId;
    const nextCloseDate = expectedCloseDate || null;
    if (nextCloseDate !== deal.expectedCloseDate) {
      patch.expectedCloseDate = nextCloseDate;
    }
    const nextLostReason = lostReason.trim() || null;
    if (nextLostReason !== deal.lostReason) patch.lostReason = nextLostReason;

    if (Object.keys(patch).length === 0) return;
    updateMutation.mutate(patch);
  };

  const handleMoveClick = () => {
    if (!canWrite || targetStageId === deal.stageId || isMoving) return;
    onMoveStage(
      targetStageId,
      selectedTargetStage?.isLost ? lostReason.trim() || null : undefined,
    );
  };

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-muted p-3.5 text-xs">
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Value</dt>
          <dd className="mt-0.5 font-semibold text-text-primary tabular-nums">
            {formatCurrencySafe(deal.valueCents, deal.currency)}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">
            Weighted value
          </dt>
          <dd className="mt-0.5 font-semibold text-text-primary tabular-nums">
            {formatCurrencySafe(
              computeWeightedCents(deal.valueCents, deal.stageProbability),
              deal.currency,
            )}
            {deal.stageProbability !== null ? (
              <span className="ml-1 text-[11px] font-normal text-text-muted">
                ({deal.stageProbability}%)
              </span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Health</dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium text-text-primary">
            {deal.status === "open" ? (
              renderDealHealthBadge(deal)
            ) : (
              <Badge variant={dealStatusVariant(deal.status)}>
                {deal.status}
              </Badge>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">
            Time in stage
          </dt>
          <dd className="mt-0.5 flex items-center gap-1.5 font-medium text-text-primary tabular-nums">
            <span>{stageDays}d</span>
            {deal.isStale && deal.status === "open" ? (
              <Badge variant="warning">Stale</Badge>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">
            Last activity
          </dt>
          <dd className="mt-0.5 text-text-primary tabular-nums">
            {formatLastActivityAge(deal.lastActivityAt)}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">
            Expected close
          </dt>
          <dd className="mt-0.5 text-text-primary tabular-nums">
            {formatCloseDate(deal.expectedCloseDate)}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Company</dt>
          <dd className="mt-0.5 truncate text-text-primary">
            {deal.companyId && deal.companyName ? (
              <Link
                href={`/companies?id=${encodeURIComponent(deal.companyId)}`}
                className="font-medium text-accent-text hover:underline"
              >
                {deal.companyName}
              </Link>
            ) : (
              (deal.companyName ?? "Unlinked")
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Owner</dt>
          <dd className="mt-0.5 truncate text-text-primary">
            {deal.ownerName ?? "Unassigned"}
          </dd>
        </div>
      </dl>

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-border-subtle bg-success-bg px-3 py-2 text-xs font-medium text-success-text"
        >
          {notice}
        </div>
      ) : null}

      {formError ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
        >
          <p className="font-medium">{formError.message}</p>
          {formError.correlationId ? (
            <p className="mt-1 font-mono text-[10px] opacity-80 tabular-nums">
              Ref: {formError.correlationId}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Stage move panel */}
      {canWrite && stages.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-border-subtle bg-surface p-3">
          <label
            htmlFor="drawer-deal-stage"
            className="block text-[11px] font-medium text-text-muted uppercase tracking-wide"
          >
            Pipeline Stage
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              id="drawer-deal-stage"
              value={targetStageId}
              disabled={isMoving}
              onChange={(event) => setTargetStageId(event.target.value)}
              className="block h-10 min-w-0 flex-1 rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-9 sm:text-xs"
            >
              {stages.map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.name} ({stage.probability}%)
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={targetStageId === deal.stageId || isMoving}
              onClick={handleMoveClick}
            >
              <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {isMoving ? "Moving..." : "Move"}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Edit form */}
      <form onSubmit={handleSave} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="drawer-deal-title"
            className="block text-xs font-medium text-text-primary"
          >
            Title
          </label>
          <input
            id="drawer-deal-title"
            type="text"
            required
            maxLength={160}
            disabled={!canWrite || updateMutation.isPending}
            value={title}
            onChange={(event) => {
              setNotice(null);
              setTitle(event.target.value);
            }}
            className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5 sm:col-span-2">
            <label
              htmlFor="drawer-deal-value"
              className="block text-xs font-medium text-text-primary"
            >
              Value
            </label>
            <input
              id="drawer-deal-value"
              type="text"
              inputMode="decimal"
              required
              disabled={!canWrite || updateMutation.isPending}
              value={valueInput}
              onChange={(event) => {
                setNotice(null);
                setValueInput(event.target.value);
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="drawer-deal-currency"
              className="block text-xs font-medium text-text-primary"
            >
              Currency
            </label>
            <select
              id="drawer-deal-currency"
              disabled={!canWrite || updateMutation.isPending}
              value={currency}
              onChange={(event) => {
                setNotice(null);
                setCurrency(event.target.value.toUpperCase());
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-sm text-text-primary uppercase focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            >
              {currencyOptions.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="drawer-deal-company"
              className="block text-xs font-medium text-text-primary"
            >
              Company
            </label>
            <select
              id="drawer-deal-company"
              disabled={!canWrite || updateMutation.isPending}
              value={companyId}
              onChange={(event) => {
                setNotice(null);
                setCompanyId(event.target.value);
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            >
              <option value="">No company</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="drawer-deal-close-date"
              className="block text-xs font-medium text-text-primary"
            >
              Expected close date
            </label>
            <input
              id="drawer-deal-close-date"
              type="date"
              disabled={!canWrite || updateMutation.isPending}
              value={expectedCloseDate}
              onChange={(event) => {
                setNotice(null);
                setExpectedCloseDate(event.target.value);
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            />
          </div>
        </div>

        {(deal.status === "lost" || selectedTargetStage?.isLost || deal.lostReason) ? (
          <div className="space-y-1.5">
            <label
              htmlFor="drawer-deal-lost-reason"
              className="block text-xs font-medium text-text-primary"
            >
              Lost reason
            </label>
            <textarea
              id="drawer-deal-lost-reason"
              rows={3}
              maxLength={500}
              disabled={!canWrite || updateMutation.isPending}
              value={lostReason}
              onChange={(event) => {
                setNotice(null);
                setLostReason(event.target.value);
              }}
              placeholder="Capture why this deal was lost..."
              className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary sm:text-xs"
            />
          </div>
        ) : null}

        {canWrite ? (
          <div className="flex justify-end pt-1">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={updateMutation.isPending || !title.trim()}
            >
              {updateMutation.isPending ? "Saving..." : "Save changes"}
            </Button>
          </div>
        ) : null}
      </form>

      {canDelete ? (
        <div className="border-t border-border-subtle pt-4">
          {confirmDelete ? (
            <div className="space-y-2.5 rounded-lg border border-border-subtle bg-danger-bg p-3">
              <p className="text-xs font-medium text-danger-text">
                Delete &ldquo;{deal.title}&rdquo;? It will be removed from the
                active pipeline.
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate()}
                >
                  {deleteMutation.isPending ? "Deleting..." : "Confirm delete"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={deleteMutation.isPending}
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConfirmDelete(true)}
              className="text-danger-text hover:bg-danger-bg hover:text-danger-text"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete deal
            </Button>
          )}
        </div>
      ) : null}

      <DealLinkedContacts tenantId={tenantId} companyId={deal.companyId} />

      <ActivityTimeline
        tenantId={tenantId}
        parentType="dealId"
        parentId={deal.id}
        canWrite={canWrite}
      />
    </div>
  );
}

function DealsPageContent() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const drawer = useDrawerParam("id");

  const [viewParam, setViewParam] = useQueryState(
    "view",
    parseAsString
      .withDefault("board")
      .withOptions({ history: "replace", shallow: true }),
  );
  const [searchQuery, setSearchQuery] = useQueryState(
    "q",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const [stageFilter, setStageFilter] = useQueryState(
    "stageId",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const [rawStatusFilter, setStatusFilter] = useQueryState(
    "status",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const statusFilter: DealStatus | "" =
    rawStatusFilter === "open" ||
    rawStatusFilter === "won" ||
    rawStatusFilter === "lost"
      ? rawStatusFilter
      : "";
  const [staleOnly, setStaleOnly] = useQueryState(
    "staleOnly",
    parseAsBoolean
      .withDefault(false)
      .withOptions({ history: "replace", shallow: true }),
  );
  const [pipelineParam, setPipelineParam] = useQueryState(
    "pipelineId",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const [newParam, setNewParam] = useQueryState(
    "new",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );

  const viewMode: "board" | "table" = viewParam === "table" ? "table" : "board";
  const createOpen = newParam === "1";

  const [draggedDealId, setDraggedDealId] = useState<string | null>(null);
  const [dragOverStageId, setDragOverStageId] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<ClientApiError | null>(null);
  const [pendingStageMove, setPendingStageMove] = useState<{
    deal: DealDto;
    targetStage: PipelineStageDto;
  } | null>(null);
  const [closeAmountInput, setCloseAmountInput] = useState("");
  const [closeLostReasonInput, setCloseLostReasonInput] = useState("");
  const [closeDialogError, setCloseDialogError] = useState<string | null>(null);
  const [closeSubmitting, setCloseSubmitting] = useState(false);

  const [newTitle, setNewTitle] = useState("");
  const [newValue, setNewValue] = useState("0");
  const [newCurrency, setNewCurrency] = useState("");
  const [newStageId, setNewStageId] = useState("");
  const [newCompanyId, setNewCompanyId] = useState("");
  const [newCloseDate, setNewCloseDate] = useState("");
  const [createError, setCreateError] = useState<ClientApiError | null>(null);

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
  const actorRole: WorkspaceRole = activeWorkspace?.role ?? "VIEWER";
  const canWrite =
    actorRole === "OWNER" ||
    actorRole === "ADMIN" ||
    actorRole === "MANAGER" ||
    actorRole === "REP";
  const canDelete = canWrite;

  const pipelinesQuery = useQuery({
    queryKey: ["pipelines", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () =>
      fetchJson<ApiSuccess<PipelineDto[]>>(
        `/api/workspaces/${tenantId}/pipelines`,
      ),
  });

  const pipelines = useMemo(
    () => pipelinesQuery.data?.data ?? [],
    [pipelinesQuery.data],
  );

  const activePipeline = useMemo(() => {
    if (pipelineParam) {
      const matched = pipelines.find((p) => p.id === pipelineParam);
      if (matched) return matched;
    }
    return pipelines.find((p) => p.isDefault) ?? pipelines[0] ?? null;
  }, [pipelines, pipelineParam]);

  const sortedStages = useMemo(
    () =>
      [...(activePipeline?.stages ?? [])].sort(
        (a, b) => a.sortOrder - b.sortOrder,
      ),
    [activePipeline],
  );

  const companiesQuery = useQuery({
    queryKey: ["companies-picker", tenantId],
    enabled: Boolean(tenantId) && (createOpen || Boolean(drawer.id)),
    queryFn: () =>
      fetchJson<ApiSuccess<{ items: CompanyOption[] }>>(
        `/api/workspaces/${tenantId}/companies?limit=100`,
      ),
  });
  const companies = companiesQuery.data?.data.items ?? [];

  const dealsPaginationResetKey = `${tenantId}:${activePipeline?.id ?? ""}:${stageFilter ?? ""}:${statusFilter}:${staleOnly ? "stale" : "all"}:${searchQuery?.trim() ?? ""}`;
  const tablePagination = useCursorPagination({
    defaultLimit: 25,
    resetKey: dealsPaginationResetKey,
  });

  const isTableView = viewMode === "table";
  const effectiveDealsLimit = isTableView ? tablePagination.limit : 100;
  const effectiveDealsCursor = isTableView ? tablePagination.cursor : null;

  const dealsQueryKey = useMemo(
    () => [
      "deals",
      tenantId,
      activePipeline?.id ?? "",
      stageFilter ?? "",
      statusFilter,
      staleOnly ? "stale" : "all",
      searchQuery?.trim() ?? "",
      viewMode,
      effectiveDealsLimit,
      effectiveDealsCursor ?? "",
    ],
    [
      tenantId,
      activePipeline?.id,
      stageFilter,
      statusFilter,
      staleOnly,
      searchQuery,
      viewMode,
      effectiveDealsLimit,
      effectiveDealsCursor,
    ],
  );

  const dealsQuery = useQuery({
    queryKey: dealsQueryKey,
    enabled: Boolean(tenantId) && Boolean(activePipeline?.id),
    placeholderData: isTableView ? keepPreviousData : undefined,
    queryFn: () => {
      const params = new URLSearchParams();
      params.set("limit", String(effectiveDealsLimit));
      if (effectiveDealsCursor) params.set("cursor", effectiveDealsCursor);
      if (activePipeline?.id) params.set("pipelineId", activePipeline.id);
      if (stageFilter) params.set("stageId", stageFilter);
      if (statusFilter) params.set("status", statusFilter);
      if (staleOnly) params.set("staleOnly", "true");
      if (searchQuery?.trim()) params.set("q", searchQuery.trim());
      return fetchJson<ApiSuccess<DealPageDto>>(
        `/api/workspaces/${tenantId}/deals?${params.toString()}`,
      );
    },
  });

  const defaultDealCurrency = (
    activePipeline?.currency ??
    activeWorkspace?.defaultCurrency ??
    "USD"
  )
    .trim()
    .toUpperCase();

  const createCurrencyOptions = useMemo(
    () =>
      buildCurrencyOptions(
        activeWorkspace?.defaultCurrency,
        activePipeline?.currency,
        newCurrency,
      ),
    [activeWorkspace?.defaultCurrency, activePipeline?.currency, newCurrency],
  );

  const summaryQuery = useQuery({
    queryKey: [
      "deals-summary",
      tenantId,
      activePipeline?.id ?? "",
      stageFilter ?? "",
      staleOnly ? "stale" : "all",
    ],
    enabled: Boolean(tenantId) && Boolean(activePipeline?.id),
    queryFn: () => {
      const params = new URLSearchParams();
      if (activePipeline?.id) params.set("pipelineId", activePipeline.id);
      if (stageFilter) params.set("stageId", stageFilter);
      if (staleOnly) params.set("staleOnly", "true");
      return fetchJson<ApiSuccess<DealsSummaryDto>>(
        `/api/workspaces/${tenantId}/deals/summary?${params.toString()}`,
      );
    },
  });

  const deals = useMemo(
    () => dealsQuery.data?.data.items ?? [],
    [dealsQuery.data],
  );
  const summary = summaryQuery.data?.data ?? null;

  const selectedDealFromList = useMemo(
    () => deals.find((d) => d.id === drawer.id) ?? null,
    [deals, drawer.id],
  );

  const selectedDealDetailQuery = useQuery({
    queryKey: ["deal-detail", tenantId, drawer.id],
    enabled: Boolean(tenantId && drawer.id && !selectedDealFromList),
    queryFn: () =>
      fetchJson<ApiSuccess<DealDto>>(
        `/api/workspaces/${tenantId}/deals/${drawer.id}`,
      ),
  });

  const selectedDeal =
    selectedDealFromList ?? selectedDealDetailQuery.data?.data ?? null;

  const dealsByStage = useMemo(() => {
    const map = new Map<string, DealDto[]>();
    for (const stage of sortedStages) {
      map.set(stage.id, []);
    }
    for (const deal of deals) {
      const bucket = map.get(deal.stageId);
      if (bucket) {
        bucket.push(deal);
      } else {
        map.set(deal.stageId, [deal]);
      }
    }
    for (const bucket of map.values()) {
      bucket.sort((a, b) => a.position - b.position);
    }
    return map;
  }, [deals, sortedStages]);

  const moveDealMutation = useMutation({
    mutationFn: ({
      dealId,
      stageId,
      lostReason,
    }: {
      dealId: string;
      stageId: string;
      lostReason?: string | null;
      previousStageId: string;
      previousStageName: string;
      previousLostReason: string | null;
      targetStageName: string;
      dealTitle: string;
    }) =>
      fetchJson<ApiSuccess<DealDto>>(
        `/api/workspaces/${tenantId}/deals/${dealId}/move`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stageId,
            ...(lostReason !== undefined ? { lostReason } : {}),
          }),
        },
      ),
    onMutate: async ({ dealId, stageId }) => {
      setMoveError(null);
      await queryClient.cancelQueries({ queryKey: dealsQueryKey });
      const previous = queryClient.getQueryData<ApiSuccess<DealPageDto>>(
        dealsQueryKey,
      );
      const targetStage = sortedStages.find((s) => s.id === stageId);
      if (previous && targetStage) {
        const nextStatus: DealStatus = targetStage.isWon
          ? "won"
          : targetStage.isLost
            ? "lost"
            : "open";
        const nowIso = new Date().toISOString();
        queryClient.setQueryData<ApiSuccess<DealPageDto>>(dealsQueryKey, {
          ...previous,
          data: {
            ...previous.data,
            items: previous.data.items.map((item) =>
              item.id === dealId
                ? {
                    ...item,
                    stageId: targetStage.id,
                    stageName: targetStage.name,
                    stageProbability: targetStage.probability,
                    status: nextStatus,
                    stageEnteredAt: nowIso,
                    isStale: false,
                    closedAt: nextStatus === "open" ? null : nowIso,
                  }
                : item,
            ),
          },
        });
      }
      return { previous };
    },
    onSuccess: (_data, vars) => {
      toast({
        title: `Moved "${vars.dealTitle}" to ${vars.targetStageName}`,
        variant: "success",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              const prevStage = sortedStages.find(
                (s) => s.id === vars.previousStageId,
              );
              await fetchJson(
                `/api/workspaces/${tenantId}/deals/${vars.dealId}/move`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    stageId: vars.previousStageId,
                    ...(prevStage?.isLost
                      ? { lostReason: vars.previousLostReason }
                      : {}),
                  }),
                },
              );
              void queryClient.invalidateQueries({
                queryKey: ["deals", tenantId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["deals-summary", tenantId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["deal-detail", tenantId],
              });
              toast({
                title: `Restored "${vars.dealTitle}" to ${vars.previousStageName}`,
                variant: "success",
              });
            } catch (err) {
              toast({
                title: "Could not undo stage move",
                description:
                  err instanceof ClientApiError
                    ? err.message
                    : "Please move the deal manually.",
                variant: "error",
              });
            }
          },
        },
      });
    },
    onError: (err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(dealsQueryKey, context.previous);
      }
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to move deal stage.");
      setMoveError(clientErr);
      toast({
        title: "Stage move reverted",
        description: clientErr.message,
        variant: "error",
      });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["deals", tenantId] });
      void queryClient.invalidateQueries({
        queryKey: ["deals-summary", tenantId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["deal-detail", tenantId],
      });
    },
  });

  const requestStageMove = (
    deal: DealDto,
    targetStageId: string,
    lostReason?: string | null,
  ) => {
    const targetStage = sortedStages.find((s) => s.id === targetStageId);
    if (!targetStage || targetStage.id === deal.stageId) return;

    const needsWonAmount = targetStage.isWon && deal.valueCents <= 0;
    const needsLostReason = targetStage.isLost && !lostReason?.trim();

    if (needsWonAmount || needsLostReason) {
      setCloseDialogError(null);
      setCloseAmountInput(
        deal.valueCents > 0 ? centsToInputString(deal.valueCents) : "",
      );
      setCloseLostReasonInput(lostReason?.trim() || deal.lostReason || "");
      setPendingStageMove({ deal, targetStage });
      return;
    }

    const previousStage = sortedStages.find((s) => s.id === deal.stageId);
    moveDealMutation.mutate({
      dealId: deal.id,
      stageId: targetStage.id,
      lostReason,
      previousStageId: deal.stageId,
      previousStageName: deal.stageName ?? previousStage?.name ?? "previous stage",
      previousLostReason: deal.lostReason,
      targetStageName: targetStage.name,
      dealTitle: deal.title,
    });
  };

  const handleCloseValidationSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    if (!pendingStageMove || closeSubmitting) return;
    const { deal, targetStage } = pendingStageMove;
    setCloseDialogError(null);

    let nextValueCents: number | null = null;
    if (targetStage.isWon) {
      let parsed: number;
      try {
        parsed = parseMoneyInputToCents(
          closeAmountInput.trim(),
          deal.currency,
        );
      } catch (err) {
        setCloseDialogError(
          err instanceof Error ? err.message : "Enter a valid deal amount.",
        );
        return;
      }
      if (parsed <= 0) {
        setCloseDialogError(
          "Closed Won deals require a value greater than 0.",
        );
        return;
      }
      nextValueCents = parsed;
    }

    const trimmedReason = closeLostReasonInput.trim();
    if (targetStage.isLost && !trimmedReason) {
      setCloseDialogError(
        "Please provide a lost reason before closing as Lost.",
      );
      return;
    }

    setCloseSubmitting(true);
    try {
      if (targetStage.isWon && nextValueCents !== null) {
        await fetchJson<ApiSuccess<DealDto>>(
          `/api/workspaces/${tenantId}/deals/${deal.id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ valueCents: nextValueCents }),
          },
        );
      }

      const previousStage = sortedStages.find((s) => s.id === deal.stageId);
      await moveDealMutation.mutateAsync({
        dealId: deal.id,
        stageId: targetStage.id,
        ...(targetStage.isLost ? { lostReason: trimmedReason } : {}),
        previousStageId: deal.stageId,
        previousStageName:
          deal.stageName ?? previousStage?.name ?? "previous stage",
        previousLostReason: deal.lostReason,
        targetStageName: targetStage.name,
        dealTitle: deal.title,
      });

      setPendingStageMove(null);
      setCloseAmountInput("");
      setCloseLostReasonInput("");
      setCloseDialogError(null);
    } catch (err) {
      setCloseDialogError(
        err instanceof ClientApiError
          ? err.message
          : "Unable to complete stage move. Your input has been preserved.",
      );
    } finally {
      setCloseSubmitting(false);
    }
  };

  const createDealMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      fetchJson<ApiSuccess<DealDto>>(`/api/workspaces/${tenantId}/deals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setCreateError(null);
      setNewTitle("");
      setNewValue("0");
      setNewCurrency("");
      setNewStageId("");
      setNewCompanyId("");
      setNewCloseDate("");
      void setNewParam(null);
      void queryClient.invalidateQueries({ queryKey: ["deals", tenantId] });
      void queryClient.invalidateQueries({
        queryKey: ["deals-summary", tenantId],
      });
      toast({
        title: `Created deal "${res.data.title}"`,
        variant: "success",
      });
      drawer.openItem(res.data.id);
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to create deal.");
      setCreateError(clientErr);
      toast({
        title: "Failed to create deal",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleOpenCreate = () => {
    setCreateError(null);
    setNewCurrency(
      (activePipeline?.currency ?? activeWorkspace?.defaultCurrency ?? "USD")
        .trim()
        .toUpperCase(),
    );
    setNewStageId(stageFilter ?? sortedStages[0]?.id ?? "");
    void setNewParam("1");
  };

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activePipeline || createDealMutation.isPending) return;
    setCreateError(null);

    const effectiveCurrency = (
      newCurrency ||
      activePipeline.currency ||
      activeWorkspace?.defaultCurrency ||
      "USD"
    )
      .trim()
      .toUpperCase();

    let valueCents: number;
    try {
      valueCents = parseMoneyInputToCents(newValue || "0", effectiveCurrency);
    } catch (err) {
      setCreateError(
        new ClientApiError(
          400,
          err instanceof Error ? err.message : "Invalid deal value.",
        ),
      );
      return;
    }

    const chosenStageId = newStageId || sortedStages[0]?.id;
    if (!chosenStageId) {
      setCreateError(new ClientApiError(400, "Select a pipeline stage."));
      return;
    }

    createDealMutation.mutate({
      pipelineId: activePipeline.id,
      stageId: chosenStageId,
      title: newTitle.trim(),
      valueCents,
      currency: effectiveCurrency,
      companyId: newCompanyId || null,
      expectedCloseDate: newCloseDate || null,
    });
  };

  const handleDragStart = (event: DragEvent<HTMLElement>, dealId: string) => {
    if (!canWrite) return;
    setDraggedDealId(dealId);
    event.dataTransfer.setData("text/plain", dealId);
    event.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (event: DragEvent<HTMLElement>, stageId: string) => {
    if (!canWrite) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverStageId !== stageId) {
      setDragOverStageId(stageId);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>, targetStageId: string) => {
    event.preventDefault();
    const droppedId = event.dataTransfer.getData("text/plain") || draggedDealId;
    setDraggedDealId(null);
    setDragOverStageId(null);
    if (!canWrite || !droppedId) return;
    const deal = deals.find((d) => d.id === droppedId);
    if (!deal || deal.stageId === targetStageId) return;
    requestStageMove(deal, targetStageId);
  };

  const columns = useMemo<ColumnDef<DealDto, unknown>[]>(
    () => [
      {
        id: "title",
        header: "Deal",
        cell: ({ row }) => (
          <div className="min-w-0 max-w-64">
            <div className="truncate font-medium text-text-primary">
              {row.original.title}
            </div>
            <div className="truncate text-[11px] text-text-secondary">
              {row.original.companyName ?? "No company"}
            </div>
          </div>
        ),
      },
      {
        id: "stage",
        header: "Stage",
        cell: ({ row }) => {
          const st = sortedStages.find((s) => s.id === row.original.stageId);
          return (
            <div className="flex items-center gap-2 whitespace-nowrap">
              <span
                className={cn(
                  "h-2 w-2 shrink-0 rounded-full",
                  getStageDotClass(st?.color),
                )}
                aria-hidden="true"
              />
              <span className="text-text-primary">
                {row.original.stageName ?? st?.name ?? "—"}
              </span>
              {row.original.stageProbability !== null ? (
                <span className="text-[11px] text-text-muted tabular-nums">
                  {row.original.stageProbability}%
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "value",
        header: "Value",
        cell: ({ row }) => {
          const prob =
            row.original.stageProbability ??
            sortedStages.find((s) => s.id === row.original.stageId)
              ?.probability ??
            0;
          const weighted = computeWeightedCents(row.original.valueCents, prob);
          return (
            <div className="whitespace-nowrap tabular-nums">
              <div className="font-medium text-text-primary">
                {formatCurrencySafe(
                  row.original.valueCents,
                  row.original.currency,
                )}
              </div>
              <div className="text-[11px] text-text-muted">
                {formatCurrencySafe(weighted, row.original.currency)} weighted
              </div>
            </div>
          );
        },
      },
      {
        id: "health",
        header: "Health",
        cell: ({ row }) =>
          row.original.status === "open" ? (
            renderDealHealthBadge(row.original)
          ) : (
            <Badge variant={dealStatusVariant(row.original.status)}>
              {row.original.status}
            </Badge>
          ),
      },
      {
        id: "lastActivity",
        header: "Last activity",
        cell: ({ row }) => (
          <span className="text-text-secondary tabular-nums whitespace-nowrap">
            {formatLastActivityAge(row.original.lastActivityAt)}
          </span>
        ),
      },
      {
        id: "age",
        header: "Stage age",
        cell: ({ row }) => {
          const age = daysInStage(row.original.stageEnteredAt);
          return row.original.isStale && row.original.status === "open" ? (
            <Badge variant="warning">{age}d in stage</Badge>
          ) : (
            <span className="text-text-secondary tabular-nums whitespace-nowrap">
              {age}d
            </span>
          );
        },
      },
      {
        id: "closeDate",
        header: "Close date",
        cell: ({ row }) => (
          <span className="text-text-secondary tabular-nums whitespace-nowrap">
            {formatCloseDate(row.original.expectedCloseDate)}
          </span>
        ),
      },
      {
        id: "owner",
        header: "Owner",
        cell: ({ row }) => (
          <span className="text-text-secondary whitespace-nowrap">
            {row.original.ownerName ?? "Unassigned"}
          </span>
        ),
      },
    ],
    [sortedStages],
  );

  const visibleStages = stageFilter
    ? sortedStages.filter((s) => s.id === stageFilter)
    : sortedStages;

  const hasFilters = Boolean(
    searchQuery?.trim() || stageFilter || statusFilter || staleOnly,
  );
  const initialLoading =
    sessionQuery.isLoading ||
    workspacesQuery.isLoading ||
    pipelinesQuery.isLoading ||
    (Boolean(activePipeline?.id) && dealsQuery.isLoading);

  const totalCount = summary?.totals.dealCount ?? deals.length;
  const staleThresholdDays = summary?.staleThresholdDays ?? 14;

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5">
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">
              Deals
            </h1>
            <Badge variant="neutral">{totalCount}</Badge>
            {pipelines.length > 1 ? (
              <select
                aria-label="Select pipeline"
                value={activePipeline?.id ?? ""}
                onChange={(event) => {
                  void setStageFilter(null);
                  void setPipelineParam(event.target.value || null);
                }}
                className="h-9 rounded-lg border border-border-subtle bg-surface px-2.5 text-sm font-medium text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-7 sm:text-xs"
              >
                {pipelines.map((pipeline) => (
                  <option key={pipeline.id} value={pipeline.id}>
                    {pipeline.name}
                  </option>
                ))}
              </select>
            ) : activePipeline ? (
              <span className="text-xs text-text-muted">
                {activePipeline.name}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-text-secondary">
            Track pipeline velocity, stale deals (&gt;{staleThresholdDays}d),
            and stage conversions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Deals view switcher"
            className="inline-flex rounded-lg border border-border-subtle bg-muted p-0.5"
          >
            <button
              type="button"
              aria-pressed={viewMode === "board"}
              onClick={() => void setViewParam("board")}
              className={cn(
                "aa-chip inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium cursor-pointer md:h-7",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                viewMode === "board"
                  ? "bg-surface text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary",
              )}
            >
              <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
              Board
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "table"}
              onClick={() => void setViewParam("table")}
              className={cn(
                "aa-chip inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-medium cursor-pointer md:h-7",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                viewMode === "table"
                  ? "bg-surface text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary",
              )}
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              Table
            </button>
          </div>

          {canWrite && activePipeline ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleOpenCreate}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Deal
            </Button>
          ) : null}
        </div>
      </header>

      {/* Currency-grouped Summary KPI strip */}
      {summary ? (
        <section
          aria-label="Pipeline summary"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div
            style={{ "--aa-stagger-idx": 0 } as CSSProperties}
            className="aa-card-interactive aa-kpi-stagger rounded-xl border border-border-subtle bg-surface p-3.5"
          >
            <div className="text-[11px] font-medium text-text-muted uppercase tracking-wide">
              Open / Won / Lost
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-2 text-sm font-semibold text-text-primary tabular-nums">
              <span>{summary.totals.openCount} open</span>
              <span className="text-xs font-medium text-success-text">
                {summary.totals.wonCount} won
              </span>
              <span className="text-xs font-medium text-danger-text">
                {summary.totals.lostCount} lost
              </span>
            </div>
            <p className="mt-1 text-[11px] text-text-muted tabular-nums">
              {summary.totals.dealCount} total pipeline{" "}
              {summary.totals.dealCount === 1 ? "deal" : "deals"}
            </p>
          </div>

          <div
            style={{ "--aa-stagger-idx": 1 } as CSSProperties}
            className="aa-card-interactive aa-kpi-stagger rounded-xl border border-border-subtle bg-surface p-3.5"
          >
            <div className="text-[11px] font-medium text-text-muted uppercase tracking-wide">
              Open Pipeline
            </div>
            <div className="mt-1.5 space-y-0.5">
              {summary.currencies.length > 0 ? (
                summary.currencies.map((c) => (
                  <div
                    key={c.currency}
                    className="text-sm font-semibold text-text-primary tabular-nums"
                  >
                    {formatCurrencySafe(c.openValueCents, c.currency)}
                  </div>
                ))
              ) : (
                <div className="text-sm font-semibold text-text-muted tabular-nums">
                  {formatCurrencySafe(
                    0,
                    activePipeline?.currency ??
                      activeWorkspace?.defaultCurrency ??
                      "USD",
                  )}
                </div>
              )}
            </div>
            <p className="mt-1 text-[11px] text-text-muted">
              Unweighted active value
            </p>
          </div>

          <div
            style={{ "--aa-stagger-idx": 2 } as CSSProperties}
            className="aa-card-interactive aa-kpi-stagger rounded-xl border border-border-subtle bg-surface p-3.5"
          >
            <div className="text-[11px] font-medium text-text-muted uppercase tracking-wide">
              Weighted Open
            </div>
            <div className="mt-1.5 space-y-0.5">
              {summary.currencies.length > 0 ? (
                summary.currencies.map((c) => (
                  <div
                    key={c.currency}
                    className="text-sm font-semibold text-text-primary tabular-nums"
                  >
                    {formatCurrencySafe(c.weightedOpenValueCents, c.currency)}
                  </div>
                ))
              ) : (
                <div className="text-sm font-semibold text-text-muted tabular-nums">
                  {formatCurrencySafe(
                    0,
                    activePipeline?.currency ??
                      activeWorkspace?.defaultCurrency ??
                      "USD",
                  )}
                </div>
              )}
            </div>
            <p className="mt-1 text-[11px] text-text-muted">
              Stage probability forecast
            </p>
          </div>

          <div
            style={{ "--aa-stagger-idx": 3 } as CSSProperties}
            className="aa-card-interactive aa-kpi-stagger rounded-xl border border-border-subtle bg-surface p-3.5"
          >
            <div className="text-[11px] font-medium text-text-muted uppercase tracking-wide">
              Stale (&gt;{staleThresholdDays}d open)
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="text-sm font-semibold text-text-primary tabular-nums">
                {summary.totals.staleOpenCount}
              </span>
              {summary.totals.staleOpenCount > 0 ? (
                <Badge variant="warning">Needs attention</Badge>
              ) : (
                <Badge variant="success">Healthy</Badge>
              )}
            </div>
            <p className="mt-1 text-[11px] text-text-muted">
              Inactive in current stage
            </p>
          </div>
        </section>
      ) : null}

      {/* Filters */}
      <section
        aria-label="Deal filters"
        className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface p-3 sm:flex-row sm:flex-wrap sm:items-center"
      >
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search deals"
            placeholder="Search deals..."
            value={searchQuery ?? ""}
            onChange={(event) =>
              void setSearchQuery(event.target.value || null)
            }
            className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas pr-3 pl-8 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8 sm:text-xs"
          />
        </div>

        <select
          aria-label="Filter by stage"
          value={stageFilter ?? ""}
          onChange={(event) => void setStageFilter(event.target.value || null)}
          className="h-10 rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8 sm:text-xs"
        >
          <option value="">All stages</option>
          {sortedStages.map((stage) => (
            <option key={stage.id} value={stage.id}>
              {stage.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(event) => void setStatusFilter(event.target.value || null)}
          className="h-10 rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-8 sm:text-xs"
        >
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="won">Won</option>
          <option value="lost">Lost</option>
        </select>

        <button
          type="button"
          aria-pressed={staleOnly}
          onClick={() => void setStaleOnly(!staleOnly)}
          className={cn(
            "aa-chip inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium cursor-pointer md:h-8",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            staleOnly
              ? "border-transparent bg-warning-bg text-warning-text"
              : "border-border-subtle bg-canvas text-text-secondary hover:bg-muted hover:text-text-primary",
          )}
        >
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          Stale &gt;14d
        </button>

        {hasFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              void setSearchQuery(null);
              void setStageFilter(null);
              void setStatusFilter(null);
              void setStaleOnly(false);
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </Button>
        ) : null}
      </section>

      {moveError ? (
        <div
          role="alert"
          className="aa-banner-enter flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-danger-bg px-3.5 py-2.5 text-xs text-danger-text"
        >
          <span>
            <strong className="font-semibold">Stage move reverted:</strong>{" "}
            {moveError.message}
            {moveError.correlationId ? (
              <span className="ml-2 font-mono text-[10px] opacity-80 tabular-nums">
                Ref: {moveError.correlationId}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            onClick={() => setMoveError(null)}
            className="cursor-pointer font-medium underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {dealsQuery.error ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-xl border border-border-subtle bg-danger-bg p-4 text-xs text-danger-text"
        >
          <p className="font-semibold">Unable to load deals</p>
          <p className="mt-1">
            {dealsQuery.error instanceof Error
              ? dealsQuery.error.message
              : "Unexpected error."}
          </p>
        </div>
      ) : initialLoading ? (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="h-72 w-72 shrink-0 animate-pulse rounded-xl border border-border-subtle bg-surface"
            />
          ))}
        </div>
      ) : !activePipeline ? (
        <div className="rounded-xl border border-border-subtle bg-surface p-8 text-center">
          <p className="text-sm font-medium text-text-primary">
            No pipeline configured
          </p>
          <p className="mt-1 text-xs text-text-secondary">
            Create a workspace pipeline first to start tracking deals.
          </p>
        </div>
      ) : viewMode === "board" ? (
        <div className="space-y-3">
          {dealsQuery.data?.data.nextCursor ? (
            <div
              role="status"
              data-testid="deals-board-cap-banner"
              className="aa-banner-enter flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-muted px-3.5 py-2 text-xs text-text-secondary"
            >
              <span className="flex items-center gap-2">
                <Badge variant="neutral">Board cap · 100</Badge>
                <span>
                  Showing first 100 deals — switch to Table to paginate all
                </span>
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void setViewParam("table")}
                className="h-7 px-2.5 text-[11px]"
              >
                <Table2 className="h-3 w-3" aria-hidden="true" />
                Switch to Table
              </Button>
            </div>
          ) : deals.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-text-muted tabular-nums">
              <span>
                Showing {deals.length}{" "}
                {deals.length === 1 ? "deal" : "deals"} across{" "}
                {visibleStages.length}{" "}
                {visibleStages.length === 1 ? "stage" : "stages"}
              </span>
              <span>Drag cards or use stage menu to update pipeline</span>
            </div>
          ) : null}
          <div
            data-testid="deals-kanban-board"
            className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4"
          >
          {visibleStages.map((stage) => {
            const stageDeals = dealsByStage.get(stage.id) ?? [];
            const totals = groupTotalsByCurrency(stageDeals);
            const isDropTarget = dragOverStageId === stage.id;

            return (
              <section
                key={stage.id}
                aria-label={`${stage.name} stage column`}
                data-stage-id={stage.id}
                onDragOver={(e) => handleDragOver(e, stage.id)}
                onDragLeave={() => {
                  if (dragOverStageId === stage.id) {
                    setDragOverStageId(null);
                  }
                }}
                onDrop={(e) => handleDrop(e, stage.id)}
                className={cn(
                  "flex w-[288px] shrink-0 snap-start flex-col rounded-xl border p-2.5 transition-colors sm:w-[304px]",
                  isDropTarget
                    ? "border-accent-primary bg-accent-subtle"
                    : "border-border-subtle bg-muted",
                )}
              >
                <header className="mb-2.5 px-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "h-2 w-2 shrink-0 rounded-full",
                          getStageDotClass(stage.color),
                        )}
                        aria-hidden="true"
                      />
                      <h2 className="truncate text-xs font-semibold text-text-primary">
                        {stage.name}
                      </h2>
                    </div>
                    <Badge variant="neutral">{stageDeals.length}</Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-text-muted tabular-nums">
                    <span>{stage.probability}% prob</span>
                    <div className="flex flex-wrap gap-1.5 font-medium text-text-secondary">
                      {totals.length > 0 ? (
                        totals.map((t) => (
                          <span key={t.currency}>
                            {formatCurrencySafe(t.totalCents, t.currency)}
                          </span>
                        ))
                      ) : (
                        <span>
                          {formatCurrencySafe(0, activePipeline.currency)}
                        </span>
                      )}
                    </div>
                  </div>
                </header>

                <div className="flex flex-1 flex-col gap-2">
                  {stageDeals.length === 0 ? (
                    <div className="flex min-h-20 items-center justify-center rounded-lg border border-dashed border-border-strong px-3 py-4 text-center text-[11px] text-text-muted">
                      {canWrite ? "Drop a deal here" : "No deals"}
                    </div>
                  ) : (
                    stageDeals.map((deal) => {
                      const age = daysInStage(deal.stageEnteredAt);
                      const isDragging = draggedDealId === deal.id;
                      const isSelected = drawer.id === deal.id;

                      return (
                        <article
                          key={deal.id}
                          draggable={canWrite}
                          onDragStart={(e) => handleDragStart(e, deal.id)}
                          onDragEnd={() => {
                            setDraggedDealId(null);
                            setDragOverStageId(null);
                          }}
                          className={cn(
                            "aa-card-interactive group rounded-lg border bg-surface p-3",
                            isSelected
                              ? "border-accent-primary bg-accent-subtle"
                              : "border-border-subtle",
                            isDragging && "opacity-50",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => drawer.openItem(deal.id)}
                              className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-sm"
                            >
                              <div className="flex items-center gap-1">
                                {canWrite ? (
                                  <GripVertical
                                    className="h-3 w-3 shrink-0 text-text-muted"
                                    aria-hidden="true"
                                  />
                                ) : null}
                                <span className="truncate text-xs font-semibold text-text-primary">
                                  {deal.title}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-text-secondary">
                                {deal.companyName ?? "No company"}
                              </div>
                            </button>

                            {canWrite ? (
                              <DropdownMenu>
                                <DropdownMenuTrigger
                                  aria-label={`Move stage for ${deal.title}`}
                                  className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent text-text-muted transition-colors hover:border-border-subtle hover:bg-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-7 md:w-7"
                                >
                                  <ArrowRightLeft
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuLabel>
                                    Move stage…
                                  </DropdownMenuLabel>
                                  <DropdownMenuSeparator />
                                  {sortedStages.map((target) => {
                                    const current = target.id === deal.stageId;
                                    return (
                                      <DropdownMenuItem
                                        key={target.id}
                                        disabled={current}
                                        onSelect={() => {
                                          requestStageMove(deal, target.id);
                                        }}
                                      >
                                        <span
                                          className={cn(
                                            "h-2 w-2 shrink-0 rounded-full",
                                            getStageDotClass(target.color),
                                          )}
                                          aria-hidden="true"
                                        />
                                        <span className="truncate">
                                          {target.name}
                                        </span>
                                        {current ? (
                                          <span className="ml-auto text-[10px] text-text-muted">
                                            Current
                                          </span>
                                        ) : null}
                                      </DropdownMenuItem>
                                    );
                                  })}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ) : null}
                          </div>

                          <div className="mt-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0 tabular-nums">
                              <div className="text-xs font-semibold text-text-primary">
                                {formatCurrencySafe(
                                  deal.valueCents,
                                  deal.currency,
                                )}
                              </div>
                              <div className="text-[10px] text-text-muted">
                                {deal.stageProbability ?? stage.probability}% ·{" "}
                                {formatCurrencySafe(
                                  computeWeightedCents(
                                    deal.valueCents,
                                    deal.stageProbability ?? stage.probability,
                                  ),
                                  deal.currency,
                                )}{" "}
                                wtd
                              </div>
                            </div>
                            <span
                              title={deal.ownerName ?? "Unassigned"}
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-muted text-[10px] font-semibold text-text-secondary tabular-nums"
                            >
                              {getInitials(deal.ownerName)}
                            </span>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 text-[10px] text-text-muted tabular-nums">
                              <Calendar
                                className="h-3 w-3 shrink-0"
                                aria-hidden="true"
                              />
                              {formatCloseDate(deal.expectedCloseDate)}
                            </span>
                            <span className="text-[10px] text-text-muted tabular-nums">
                              {formatLastActivityAge(deal.lastActivityAt)}
                            </span>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {deal.status === "open" ? (
                              renderDealHealthBadge(deal)
                            ) : (
                              <Badge variant={dealStatusVariant(deal.status)}>
                                {deal.status}
                              </Badge>
                            )}
                            {deal.isStale && deal.status === "open" ? (
                              <Badge variant="warning">{age}d in stage</Badge>
                            ) : null}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="[&_tbody_tr]:[animation:aa-row-enter_var(--dur-row)_var(--ease-expo-out)_both]">
            <ResponsiveDataView<DealDto>
              data={deals}
              columns={columns}
              getRowId={(row) => row.id}
              ariaLabel="Deals table"
              tableTestId="deals-table"
              cardStackTestId="deals-card-stack"
              fetching={dealsQuery.isPlaceholderData}
              selectedId={drawer.id}
              onRowSelect={(row) => drawer.openItem(row.id)}
          emptyState={
            <div className="space-y-3">
              <p className="text-sm font-medium text-text-primary">
                {hasFilters
                  ? "No deals match your filters"
                  : "No deals in this pipeline yet"}
              </p>
              <p className="text-xs text-text-secondary">
                {hasFilters
                  ? "Try clearing your search or stage filter."
                  : "Create your first deal to start tracking revenue."}
              </p>
              {hasFilters ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void setSearchQuery(null);
                    void setStageFilter(null);
                    void setStatusFilter(null);
                    void setStaleOnly(false);
                  }}
                >
                  Clear filters
                </Button>
              ) : canWrite ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleOpenCreate}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Deal
                </Button>
              ) : null}
            </div>
          }
          renderCard={(deal) => {
            const age = daysInStage(deal.stageEnteredAt);
            return (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-text-primary">
                      {deal.title}
                    </div>
                    <div className="truncate text-xs text-text-secondary">
                      {deal.companyName ?? "No company"}
                    </div>
                  </div>
                  {deal.status === "open" ? (
                    renderDealHealthBadge(deal)
                  ) : (
                    <Badge variant={dealStatusVariant(deal.status)}>
                      {deal.status}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="tabular-nums">
                    <span className="font-semibold text-text-primary">
                      {formatCurrencySafe(deal.valueCents, deal.currency)}
                    </span>
                    <span className="ml-1.5 text-[11px] text-text-muted">
                      {deal.stageProbability ?? 0}% ·{" "}
                      {formatCurrencySafe(
                        computeWeightedCents(
                          deal.valueCents,
                          deal.stageProbability,
                        ),
                        deal.currency,
                      )}{" "}
                      wtd
                    </span>
                  </div>
                  <span className="text-text-secondary">
                    {deal.stageName ?? "—"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted tabular-nums">
                  <span>{formatCloseDate(deal.expectedCloseDate)}</span>
                  <span>{formatLastActivityAge(deal.lastActivityAt)}</span>
                  {deal.isStale && deal.status === "open" ? (
                    <Badge variant="warning">{age}d in stage</Badge>
                  ) : null}
                </div>
              </div>
            );
          }}
            />
          </div>
          {deals.length > 0 || tablePagination.canPrevious ? (
            <PaginationBar
              page={tablePagination.page}
              itemCount={deals.length}
              pageSize={tablePagination.limit}
              onPageSizeChange={tablePagination.setLimit}
              canPrevious={tablePagination.canPrevious}
              canNext={Boolean(dealsQuery.data?.data.nextCursor)}
              onFirst={tablePagination.goFirst}
              onPrevious={tablePagination.goPrevious}
              onNext={() =>
                tablePagination.goNext(dealsQuery.data?.data.nextCursor)
              }
              loading={dealsQuery.isPlaceholderData || dealsQuery.isFetching}
              totalCount={
                !searchQuery?.trim() && !statusFilter
                  ? summary?.totals.dealCount
                  : undefined
              }
              testId="deals-pagination-bar"
            />
          ) : null}
        </div>
      )}

      {/* Detail Drawer */}
      <DetailDrawer
        open={Boolean(drawer.id)}
        onOpenChange={(open) => {
          if (!open) drawer.close();
        }}
        title={selectedDeal?.title ?? "Deal details"}
        description={
          selectedDeal
            ? `${selectedDeal.pipelineName ?? activePipeline?.name ?? "Pipeline"} · ${selectedDeal.stageName ?? ""}`
            : undefined
        }
        headerBadge={
          selectedDeal ? (
            <Badge variant={dealStatusVariant(selectedDeal.status)}>
              {selectedDeal.status}
            </Badge>
          ) : null
        }
        testId="deal-detail-drawer"
      >
        {selectedDeal ? (
          <DealDrawerEditor
            key={`${selectedDeal.id}-${selectedDeal.updatedAt}`}
            tenantId={tenantId}
            deal={selectedDeal}
            defaultCurrency={defaultDealCurrency}
            stages={sortedStages}
            companies={companies}
            canWrite={canWrite}
            canDelete={canDelete}
            isMoving={moveDealMutation.isPending}
            onMoveStage={(stageId, lostReason) => {
              requestStageMove(selectedDeal, stageId, lostReason);
            }}
            onMutated={() => {
              void queryClient.invalidateQueries({
                queryKey: ["deals", tenantId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["deals-summary", tenantId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["deal-detail", tenantId, selectedDeal.id],
              });
            }}
            onDeleted={() => {
              drawer.close();
              void queryClient.invalidateQueries({
                queryKey: ["deals", tenantId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["deals-summary", tenantId],
              });
            }}
          />
        ) : selectedDealDetailQuery.isLoading ? (
          <div className="space-y-3">
            <div className="h-20 animate-pulse rounded-lg bg-muted" />
            <div className="h-10 animate-pulse rounded-lg bg-muted" />
            <div className="h-10 animate-pulse rounded-lg bg-muted" />
          </div>
        ) : (
          <p className="text-xs text-text-secondary">
            Deal not found or you do not have permission to view it.
          </p>
        )}
      </DetailDrawer>

      {/* Close Won / Lost Validation Dialog */}
      <Dialog
        open={Boolean(pendingStageMove)}
        onOpenChange={(open) => {
          if (!open && !closeSubmitting) {
            setPendingStageMove(null);
            setCloseDialogError(null);
          }
        }}
      >
        <DialogContent
          className="max-w-md"
          data-testid="close-stage-validation-dialog"
        >
          <DialogTitle>
            {pendingStageMove?.targetStage.isWon
              ? "Confirm Closed Won Amount"
              : "Capture Lost Reason"}
          </DialogTitle>
          <DialogDescription className="mt-1">
            {pendingStageMove?.targetStage.isWon
              ? `Enter a valid deal value greater than 0 before moving "${pendingStageMove.deal.title}" to ${pendingStageMove.targetStage.name}.`
              : `Record why "${pendingStageMove?.deal.title ?? "this deal"}" is moving to ${pendingStageMove?.targetStage.name ?? "Closed Lost"}.`}
          </DialogDescription>

          <form
            onSubmit={(e) => {
              void handleCloseValidationSubmit(e);
            }}
            className="mt-4 space-y-4"
          >
            {closeDialogError ? (
              <div
                role="alert"
                className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
              >
                {closeDialogError}
              </div>
            ) : null}

            {pendingStageMove?.targetStage.isWon ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="close-won-amount"
                  className="block text-xs font-medium text-text-primary"
                >
                  Deal value ({pendingStageMove.deal.currency}){" "}
                  <span className="text-danger-text">*</span>
                </label>
                <input
                  id="close-won-amount"
                  type="text"
                  inputMode="decimal"
                  required
                  autoFocus
                  placeholder="e.g. 12500"
                  disabled={closeSubmitting}
                  value={closeAmountInput}
                  onChange={(event) => {
                    setCloseDialogError(null);
                    setCloseAmountInput(event.target.value);
                  }}
                  className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:h-9 sm:text-xs"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label
                  htmlFor="close-lost-reason"
                  className="block text-xs font-medium text-text-primary"
                >
                  Lost reason <span className="text-danger-text">*</span>
                </label>
                <textarea
                  id="close-lost-reason"
                  rows={3}
                  maxLength={500}
                  required
                  autoFocus
                  disabled={closeSubmitting}
                  value={closeLostReasonInput}
                  onChange={(event) => {
                    setCloseDialogError(null);
                    setCloseLostReasonInput(event.target.value);
                  }}
                  placeholder="Budget freeze, chose competitor, no decision..."
                  className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
                />
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={closeSubmitting}
                onClick={() => {
                  setPendingStageMove(null);
                  setCloseDialogError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={
                  pendingStageMove?.targetStage.isLost ? "danger" : "primary"
                }
                size="sm"
                disabled={closeSubmitting}
                data-testid="confirm-close-stage-move"
              >
                {closeSubmitting
                  ? "Saving..."
                  : pendingStageMove?.targetStage.isWon
                    ? "Save & mark Won"
                    : "Mark Closed Lost"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Deal Dialog (?new=1) */}
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open) {
            setCreateError(null);
            void setNewParam(null);
          }
        }}
      >
        <DialogContent className="max-w-lg p-4 sm:p-5">
          <DialogTitle>New Deal</DialogTitle>
          <DialogDescription className="mt-0.5 text-xs">
            Add an opportunity to {activePipeline?.name ?? "your pipeline"}.
          </DialogDescription>

          <form onSubmit={handleCreateSubmit} className="mt-2.5 space-y-2.5">
            {createError ? (
              <div
                role="alert"
                className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
              >
                {createError.message}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="create-deal-title"
                  className="block text-xs font-medium text-text-primary"
                >
                  Title <span className="text-danger-text">*</span>
                </label>
                <input
                  id="create-deal-title"
                  type="text"
                  required
                  autoFocus
                  maxLength={160}
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                  placeholder="Annual Enterprise Plan"
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="create-deal-value"
                  className="block text-xs font-medium text-text-primary"
                >
                  Value &amp; Currency
                </label>
                <div className="flex overflow-hidden rounded-lg border border-border-subtle bg-canvas focus-within:border-accent-primary focus-within:ring-2 focus-within:ring-focus-ring">
                  <input
                    id="create-deal-value"
                    type="text"
                    inputMode="decimal"
                    required
                    value={newValue}
                    onChange={(event) => setNewValue(event.target.value)}
                    className="block h-9 min-w-0 flex-1 bg-transparent px-3 text-sm text-text-primary tabular-nums focus:outline-none sm:h-8 sm:text-xs"
                  />
                  <select
                    id="create-deal-currency"
                    aria-label="Currency"
                    value={newCurrency || defaultDealCurrency}
                    onChange={(event) =>
                      setNewCurrency(event.target.value.toUpperCase())
                    }
                    className="h-9 shrink-0 border-l border-border-subtle bg-muted px-2 font-mono text-xs font-medium text-text-primary uppercase focus:outline-none sm:h-8"
                  >
                    {createCurrencyOptions.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="create-deal-stage"
                  className="block text-xs font-medium text-text-primary"
                >
                  Stage <span className="text-danger-text">*</span>
                </label>
                <select
                  id="create-deal-stage"
                  required
                  value={newStageId || sortedStages[0]?.id || ""}
                  onChange={(event) => setNewStageId(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                >
                  {sortedStages.map((stage) => (
                    <option key={stage.id} value={stage.id}>
                      {stage.name} ({stage.probability}%)
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="create-deal-close-date"
                  className="block text-xs font-medium text-text-primary"
                >
                  Expected close date
                </label>
                <input
                  id="create-deal-close-date"
                  type="date"
                  value={newCloseDate}
                  onChange={(event) => setNewCloseDate(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="create-deal-company"
                  className="block text-xs font-medium text-text-primary"
                >
                  Company (optional)
                </label>
                <select
                  id="create-deal-company"
                  value={newCompanyId}
                  onChange={(event) => setNewCompanyId(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                >
                  <option value="">No company</option>
                  {companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-border-subtle pt-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void setNewParam(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={createDealMutation.isPending || !newTitle.trim()}
              >
                {createDealMutation.isPending ? "Creating..." : "Create deal"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function DealsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1600px] space-y-4">
          <div className="h-8 w-40 animate-pulse rounded bg-muted" />
          <div className="flex gap-3">
            <div className="h-72 w-72 animate-pulse rounded-xl border border-border-subtle bg-surface" />
            <div className="h-72 w-72 animate-pulse rounded-xl border border-border-subtle bg-surface" />
          </div>
        </div>
      }
    >
      <DealsPageContent />
    </Suspense>
  );
}
