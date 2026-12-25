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
  Archive,
  Building2,
  ExternalLink,
  Plus,
  RotateCcw,
  Search,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { ActivityTimeline } from "@/components/crm/activity-timeline";
import {
  buildCurrencyOptions,
  ClientApiError,
  emptyToNull,
  fetchJson,
  formatCentsForInput,
  formatDateShort,
  getDisplayErrorMessage,
  safeFormatMoney,
  useActiveWorkspace,
  useCustomFieldDefinitions,
  useWorkspaceMembers,
  type ApiSuccess,
  type WorkspaceMemberOption,
} from "@/components/crm/crm-api";
import {
  buildInitialCustomFieldsDraft,
  CustomFieldsForm,
  prepareCustomFieldsPayload,
  type CustomFieldDraft,
} from "@/components/crm/custom-fields-form";
import {
  PaginationBar,
  useCursorPagination,
} from "@/components/data/pagination-bar";
import { ResponsiveDataView } from "@/components/data/responsive-data-view";
import {
  FinancialSyncTab,
  useFintechConnectionStatus,
} from "@/components/fintech/financial-sync-tab";
import { DetailDrawer, useDrawerParam } from "@/components/shell/detail-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { parseMoneyInputToCents } from "@/lib/money";
import { cn } from "@/lib/utils";
import type {
  CompaniesSummaryDto,
  CompanyDto,
  CompanyPageDto,
} from "@/modules/companies/dto";
import type { ContactPageDto } from "@/modules/contacts/dto";
import type { CustomFieldDefinitionDto } from "@/modules/custom-fields/dto";
import type { DealPageDto } from "@/modules/deals/dto";

const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function normalizeDomainForLookup(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.includes(".")) return null;
  try {
    const withScheme = trimmed.includes("://") ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    if (host.length > 253 || !DOMAIN_RE.test(host)) return null;
    return host;
  } catch {
    return null;
  }
}

type CompanyDrawerTab =
  | "overview"
  | "contacts"
  | "deals"
  | "activities"
  | "custom_fields"
  | "financial_sync";

const COMPANY_DRAWER_TABS: readonly {
  key: CompanyDrawerTab;
  label: string;
}[] = [
  { key: "overview", label: "Overview" },
  { key: "contacts", label: "Contacts" },
  { key: "deals", label: "Deals" },
  { key: "activities", label: "Activities" },
  { key: "custom_fields", label: "Custom Fields" },
  { key: "financial_sync", label: "Financial Sync" },
];

const INPUT_CLASS =
  "block min-h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary sm:min-h-9 sm:text-xs";

const MODAL_INPUT_CLASS =
  "block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary sm:h-8 sm:text-xs";

function CompanyKpiStrip({
  summary,
  loading,
}: {
  summary: CompaniesSummaryDto | undefined;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="h-20 animate-pulse rounded-xl border border-border-subtle bg-surface"
          />
        ))}
      </div>
    );
  }

  const cards = (summary?.cards ?? []).slice(0, 4);
  if (cards.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Companies summary metrics"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      {cards.map((card, idx) => (
        <div
          key={card.key}
          style={{ "--aa-stagger-idx": idx } as CSSProperties}
          className="aa-card-interactive aa-kpi-stagger rounded-xl border border-border-subtle bg-surface px-4 py-3.5"
        >
          <div className="truncate text-[11px] font-medium text-text-muted">
            {card.label}
          </div>
          <div className="mt-1 truncate text-xl font-semibold tracking-tight text-text-primary tabular-nums">
            {card.unit === "currency"
              ? safeFormatMoney(card.value, card.currency ?? "USD")
              : card.value.toLocaleString("en-US")}
          </div>
          {card.deltaLabel ? (
            <div className="mt-0.5 truncate text-[10px] text-text-secondary tabular-nums">
              {card.deltaLabel}
            </div>
          ) : null}
        </div>
      ))}
    </section>
  );
}

function CreateCompanyDialog({
  open,
  onOpenChange,
  tenantId,
  defaultCurrency,
  members,
  canAssignOthers,
  customFieldDefs,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  defaultCurrency: string;
  members: WorkspaceMemberOption[];
  canAssignOthers: boolean;
  customFieldDefs: CustomFieldDefinitionDto[];
  onCreated: (company: CompanyDto) => void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [debouncedDomain, setDebouncedDomain] = useState<string | null>(null);
  const [industry, setIndustry] = useState("");
  const [employeeCount, setEmployeeCount] = useState("");
  const [annualRevenue, setAnnualRevenue] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [ownerUserId, setOwnerUserId] = useState("");
  const [cfDraft, setCfDraft] = useState<CustomFieldDraft>(() =>
    buildInitialCustomFieldsDraft(customFieldDefs, {}, defaultCurrency),
  );
  const [error, setError] = useState<ClientApiError | null>(null);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedDomain(normalizeDomainForLookup(domain));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [domain]);

  const dupQuery = useQuery({
    queryKey: ["company-dup-check", tenantId, debouncedDomain],
    enabled: Boolean(open && tenantId && debouncedDomain),
    staleTime: 15_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<CompanyPageDto>>(
        `/api/workspaces/${tenantId}/companies?domain=${encodeURIComponent(debouncedDomain!)}&limit=3`,
      );
      return res.data.items;
    },
  });
  const duplicateMatches = dupQuery.data ?? [];

  const currencies = useMemo(
    () => buildCurrencyOptions(defaultCurrency),
    [defaultCurrency],
  );

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      fetchJson<ApiSuccess<CompanyDto>>(`/api/workspaces/${tenantId}/companies`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setError(null);
      setLocalErrors({});
      setName("");
      setDomain("");
      setIndustry("");
      setEmployeeCount("");
      setAnnualRevenue("");
      setWebsiteUrl("");
      setOwnerUserId("");
      setCfDraft(
        buildInitialCustomFieldsDraft(customFieldDefs, {}, defaultCurrency),
      );
      toast({
        title: `Created "${res.data.name}"`,
        variant: "success",
      });
      onCreated(res.data);
      onOpenChange(false);
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, getDisplayErrorMessage(err).message);
      setError(clientErr);
      toast({
        title: "Failed to create company",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createMutation.isPending) return;

    const nextLocal: Record<string, string> = {};
    const trimmedName = name.trim();
    if (!trimmedName) {
      nextLocal.name = "Company name is required";
    }

    let parsedEmployees: number | undefined;
    if (employeeCount.trim()) {
      const n = Number(employeeCount.trim());
      if (!Number.isInteger(n) || n < 0) {
        nextLocal.employeeCount = "Must be a non-negative whole number";
      } else {
        parsedEmployees = n;
      }
    }

    let parsedRevenueCents: number | undefined;
    if (annualRevenue.trim()) {
      try {
        parsedRevenueCents = parseMoneyInputToCents(annualRevenue, currency);
      } catch (err) {
        nextLocal.annualRevenue =
          err instanceof Error ? err.message : "Invalid revenue";
      }
    }

    const cfResult = prepareCustomFieldsPayload(
      customFieldDefs,
      cfDraft,
      "create",
      defaultCurrency,
    );
    Object.assign(nextLocal, cfResult.errors);

    if (Object.keys(nextLocal).length > 0) {
      setLocalErrors(nextLocal);
      return;
    }

    setLocalErrors({});
    setError(null);

    const payload: Record<string, unknown> = {
      name: trimmedName,
      currency,
    };
    const normDomain = emptyToNull(domain);
    if (normDomain) payload.domain = normDomain;
    const normIndustry = emptyToNull(industry);
    if (normIndustry) payload.industry = normIndustry;
    if (parsedEmployees !== undefined) payload.employeeCount = parsedEmployees;
    if (parsedRevenueCents !== undefined) {
      payload.annualRevenueCents = parsedRevenueCents;
    }
    const normWebsite = emptyToNull(websiteUrl);
    if (normWebsite) payload.websiteUrl = normWebsite;
    if (canAssignOthers && ownerUserId) {
      payload.ownerUserId = ownerUserId;
    }
    if (Object.keys(cfResult.payload).length > 0) {
      payload.customFields = cfResult.payload;
    }

    createMutation.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto p-4 sm:p-5">
        <DialogTitle>New Company</DialogTitle>
        <DialogDescription className="mt-0.5 text-xs">
          Add an account record to this workspace.
        </DialogDescription>

        <form onSubmit={handleSubmit} className="mt-2.5 space-y-2.5">
          {error ? (
            <div
              role="alert"
              className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
            >
              <p className="font-medium">{error.message}</p>
              {error.correlationId ? (
                <p className="mt-0.5 font-mono text-[10px] opacity-80 tabular-nums">
                  Ref: {error.correlationId}
                </p>
              ) : null}
            </div>
          ) : null}

          {duplicateMatches.length > 0 ? (
            <div
              role="status"
              data-testid="company-duplicate-warning"
              className="space-y-1.5 rounded-lg border border-border-subtle bg-warning-bg px-3 py-2 text-xs text-warning-text"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Active company already uses {debouncedDomain}
              </div>
              <p>
                Matching record{duplicateMatches.length === 1 ? "" : "s"}:{" "}
                {duplicateMatches.map((match, idx) => (
                  <span key={match.id}>
                    {idx > 0 ? ", " : ""}
                    <Link
                      href={`/companies?id=${encodeURIComponent(match.id)}`}
                      onClick={() => onOpenChange(false)}
                      className="font-medium underline"
                    >
                      {match.name}
                    </Link>
                  </span>
                ))}
              </p>
            </div>
          ) : null}

          <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="new-company-name"
                className="block text-xs font-medium text-text-primary"
              >
                Company name <span className="text-danger-text">*</span>
              </label>
              <input
                id="new-company-name"
                type="text"
                required
                autoFocus
                maxLength={160}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Acme Corp"
                className={MODAL_INPUT_CLASS}
              />
              {localErrors.name || error?.fieldErrors.name?.[0] ? (
                <p className="text-[11px] text-danger-text">
                  {localErrors.name ?? error?.fieldErrors.name?.[0]}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-company-domain"
                className="block text-xs font-medium text-text-primary"
              >
                Domain
              </label>
              <input
                id="new-company-domain"
                type="text"
                maxLength={255}
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="acme.com"
                className={MODAL_INPUT_CLASS}
              />
              {error?.fieldErrors.domain?.[0] ? (
                <p className="text-[11px] text-danger-text">
                  {error.fieldErrors.domain[0]}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-company-industry"
                className="block text-xs font-medium text-text-primary"
              >
                Industry
              </label>
              <input
                id="new-company-industry"
                type="text"
                maxLength={80}
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="Software"
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-company-employees"
                className="block text-xs font-medium text-text-primary"
              >
                Employees
              </label>
              <input
                id="new-company-employees"
                type="number"
                min={0}
                step={1}
                value={employeeCount}
                onChange={(e) => setEmployeeCount(e.target.value)}
                className={`${MODAL_INPUT_CLASS} tabular-nums`}
              />
              {localErrors.employeeCount ? (
                <p className="text-[11px] text-danger-text">
                  {localErrors.employeeCount}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-company-revenue"
                className="block text-xs font-medium text-text-primary"
              >
                Annual revenue
              </label>
              <div className="flex gap-2">
                <input
                  id="new-company-revenue"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={annualRevenue}
                  onChange={(e) => setAnnualRevenue(e.target.value)}
                  className={`${MODAL_INPUT_CLASS} flex-1 tabular-nums`}
                />
                <select
                  aria-label="Revenue currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className={`${MODAL_INPUT_CLASS} w-20 font-mono uppercase`}
                >
                  {currencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              {localErrors.annualRevenue ? (
                <p className="text-[11px] text-danger-text">
                  {localErrors.annualRevenue}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-company-website"
                className="block text-xs font-medium text-text-primary"
              >
                Website URL
              </label>
              <input
                id="new-company-website"
                type="url"
                placeholder="https://acme.com"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
              {error?.fieldErrors.websiteUrl?.[0] ? (
                <p className="text-[11px] text-danger-text">
                  {error.fieldErrors.websiteUrl[0]}
                </p>
              ) : null}
            </div>

            {canAssignOthers ? (
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="new-company-owner"
                  className="block text-xs font-medium text-text-primary"
                >
                  Owner
                </label>
                <select
                  id="new-company-owner"
                  value={ownerUserId}
                  onChange={(e) => setOwnerUserId(e.target.value)}
                  className={MODAL_INPUT_CLASS}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          <CustomFieldsForm
            definitions={customFieldDefs}
            draft={cfDraft}
            onChange={setCfDraft}
            defaultCurrency={defaultCurrency}
            disabled={createMutation.isPending}
            fieldErrors={{ ...error?.fieldErrors, ...localErrors }}
            idPrefix="new-company-cf"
            compact
          />

          <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-2.5 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={createMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? "Creating..." : "Create company"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CompanyDrawerEditor({
  tenantId,
  company,
  defaultCurrency,
  members,
  canWrite,
  canDelete,
  canAssignOthers,
  canViewFinancialSync,
  canManageIntegration,
  hasFintechConnection,
  customFieldDefs,
  onMutated,
  onArchived,
}: {
  tenantId: string;
  company: CompanyDto;
  defaultCurrency: string;
  members: WorkspaceMemberOption[];
  canWrite: boolean;
  canDelete: boolean;
  canAssignOthers: boolean;
  canViewFinancialSync: boolean;
  canManageIntegration: boolean;
  hasFintechConnection: boolean;
  customFieldDefs: CustomFieldDefinitionDto[];
  onMutated: () => void;
  onArchived?: () => void;
}) {
  const { toast } = useToast();
  const isDeleted = Boolean(company.deletedAt);
  const editable = canWrite && !isDeleted;

  const [activeTab, setActiveTab] = useState<CompanyDrawerTab>("overview");
  const [name, setName] = useState(company.name);
  const [domain, setDomain] = useState(company.domain ?? "");
  const [industry, setIndustry] = useState(company.industry ?? "");
  const [employeeCount, setEmployeeCount] = useState(
    company.employeeCount !== null ? String(company.employeeCount) : "",
  );
  const [annualRevenue, setAnnualRevenue] = useState(
    formatCentsForInput(company.annualRevenueCents, company.currency),
  );
  const [currency, setCurrency] = useState(company.currency);
  const [websiteUrl, setWebsiteUrl] = useState(company.websiteUrl ?? "");
  const [ownerUserId, setOwnerUserId] = useState(company.ownerUserId ?? "");
  const [cfDraft, setCfDraft] = useState<CustomFieldDraft>(() =>
    buildInitialCustomFieldsDraft(
      customFieldDefs,
      company.customFields,
      company.currency || defaultCurrency,
    ),
  );
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
  const [archiveError, setArchiveError] = useState<ClientApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ClientApiError | null>(null);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  const linkedContactsQuery = useQuery({
    queryKey: ["company-linked-contacts", tenantId, company.id],
    enabled: Boolean(tenantId && activeTab === "contacts"),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<ContactPageDto>>(
        `/api/workspaces/${tenantId}/contacts?companyId=${encodeURIComponent(company.id)}&limit=50`,
      );
      return res.data.items;
    },
  });

  const linkedDealsQuery = useQuery({
    queryKey: ["company-linked-deals", tenantId, company.id],
    enabled: Boolean(tenantId && activeTab === "deals"),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<DealPageDto>>(
        `/api/workspaces/${tenantId}/deals?companyId=${encodeURIComponent(company.id)}&limit=50`,
      );
      return res.data.items;
    },
  });

  const currencies = useMemo(
    () => buildCurrencyOptions(company.currency || defaultCurrency),
    [company.currency, defaultCurrency],
  );

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      fetchJson<ApiSuccess<CompanyDto>>(
        `/api/workspaces/${tenantId}/companies/${company.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: (res) => {
      setError(null);
      setLocalErrors({});
      setNotice("Company updated.");
      toast({
        title: `Updated "${res.data.name}"`,
        variant: "success",
      });
      onMutated();
    },
    onError: (err) => {
      setNotice(null);
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, getDisplayErrorMessage(err).message);
      setError(clientErr);
      toast({
        title: "Failed to update company",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<{ deleted: boolean }>>(
        `/api/workspaces/${tenantId}/companies/${company.id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setArchiveDialogOpen(false);
      setArchiveError(null);
      setNotice("Company archived.");
      toast({
        title: `Archived "${company.name}"`,
        variant: "success",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              await fetchJson(
                `/api/workspaces/${tenantId}/companies/${company.id}/restore`,
                { method: "POST" },
              );
              onMutated();
              toast({
                title: `Restored "${company.name}"`,
                variant: "success",
              });
            } catch (err) {
              toast({
                title: "Could not restore company",
                description: getDisplayErrorMessage(err).message,
                variant: "error",
              });
            }
          },
        },
      });
      (onArchived ?? onMutated)();
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, getDisplayErrorMessage(err).message);
      setArchiveError(clientErr);
      toast({
        title: "Failed to archive company",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<CompanyDto>>(
        `/api/workspaces/${tenantId}/companies/${company.id}/restore`,
        { method: "POST" },
      ),
    onSuccess: () => {
      setNotice("Company restored.");
      toast({
        title: `Restored "${company.name}"`,
        variant: "success",
      });
      onMutated();
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, getDisplayErrorMessage(err).message);
      setError(clientErr);
      toast({
        title: "Failed to restore company",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editable || updateMutation.isPending) return;

    const nextLocal: Record<string, string> = {};
    if (!name.trim()) {
      nextLocal.name = "Company name is required";
    }

    let parsedEmployees: number | null = null;
    if (employeeCount.trim()) {
      const n = Number(employeeCount.trim());
      if (!Number.isInteger(n) || n < 0) {
        nextLocal.employeeCount = "Must be a non-negative whole number";
      } else {
        parsedEmployees = n;
      }
    }

    let parsedRevenueCents: number | null = null;
    if (annualRevenue.trim()) {
      try {
        parsedRevenueCents = parseMoneyInputToCents(annualRevenue, currency);
      } catch (err) {
        nextLocal.annualRevenue =
          err instanceof Error ? err.message : "Invalid revenue";
      }
    }

    const cfResult = prepareCustomFieldsPayload(
      customFieldDefs,
      cfDraft,
      "update",
      currency || defaultCurrency,
    );
    Object.assign(nextLocal, cfResult.errors);

    if (Object.keys(nextLocal).length > 0) {
      setLocalErrors(nextLocal);
      return;
    }

    setLocalErrors({});
    setNotice(null);

    const patch: Record<string, unknown> = {
      name: name.trim(),
      domain: emptyToNull(domain),
      industry: emptyToNull(industry),
      employeeCount: parsedEmployees,
      annualRevenueCents: parsedRevenueCents,
      currency,
      websiteUrl: emptyToNull(websiteUrl),
    };
    if (canAssignOthers) {
      patch.ownerUserId = ownerUserId || null;
    }
    if (customFieldDefs.length > 0) {
      patch.customFields = cfResult.payload;
    }

    updateMutation.mutate(patch);
  };

  const handleCustomFieldsSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editable || updateMutation.isPending) return;
    const cfResult = prepareCustomFieldsPayload(
      customFieldDefs,
      cfDraft,
      "update",
      currency || defaultCurrency,
    );
    if (Object.keys(cfResult.errors).length > 0) {
      setLocalErrors(cfResult.errors);
      return;
    }
    setLocalErrors({});
    setNotice(null);
    updateMutation.mutate({ customFields: cfResult.payload });
  };

  return (
    <div className="space-y-4">
      {/* Tab bar */}
      <div
        role="tablist"
        aria-label="Company sections"
        className="flex gap-1 overflow-x-auto border-b border-border-subtle pb-px"
      >
        {COMPANY_DRAWER_TABS.filter((tab) =>
          tab.key === "financial_sync"
            ? canViewFinancialSync && hasFintechConnection
            : true,
        ).map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "aa-tab shrink-0 cursor-pointer border-b-2 px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                active
                  ? "border-accent-primary text-text-primary"
                  : "border-transparent text-text-secondary hover:text-text-primary",
              )}
            >
              {tab.label}
              {tab.key === "contacts" && company.contactCount > 0 ? (
                <span className="ml-1 text-[10px] text-text-muted tabular-nums">
                  ({company.contactCount})
                </span>
              ) : null}
              {tab.key === "deals" && company.dealCount > 0 ? (
                <span className="ml-1 text-[10px] text-text-muted tabular-nums">
                  ({company.dealCount})
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {isDeleted ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-warning-bg px-3 py-2 text-xs text-warning-text">
          <span>Archived on {formatDateShort(company.deletedAt)}.</span>
          {canDelete ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={restoreMutation.isPending}
              onClick={() => restoreMutation.mutate()}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Restore
            </Button>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="rounded-lg border border-border-subtle bg-success-bg px-3 py-2 text-xs font-medium text-success-text"
        >
          {notice}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
        >
          <p className="font-medium">{error.message}</p>
          {error.correlationId ? (
            <p className="mt-0.5 font-mono text-[10px] opacity-80 tabular-nums">
              Ref: {error.correlationId}
            </p>
          ) : null}
        </div>
      ) : null}

      <div key={activeTab} className="aa-panel-enter">
      {activeTab === "overview" ? (
        <div className="space-y-5">
          <dl className="grid grid-cols-3 gap-2.5 rounded-lg border border-border-subtle bg-muted p-3 text-xs">
            <div>
              <dt className="text-[10px] font-medium text-text-muted">Contacts</dt>
              <dd className="mt-0.5 text-sm font-semibold text-text-primary tabular-nums">
                {company.contactCount}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium text-text-muted">Deals</dt>
              <dd className="mt-0.5 text-sm font-semibold text-text-primary tabular-nums">
                {company.dealCount}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-medium text-text-muted">
                Activities
              </dt>
              <dd className="mt-0.5 text-sm font-semibold text-text-primary tabular-nums">
                {company.activityCount}
              </dd>
            </div>
          </dl>

          <form onSubmit={handleSave} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <label
              htmlFor="edit-company-name"
              className="block text-xs font-medium text-text-primary"
            >
              Company name
            </label>
            <input
              id="edit-company-name"
              type="text"
              required
              disabled={!editable || updateMutation.isPending}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={INPUT_CLASS}
            />
            {localErrors.name ? (
              <p className="text-[11px] text-danger-text">{localErrors.name}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-company-domain"
              className="block text-xs font-medium text-text-primary"
            >
              Domain
            </label>
            <input
              id="edit-company-domain"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-company-industry"
              className="block text-xs font-medium text-text-primary"
            >
              Industry
            </label>
            <input
              id="edit-company-industry"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-company-employees"
              className="block text-xs font-medium text-text-primary"
            >
              Employees
            </label>
            <input
              id="edit-company-employees"
              type="number"
              min={0}
              step={1}
              disabled={!editable || updateMutation.isPending}
              value={employeeCount}
              onChange={(e) => setEmployeeCount(e.target.value)}
              className={`${INPUT_CLASS} tabular-nums`}
            />
            {localErrors.employeeCount ? (
              <p className="text-[11px] text-danger-text">
                {localErrors.employeeCount}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-company-revenue"
              className="block text-xs font-medium text-text-primary"
            >
              Annual revenue
            </label>
            <div className="flex gap-2">
              <input
                id="edit-company-revenue"
                type="text"
                inputMode="decimal"
                disabled={!editable || updateMutation.isPending}
                value={annualRevenue}
                onChange={(e) => setAnnualRevenue(e.target.value)}
                className={`${INPUT_CLASS} flex-1 tabular-nums`}
              />
              <select
                aria-label="Revenue currency"
                disabled={!editable || updateMutation.isPending}
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className={`${INPUT_CLASS} w-20 font-mono uppercase`}
              >
                {currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            {localErrors.annualRevenue ? (
              <p className="text-[11px] text-danger-text">
                {localErrors.annualRevenue}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <label
              htmlFor="edit-company-website"
              className="block text-xs font-medium text-text-primary"
            >
              Website URL
            </label>
            <input
              id="edit-company-website"
              type="url"
              disabled={!editable || updateMutation.isPending}
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          {canAssignOthers ? (
            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="edit-company-owner"
                className="block text-xs font-medium text-text-primary"
              >
                Owner
              </label>
              <select
                id="edit-company-owner"
                disabled={!editable || updateMutation.isPending}
                value={ownerUserId}
                onChange={(e) => setOwnerUserId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name} ({m.role})
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

          {editable ? (
            <div className="flex justify-end pt-1">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={updateMutation.isPending}
              >
                {updateMutation.isPending ? "Saving..." : "Save changes"}
              </Button>
            </div>
          ) : null}
        </form>

        {canDelete && !isDeleted ? (
          <div className="border-t border-border-subtle pt-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setArchiveError(null);
                setArchiveDialogOpen(true);
              }}
              className="text-danger-text hover:bg-danger-bg hover:text-danger-text"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              Archive company
            </Button>
          </div>
        ) : null}
      </div>
      ) : null}

      {activeTab === "contacts" ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-text-secondary tabular-nums">
              {company.contactCount} linked contact
              {company.contactCount === 1 ? "" : "s"}
            </span>
            <Link
              href={`/contacts?companyId=${encodeURIComponent(company.id)}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline"
            >
              Open directory
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>
          {linkedContactsQuery.isLoading ? (
            <div className="space-y-2">
              <div className="h-12 animate-pulse rounded-lg bg-muted" />
              <div className="h-12 animate-pulse rounded-lg bg-muted" />
            </div>
          ) : (linkedContactsQuery.data ?? []).length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center text-xs text-text-muted">
              <Users className="mx-auto mb-1.5 h-5 w-5" aria-hidden="true" />
              No contacts linked to this company yet.
            </div>
          ) : (
            <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface">
              {(linkedContactsQuery.data ?? []).map((contact) => (
                <li
                  key={contact.id}
                  className="aa-row-enter flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-text-primary">
                      {`${contact.firstName} ${contact.lastName}`.trim() ||
                        "Unnamed"}
                    </div>
                    <div className="truncate text-[11px] text-text-muted">
                      {contact.jobTitle ?? contact.email ?? "No email"}
                    </div>
                  </div>
                  <Link
                    href={`/contacts?id=${encodeURIComponent(contact.id)}`}
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-text hover:underline"
                  >
                    Open
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {activeTab === "deals" ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-text-secondary tabular-nums">
              {company.dealCount} linked deal
              {company.dealCount === 1 ? "" : "s"}
            </span>
            <Link
              href="/deals"
              className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline"
            >
              Open pipeline
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>
          {linkedDealsQuery.isLoading ? (
            <div className="space-y-2">
              <div className="h-14 animate-pulse rounded-lg bg-muted" />
              <div className="h-14 animate-pulse rounded-lg bg-muted" />
            </div>
          ) : (linkedDealsQuery.data ?? []).length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center text-xs text-text-muted">
              No deals linked to this company yet.
            </div>
          ) : (
            <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface">
              {(linkedDealsQuery.data ?? []).map((deal) => (
                <li
                  key={deal.id}
                  className="aa-row-enter flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-text-primary">
                        {deal.title}
                      </span>
                      <Badge
                        variant={
                          deal.status === "won"
                            ? "success"
                            : deal.status === "lost"
                              ? "danger"
                              : deal.health === "at_risk"
                                ? "danger"
                                : "accent"
                        }
                      >
                        {deal.status === "open"
                          ? deal.health === "at_risk"
                            ? "At Risk"
                            : "Healthy"
                          : deal.status}
                      </Badge>
                    </div>
                    <div className="mt-0.5 text-[11px] text-text-muted tabular-nums">
                      {safeFormatMoney(deal.valueCents, deal.currency)} ·{" "}
                      {deal.stageName ?? "—"}
                    </div>
                  </div>
                  <Link
                    href={`/deals?id=${encodeURIComponent(deal.id)}`}
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-text hover:underline"
                  >
                    Open
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {activeTab === "activities" ? (
        <ActivityTimeline
          tenantId={tenantId}
          parentType="companyId"
          parentId={company.id}
          canWrite={editable}
        />
      ) : null}

      {activeTab === "financial_sync" &&
      canViewFinancialSync &&
      hasFintechConnection ? (
        <FinancialSyncTab
          tenantId={tenantId}
          companyId={company.id}
          canRetry={canViewFinancialSync}
          canManageIntegration={canManageIntegration}
        />
      ) : null}

      {activeTab === "custom_fields" ? (
        customFieldDefs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border-subtle p-6 text-center text-xs text-text-muted">
            No custom fields configured for companies.{" "}
            <Link
              href="/settings/custom-fields?entity=company"
              className="font-medium text-accent-text hover:underline"
            >
              Manage custom fields
            </Link>
          </div>
        ) : (
          <form onSubmit={handleCustomFieldsSave} className="space-y-4">
            <CustomFieldsForm
              definitions={customFieldDefs}
              draft={cfDraft}
              onChange={setCfDraft}
              defaultCurrency={currency || defaultCurrency}
              disabled={!editable || updateMutation.isPending}
              fieldErrors={{ ...error?.fieldErrors, ...localErrors }}
              idPrefix="edit-company-tab-cf"
            />
            {editable ? (
              <div className="flex justify-end pt-1">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={updateMutation.isPending}
                >
                  {updateMutation.isPending ? "Saving..." : "Save custom fields"}
                </Button>
              </div>
            ) : null}
          </form>
        )
      ) : null}
      </div>

      {/* Blocking Archive Confirmation Dialog */}
      <Dialog
        open={archiveDialogOpen}
        onOpenChange={(open) => {
          if (!deleteMutation.isPending) {
            setArchiveDialogOpen(open);
            if (!open) setArchiveError(null);
          }
        }}
      >
        <DialogContent
          className="max-w-md"
          data-testid="archive-company-dialog"
        >
          <DialogTitle>Archive Company</DialogTitle>
          <DialogDescription className="mt-1">
            Archive &ldquo;{company.name}&rdquo;? It will be removed from
            active lists and can be restored later.
          </DialogDescription>

          <div className="mt-4 space-y-3">
            <div className="rounded-lg border border-border-subtle bg-warning-bg p-3 text-xs text-warning-text">
              <p className="font-semibold">Linked records affected:</p>
              <dl className="mt-2 grid grid-cols-3 gap-2 tabular-nums">
                <div>
                  <dt className="text-[10px] opacity-85">Contacts</dt>
                  <dd className="text-sm font-semibold">
                    {company.contactCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] opacity-85">Deals</dt>
                  <dd className="text-sm font-semibold">{company.dealCount}</dd>
                </div>
                <div>
                  <dt className="text-[10px] opacity-85">Activities</dt>
                  <dd className="text-sm font-semibold">
                    {company.activityCount}
                  </dd>
                </div>
              </dl>
            </div>

            {archiveError ? (
              <div
                role="alert"
                className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
              >
                {archiveError.message}
              </div>
            ) : null}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={deleteMutation.isPending}
                onClick={() => setArchiveDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate()}
                data-testid="confirm-archive-company"
              >
                {deleteMutation.isPending ? "Archiving..." : "Archive company"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CompaniesPageContent() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const drawer = useDrawerParam("id");
  const ws = useActiveWorkspace();
  const {
    tenantId,
    role,
    defaultCurrency,
    canWrite,
    canDelete,
    canAssignOthers,
  } = ws;
  const canViewFinancialSync =
    role === "OWNER" || role === "ADMIN" || (role as string) === "FINANCE";
  const canManageIntegration = role === "OWNER" || role === "ADMIN";
  const fintechStatusQuery = useFintechConnectionStatus(
    tenantId,
    canViewFinancialSync,
  );
  const hasFintechConnection = Boolean(fintechStatusQuery.data?.configured);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [externalSourceFilter, setExternalSourceFilter] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [createOpenLocal, setCreateOpenLocal] = useState(false);
  const createOpen =
    createOpenLocal || (searchParams.get("new") === "1" && canWrite);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const trimmedExternalSource = externalSourceFilter.trim();
  const hasActiveFilters = Boolean(
    debouncedQ || ownerFilter || trimmedExternalSource || includeDeleted,
  );
  const paginationResetKey = `${tenantId}|${debouncedQ}|${ownerFilter}|${trimmedExternalSource}|${includeDeleted ? "1" : "0"}`;
  const pagination = useCursorPagination({ resetKey: paginationResetKey });

  const membersQuery = useWorkspaceMembers(tenantId);
  const cfDefsQuery = useCustomFieldDefinitions(tenantId, "company");
  const members = membersQuery.data ?? [];
  const customFieldDefs = cfDefsQuery.data ?? [];

  const summaryQuery = useQuery({
    queryKey: ["companies-summary", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<CompaniesSummaryDto>>(
        `/api/workspaces/${tenantId}/companies/summary`,
      );
      return res.data;
    },
  });

  const listQuery = useQuery({
    queryKey: [
      "companies",
      tenantId,
      debouncedQ,
      ownerFilter,
      trimmedExternalSource,
      includeDeleted,
      pagination.limit,
      pagination.cursor,
    ],
    enabled: Boolean(tenantId),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("limit", String(pagination.limit));
      if (debouncedQ) params.set("q", debouncedQ);
      if (ownerFilter) params.set("ownerUserId", ownerFilter);
      if (trimmedExternalSource) {
        params.set("externalSource", trimmedExternalSource);
      }
      if (includeDeleted) params.set("includeDeleted", "true");
      if (pagination.cursor) params.set("cursor", pagination.cursor);
      const res = await fetchJson<ApiSuccess<CompanyPageDto>>(
        `/api/workspaces/${tenantId}/companies?${params.toString()}`,
      );
      return res.data;
    },
  });

  const companies = useMemo(
    () => listQuery.data?.items ?? [],
    [listQuery.data],
  );
  const nextCursor = listQuery.data?.nextCursor ?? null;

  const selectedFromList = useMemo(
    () => companies.find((c) => c.id === drawer.id) ?? null,
    [companies, drawer.id],
  );

  const selectedDetailQuery = useQuery({
    queryKey: ["company-detail", tenantId, drawer.id],
    enabled: Boolean(tenantId && drawer.id && !selectedFromList),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<CompanyDto>>(
        `/api/workspaces/${tenantId}/companies/${drawer.id}`,
      );
      return res.data;
    },
  });

  const selectedCompany = selectedFromList ?? selectedDetailQuery.data ?? null;

  const totalCard = summaryQuery.data?.cards.find(
    (c) => c.key === "totalCompanies" || c.key === "total",
  );
  const displayCount = totalCard ? totalCard.value : companies.length;

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["companies", tenantId] });
    void queryClient.invalidateQueries({
      queryKey: ["companies-summary", tenantId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["company-detail", tenantId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["workspace-dashboard-counts", tenantId],
    });
  };

  const handleCreateOpenChange = (open: boolean) => {
    setCreateOpenLocal(open);
    if (!open && searchParams.get("new") === "1") {
      const next = new URLSearchParams(searchParams.toString());
      next.delete("new");
      const qs = next.toString();
      router.replace(qs ? `/companies?${qs}` : "/companies", { scroll: false });
    }
  };

  const columns = useMemo<ColumnDef<CompanyDto, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Company",
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium text-text-primary">
                {row.original.name}
              </span>
              {row.original.deletedAt ? (
                <Badge variant="warning">Archived</Badge>
              ) : null}
            </div>
            <div className="truncate text-[11px] text-text-muted">
              {row.original.domain ?? "No domain"}
            </div>
          </div>
        ),
      },
      {
        id: "industry",
        header: "Industry",
        cell: ({ row }) => (
          <span className="text-text-secondary">
            {row.original.industry ?? "—"}
          </span>
        ),
      },
      {
        id: "revenue",
        header: "Annual Revenue",
        cell: ({ row }) => (
          <span className="font-medium text-text-primary tabular-nums whitespace-nowrap">
            {safeFormatMoney(
              row.original.annualRevenueCents,
              row.original.currency,
            )}
          </span>
        ),
      },
      {
        id: "contacts",
        header: "Contacts",
        cell: ({ row }) => (
          <span className="text-text-secondary tabular-nums">
            {row.original.contactCount}
          </span>
        ),
      },
      {
        id: "owner",
        header: "Owner",
        cell: ({ row }) => (
          <span className="text-text-secondary">
            {row.original.ownerName ?? "Unassigned"}
          </span>
        ),
      },
      {
        id: "updated",
        header: "Updated",
        cell: ({ row }) => (
          <span className="text-text-muted tabular-nums whitespace-nowrap">
            {formatDateShort(row.original.updatedAt)}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">
              Companies
            </h1>
            <Badge variant="neutral" className="tabular-nums">
              {displayCount}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-text-secondary">
            Manage accounts, revenue metadata, and linked contacts.
          </p>
        </div>

        {canWrite ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setCreateOpenLocal(true)}
            data-testid="new-company-button"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Company
          </Button>
        ) : null}
      </header>

      <CompanyKpiStrip
        summary={summaryQuery.data}
        loading={ws.isLoading || summaryQuery.isLoading}
      />

      {/* Filter bar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface p-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative min-w-0 flex-1 sm:min-w-52">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search companies"
            placeholder="Search by name or domain..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={`${INPUT_CLASS} pl-8`}
          />
        </div>

        <select
          aria-label="Filter by owner"
          value={ownerFilter}
          onChange={(e) => setOwnerFilter(e.target.value)}
          className={`${INPUT_CLASS} sm:w-44`}
        >
          <option value="">All owners</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>

        <input
          type="text"
          aria-label="Filter by external source"
          placeholder="External source..."
          value={externalSourceFilter}
          onChange={(e) => setExternalSourceFilter(e.target.value)}
          className={`${INPUT_CLASS} sm:w-40`}
        />

        {canDelete ? (
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2 text-xs text-text-secondary sm:min-h-9">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(e) => setIncludeDeleted(e.target.checked)}
              className="h-4 w-4 accent-accent-primary"
            />
            Show archived
          </label>
        ) : null}

        {hasActiveFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchInput("");
              setDebouncedQ("");
              setOwnerFilter("");
              setExternalSourceFilter("");
              setIncludeDeleted(false);
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </Button>
        ) : null}
      </div>

      {listQuery.error ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-xl border border-border-subtle bg-danger-bg p-4 text-xs text-danger-text"
        >
          {getDisplayErrorMessage(listQuery.error).message}
        </div>
      ) : (
        <ResponsiveDataView
          data={companies}
          columns={columns}
          getRowId={(row) => row.id}
          ariaLabel="Companies"
          selectedId={drawer.id}
          onRowSelect={(row) => drawer.openItem(row.id)}
          loading={ws.isLoading || listQuery.isLoading}
          fetching={listQuery.isPlaceholderData}
          tableTestId="companies-table"
          cardStackTestId="companies-card-stack"
          emptyState={
            <div className="space-y-2 py-4">
              <Building2
                className="mx-auto h-6 w-6 text-text-muted"
                aria-hidden="true"
              />
              {pagination.page > 1 ? (
                <>
                  <p className="text-sm font-medium text-text-primary">
                    No companies on page {pagination.page}
                  </p>
                  <p className="text-xs text-text-secondary">
                    The records on this page may have been archived or removed.
                  </p>
                  <div className="pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={pagination.goPrevious}
                    >
                      Previous page
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium text-text-primary">
                    No companies found
                  </p>
                  <p className="text-xs text-text-secondary">
                    {debouncedQ || ownerFilter || trimmedExternalSource
                      ? "Try adjusting your filters."
                      : "Create your first company to start tracking accounts."}
                  </p>
                </>
              )}
            </div>
          }
          renderCard={(company) => (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-text-primary">
                    {company.name}
                  </div>
                  <div className="truncate text-xs text-text-muted">
                    {company.domain ?? company.industry ?? "No domain"}
                  </div>
                </div>
                {company.deletedAt ? (
                  <Badge variant="warning">Archived</Badge>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <span className="font-semibold text-text-primary tabular-nums">
                  {safeFormatMoney(
                    company.annualRevenueCents,
                    company.currency,
                  )}
                </span>
                <span className="text-text-secondary tabular-nums">
                  {company.contactCount} contact
                  {company.contactCount === 1 ? "" : "s"}
                </span>
              </div>
            </div>
          )}
        />
      )}

      {!listQuery.error && (companies.length > 0 || pagination.page > 1) ? (
        <PaginationBar
          page={pagination.page}
          itemCount={companies.length}
          pageSize={pagination.limit}
          onPageSizeChange={pagination.setLimit}
          canPrevious={pagination.canPrevious}
          canNext={Boolean(nextCursor) && !listQuery.isPlaceholderData}
          onFirst={pagination.goFirst}
          onPrevious={pagination.goPrevious}
          onNext={() => pagination.goNext(nextCursor)}
          loading={
            ws.isLoading || listQuery.isLoading || listQuery.isPlaceholderData
          }
          totalCount={!hasActiveFilters ? totalCard?.value : undefined}
          testId="companies-pagination"
        />
      ) : null}

      <CreateCompanyDialog
        key={`create-${tenantId}-${defaultCurrency}-${createOpen ? "open" : "closed"}`}
        open={createOpen}
        onOpenChange={handleCreateOpenChange}
        tenantId={tenantId}
        defaultCurrency={defaultCurrency}
        members={members}
        canAssignOthers={canAssignOthers}
        customFieldDefs={customFieldDefs}
        onCreated={() => invalidateAll()}
      />

      <DetailDrawer
        open={drawer.open}
        onOpenChange={(open) => {
          if (!open) drawer.close();
        }}
        title={selectedCompany?.name ?? "Company Details"}
        description={
          selectedCompany?.domain ??
          selectedCompany?.industry ??
          "Account record"
        }
        headerBadge={
          selectedCompany?.deletedAt ? (
            <Badge variant="warning">Archived</Badge>
          ) : undefined
        }
        testId="company-detail-drawer"
        className="sm:max-w-[480px] md:max-w-[480px]"
      >
        {selectedDetailQuery.isLoading && !selectedCompany ? (
          <div className="space-y-3">
            <div className="h-10 animate-pulse rounded-lg bg-muted" />
            <div className="h-32 animate-pulse rounded-lg bg-muted" />
          </div>
        ) : !selectedCompany ? (
          <p className="text-xs text-text-secondary">
            Company not found or outside your access scope.
          </p>
        ) : (
          <CompanyDrawerEditor
            key={`${selectedCompany.id}-${selectedCompany.updatedAt}`}
            tenantId={tenantId}
            company={selectedCompany}
            defaultCurrency={defaultCurrency}
            members={members}
            canWrite={canWrite}
            canDelete={canDelete}
            canAssignOthers={canAssignOthers}
            canViewFinancialSync={canViewFinancialSync}
            canManageIntegration={canManageIntegration}
            hasFintechConnection={hasFintechConnection}
            customFieldDefs={customFieldDefs}
            onMutated={invalidateAll}
            onArchived={() => {
              invalidateAll();
              if (!includeDeleted) {
                drawer.close();
              }
            }}
          />
        )}
      </DetailDrawer>
    </div>
  );
}

export default function CompaniesPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1600px] space-y-4">
          <div className="h-8 w-40 animate-pulse rounded bg-muted" />
          <div className="h-24 animate-pulse rounded-xl bg-surface" />
        </div>
      }
    >
      <CompaniesPageContent />
    </Suspense>
  );
}
