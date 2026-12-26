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
  ArrowRightCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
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
  generateUuidV4,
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
import { DetailDrawer, useDrawerParam } from "@/components/shell/detail-drawer";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import {
  contactLifecycleStatusValues,
  leadStatusValues,
  type ContactLifecycleStatus,
  type LeadStatus,
} from "@/db/schema/enums";
import { parseMoneyInputToCents } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { CompanyDto, CompanyPageDto } from "@/modules/companies/dto";
import type { ContactPageDto } from "@/modules/contacts/dto";
import type { CustomFieldDefinitionDto } from "@/modules/custom-fields/dto";
import type {
  LeadConversionResultDto,
  LeadDto,
  LeadPageDto,
  LeadsSummaryDto,
} from "@/modules/leads/dto";
import type { PipelineDto } from "@/modules/pipelines/dto";

const EDITABLE_LEAD_STATUSES: readonly Exclude<LeadStatus, "converted">[] = [
  "new",
  "working",
  "qualified",
  "disqualified",
];

const INPUT_CLASS =
  "block min-h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary sm:min-h-9 sm:text-xs";

const MODAL_INPUT_CLASS =
  "block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary sm:h-8 sm:text-xs";

function leadStatusLabel(status: LeadStatus): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function leadStatusVariant(status: LeadStatus): BadgeVariant {
  switch (status) {
    case "converted":
      return "success";
    case "qualified":
      return "accent";
    case "working":
      return "warning";
    case "disqualified":
      return "danger";
    default:
      return "neutral";
  }
}

function fullName(l: { firstName: string; lastName: string }): string {
  return `${l.firstName} ${l.lastName}`.trim() || "Unnamed";
}

const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function normalizeEmailForLookup(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || !EMAIL_RE.test(trimmed)) return null;
  return trimmed;
}

const CONVERT_STEPS = [
  { step: 1, label: "Review Lead" },
  { step: 2, label: "Match Company & Contact" },
  { step: 3, label: "Optional Deal" },
  { step: 4, label: "Confirm & Convert" },
] as const;

type ConvertStep = 1 | 2 | 3 | 4;

function LeadsKpiStrip({
  summary,
  loading,
}: {
  summary: LeadsSummaryDto | undefined;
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
  if (cards.length === 0) return null;

  return (
    <section
      aria-label="Leads summary metrics"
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

function ConvertLeadDialog({
  open,
  onOpenChange,
  tenantId,
  lead,
  defaultCurrency,
  companies,
  pipelines,
  onConverted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  lead: LeadDto;
  defaultCurrency: string;
  companies: CompanyDto[];
  pipelines: PipelineDto[];
  onConverted: () => void;
}) {
  const { toast } = useToast();
  // Generated once per modal opening and reused across every retry.
  const [idempotencyKey] = useState<string>(() => generateUuidV4());
  const [step, setStep] = useState<ConvertStep>(1);

  const [companyMode, setCompanyMode] = useState<"create" | "existing" | "none">(
    lead.companyName ? "create" : companies.length > 0 ? "existing" : "none",
  );
  const [existingCompanyId, setExistingCompanyId] = useState("");
  const [companyName, setCompanyName] = useState(
    lead.companyName ?? `${fullName(lead)} Co`,
  );
  const [companyDomain, setCompanyDomain] = useState(lead.companyDomain ?? "");
  const [companyIndustry, setCompanyIndustry] = useState("");

  const [contactMode, setContactMode] = useState<"create" | "existing">("create");
  const [existingContactId, setExistingContactId] = useState("");
  const [firstName, setFirstName] = useState(lead.firstName);
  const [lastName, setLastName] = useState(lead.lastName);
  const [email, setEmail] = useState(lead.email ?? "");
  const [jobTitle, setJobTitle] = useState(lead.jobTitle ?? "");
  const [lifecycleStatus, setLifecycleStatus] =
    useState<ContactLifecycleStatus>("sql");

  const [createDeal, setCreateDeal] = useState(false);
  const defaultPipeline =
    pipelines.find((p) => p.isDefault) ?? pipelines[0] ?? null;
  const [pipelineId, setPipelineId] = useState("");
  const effectivePipelineId = pipelineId || defaultPipeline?.id || "";
  const activePipeline =
    pipelines.find((p) => p.id === effectivePipelineId) ?? defaultPipeline;
  const firstOpenStage =
    activePipeline?.stages.find((s) => !s.isWon && !s.isLost) ??
    activePipeline?.stages[0] ??
    null;
  const [stageId, setStageId] = useState("");
  const effectiveStageId = stageId || firstOpenStage?.id || "";
  const [dealTitle, setDealTitle] = useState(
    lead.companyName
      ? `${lead.companyName} Opportunity`
      : `${fullName(lead)} Opportunity`,
  );
  const [dealValue, setDealValue] = useState(
    formatCentsForInput(
      lead.estimatedValueCents,
      lead.currency || defaultCurrency,
    ),
  );
  const [dealCurrency, setDealCurrency] = useState(
    lead.currency || defaultCurrency,
  );
  const [expectedCloseDate, setExpectedCloseDate] = useState("");

  const [attempts, setAttempts] = useState(0);
  const [error, setError] = useState<ClientApiError | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [result, setResult] = useState<LeadConversionResultDto | null>(null);

  const lookupDomain = normalizeDomainForLookup(companyDomain);
  const lookupEmail = normalizeEmailForLookup(email);

  const companyMatchesQuery = useQuery({
    queryKey: ["lead-convert-company-match", tenantId, lookupDomain],
    enabled: Boolean(open && tenantId && lookupDomain),
    staleTime: 15_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<CompanyPageDto>>(
        `/api/workspaces/${tenantId}/companies?domain=${encodeURIComponent(lookupDomain!)}&limit=5`,
      );
      return res.data.items;
    },
  });

  const contactMatchesQuery = useQuery({
    queryKey: ["lead-convert-contact-match", tenantId, lookupEmail],
    enabled: Boolean(open && tenantId && lookupEmail),
    staleTime: 15_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<ContactPageDto>>(
        `/api/workspaces/${tenantId}/contacts?email=${encodeURIComponent(lookupEmail!)}&limit=5`,
      );
      return res.data.items;
    },
  });

  const companyMatches = companyMatchesQuery.data ?? [];
  const contactMatches = contactMatchesQuery.data ?? [];

  const currencies = useMemo(
    () => buildCurrencyOptions(lead.currency || defaultCurrency),
    [lead.currency, defaultCurrency],
  );

  const convertMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      fetchJson<ApiSuccess<LeadConversionResultDto>>(
        `/api/workspaces/${tenantId}/leads/${lead.id}/convert`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (res) => {
      setError(null);
      setLocalError(null);
      setResult(res.data);
      toast({
        title: `Converted "${fullName(lead)}"`,
        description: res.data.deal
          ? "Company, contact, and deal are ready."
          : "Lead converted successfully.",
        variant: "success",
      });
      onConverted();
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, getDisplayErrorMessage(err).message);
      setError(clientErr);
      toast({
        title: "Lead conversion failed",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handlePipelineChange = (nextPipelineId: string) => {
    setPipelineId(nextPipelineId);
    const pipeline = pipelines.find((p) => p.id === nextPipelineId);
    const stage =
      pipeline?.stages.find((s) => !s.isWon && !s.isLost) ??
      pipeline?.stages[0];
    setStageId(stage?.id ?? "");
  };

  const validateStep = (targetStep: ConvertStep): boolean => {
    setLocalError(null);
    if (targetStep === 2) {
      if (companyMode === "existing" && !existingCompanyId) {
        setLocalError("Select an existing company or switch company mode.");
        return false;
      }
      if (companyMode === "create" && !companyName.trim()) {
        setLocalError("Company name is required when creating a company.");
        return false;
      }
      if (contactMode === "existing" && !existingContactId) {
        setLocalError("Select a matching contact or create a new one.");
        return false;
      }
      if (contactMode === "create" && !firstName.trim()) {
        setLocalError("Contact first name is required.");
        return false;
      }
    }
    if (targetStep === 3 && createDeal && dealValue.trim()) {
      try {
        parseMoneyInputToCents(dealValue, dealCurrency);
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : "Invalid deal value.",
        );
        return false;
      }
    }
    return true;
  };

  const handleNext = () => {
    if (!validateStep(step)) return;
    setStep((prev) => (prev < 4 ? ((prev + 1) as ConvertStep) : prev));
  };

  const handleBack = () => {
    setLocalError(null);
    setStep((prev) => (prev > 1 ? ((prev - 1) as ConvertStep) : prev));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (step < 4) {
      handleNext();
      return;
    }
    if (convertMutation.isPending) return;
    if (!validateStep(2) || !validateStep(3)) return;

    const payload: Record<string, unknown> = {};

    if (companyMode === "existing") {
      payload.existingCompanyId = existingCompanyId;
      payload.createCompany = false;
    } else if (companyMode === "create") {
      payload.createCompany = true;
      const overrides: Record<string, unknown> = { name: companyName.trim() };
      const normDomain = emptyToNull(companyDomain);
      if (normDomain) overrides.domain = normDomain;
      const normIndustry = emptyToNull(companyIndustry);
      if (normIndustry) overrides.industry = normIndustry;
      payload.companyOverrides = overrides;
    } else {
      payload.createCompany = false;
    }

    if (contactMode === "existing" && existingContactId) {
      payload.existingContactId = existingContactId;
    } else {
      const contactOverrides: Record<string, unknown> = {
        firstName: firstName.trim() || lead.firstName,
        lastName: lastName.trim(),
        lifecycleStatus,
      };
      const normEmail = emptyToNull(email);
      if (normEmail) contactOverrides.email = normEmail;
      const normTitle = emptyToNull(jobTitle);
      if (normTitle) contactOverrides.jobTitle = normTitle;
      payload.contactOverrides = contactOverrides;
    }

    payload.createDeal = createDeal;
    if (createDeal) {
      let valueCents: number | undefined;
      if (dealValue.trim()) {
        valueCents = parseMoneyInputToCents(dealValue, dealCurrency);
      }
      const dealPayload: Record<string, unknown> = {
        currency: dealCurrency,
      };
      if (dealTitle.trim()) dealPayload.title = dealTitle.trim();
      if (effectivePipelineId) dealPayload.pipelineId = effectivePipelineId;
      if (effectiveStageId) dealPayload.stageId = effectiveStageId;
      if (valueCents !== undefined) dealPayload.valueCents = valueCents;
      if (expectedCloseDate.trim()) {
        dealPayload.expectedCloseDate = expectedCloseDate.trim();
      }
      payload.deal = dealPayload;
    }

    setAttempts((prev) => prev + 1);
    convertMutation.mutate(payload);
  };

  const selectedCompanyName =
    companyMode === "existing"
      ? (companyMatches.find((c) => c.id === existingCompanyId)?.name ??
        companies.find((c) => c.id === existingCompanyId)?.name ??
        "Selected company")
      : companyMode === "create"
        ? companyName.trim()
        : "Skipped";

  const selectedContactMatch = contactMatches.find(
    (c) => c.id === existingContactId,
  );
  const selectedStageName =
    activePipeline?.stages.find((s) => s.id === effectiveStageId)?.name ?? "—";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90vh] max-w-2xl overflow-y-auto"
        data-testid="convert-lead-dialog"
      >
        <DialogTitle>Convert Lead</DialogTitle>
        <DialogDescription className="mt-1">
          Guided conversion for {fullName(lead)} into a contact, optional
          company, and optional deal.
        </DialogDescription>

        {result ? (
          <div className="mt-4 space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-border-subtle bg-success-bg p-3.5 text-xs text-success-text">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold">Lead converted successfully.</p>
                <p className="mt-0.5 opacity-90">
                  {result.reusedContact
                    ? "Linked to existing contact."
                    : "Created new contact."}
                  {result.company
                    ? result.reusedCompany
                      ? " Linked to existing company."
                      : " Created new company."
                    : ""}
                  {result.deal ? " Created new deal." : ""}
                </p>
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-border-subtle bg-muted p-3 text-xs">
              {result.company ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-text-secondary">
                    Company:{" "}
                    <strong className="text-text-primary">
                      {result.company.name}
                    </strong>
                  </span>
                  <Link
                    href={`/companies?id=${encodeURIComponent(result.company.id)}`}
                    className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline"
                  >
                    Open
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <span className="text-text-secondary">
                  Contact:{" "}
                  <strong className="text-text-primary">
                    {fullName(result.contact)}
                  </strong>
                </span>
                <Link
                  href={`/contacts?id=${encodeURIComponent(result.contact.id)}`}
                  className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline"
                >
                  Open
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </Link>
              </div>
              {result.deal ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-text-secondary">
                    Deal:{" "}
                    <strong className="text-text-primary">
                      {result.deal.title}
                    </strong>
                  </span>
                  <Link
                    href={`/deals?id=${encodeURIComponent(result.deal.id)}`}
                    className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline"
                  >
                    Open
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </div>
              ) : null}
            </div>

            <div className="flex justify-end">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-5">
            {/* Step indicator */}
            <ol
              aria-label="Conversion steps"
              className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
            >
              {CONVERT_STEPS.map((item) => {
                const active = item.step === step;
                const completed = item.step < step;
                return (
                  <li key={item.step}>
                    <button
                      type="button"
                      onClick={() => {
                        if (item.step < step) {
                          setLocalError(null);
                          setStep(item.step);
                        } else if (item.step === step + 1) {
                          handleNext();
                        }
                      }}
                      disabled={item.step > step + 1}
                      aria-current={active ? "step" : undefined}
                      className={cn(
                        "aa-tab flex w-full cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-2 text-left text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                        active
                          ? "border-accent-primary bg-accent-subtle text-accent-text"
                          : completed
                            ? "border-border-subtle bg-success-bg text-success-text"
                            : "border-border-subtle bg-muted text-text-muted",
                      )}
                    >
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-semibold tabular-nums">
                        {item.step}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ol>

            {error || localError ? (
              <div
                role="alert"
                className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
              >
                <p className="font-medium">{localError ?? error?.message}</p>
                {error?.correlationId ? (
                  <p className="mt-0.5 font-mono text-[10px] opacity-80 tabular-nums">
                    Ref: {error.correlationId}
                  </p>
                ) : null}
                {attempts > 0 && error ? (
                  <p className="mt-1 text-[10px] opacity-90">
                    Retrying safely reuses the same idempotency key.
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Step 1: Review Lead */}
            <div key={step} className="aa-panel-enter">
            {step === 1 ? (
              <div className="space-y-4">
                <dl className="grid grid-cols-1 gap-3 rounded-lg border border-border-subtle bg-muted p-4 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-[11px] text-text-muted">Lead name</dt>
                    <dd className="mt-0.5 font-semibold text-text-primary">
                      {fullName(lead)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-text-muted">Status</dt>
                    <dd className="mt-0.5">
                      <Badge variant={leadStatusVariant(lead.status)}>
                        {leadStatusLabel(lead.status)}
                      </Badge>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-text-muted">Email</dt>
                    <dd className="mt-0.5 text-text-primary">
                      {lead.email ? (
                        <a
                          href={`mailto:${lead.email}`}
                          className="text-accent-text hover:underline"
                        >
                          {lead.email}
                        </a>
                      ) : (
                        "—"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-text-muted">Phone</dt>
                    <dd className="mt-0.5 text-text-primary">
                      {lead.phone ? (
                        <a
                          href={`tel:${lead.phone}`}
                          className="text-accent-text hover:underline"
                        >
                          {lead.phone}
                        </a>
                      ) : (
                        "—"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-text-muted">Company</dt>
                    <dd className="mt-0.5 text-text-primary">
                      {lead.companyName ?? "—"}
                      {lead.companyDomain ? ` (${lead.companyDomain})` : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-text-muted">Job title</dt>
                    <dd className="mt-0.5 text-text-primary">
                      {lead.jobTitle ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-text-muted">Source</dt>
                    <dd className="mt-0.5 text-text-primary">
                      {lead.source ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-text-muted">Est. value</dt>
                    <dd className="mt-0.5 font-semibold text-text-primary tabular-nums">
                      {safeFormatMoney(lead.estimatedValueCents, lead.currency)}
                    </dd>
                  </div>
                </dl>
                <p className="text-xs text-text-secondary">
                  Next, we will check your workspace for matching companies (by
                  domain) and contacts (by email) to prevent duplicates.
                </p>
              </div>
            ) : null}

            {/* Step 2: Match Company & Contact */}
            {step === 2 ? (
              <div className="space-y-5">
                <fieldset className="space-y-3">
                  <legend className="text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                    Company
                  </legend>

                  {companyMatches.length > 0 ? (
                    <div
                      role="status"
                      className="space-y-2 rounded-lg border border-border-subtle bg-warning-bg p-3 text-xs text-warning-text"
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        {companyMatches.length} matching compan
                        {companyMatches.length === 1 ? "y" : "ies"} found for{" "}
                        {lookupDomain}
                      </div>
                      <div className="space-y-1.5">
                        {companyMatches.map((match) => (
                          <div
                            key={match.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-text-primary"
                          >
                            <span className="truncate font-medium">
                              {match.name}
                              {match.domain ? ` (${match.domain})` : ""}
                            </span>
                            <Button
                              type="button"
                              variant={
                                companyMode === "existing" &&
                                existingCompanyId === match.id
                                  ? "primary"
                                  : "secondary"
                              }
                              size="sm"
                              onClick={() => {
                                setCompanyMode("existing");
                                setExistingCompanyId(match.id);
                              }}
                            >
                              {companyMode === "existing" &&
                              existingCompanyId === match.id
                                ? "Linked"
                                : "Use match"}
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-1.5">
                    {(["create", "existing", "none"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={companyMode === mode}
                        onClick={() => setCompanyMode(mode)}
                        className={
                          companyMode === mode
                            ? "aa-chip min-h-10 cursor-pointer rounded-lg border border-accent-primary bg-accent-subtle px-3 text-xs font-medium text-accent-text sm:min-h-8"
                            : "aa-chip min-h-10 cursor-pointer rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-secondary hover:text-text-primary sm:min-h-8"
                        }
                      >
                        {mode === "create"
                          ? "Create new"
                          : mode === "existing"
                            ? "Link existing"
                            : "Skip company"}
                      </button>
                    ))}
                  </div>

                  {companyMode === "create" ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1 sm:col-span-2">
                        <label
                          htmlFor="convert-company-name"
                          className="block text-xs font-medium text-text-primary"
                        >
                          Company name
                        </label>
                        <input
                          id="convert-company-name"
                          type="text"
                          value={companyName}
                          onChange={(e) => setCompanyName(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="convert-company-domain"
                          className="block text-xs font-medium text-text-primary"
                        >
                          Domain
                        </label>
                        <input
                          id="convert-company-domain"
                          type="text"
                          placeholder="acme.com"
                          value={companyDomain}
                          onChange={(e) => setCompanyDomain(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="convert-company-industry"
                          className="block text-xs font-medium text-text-primary"
                        >
                          Industry
                        </label>
                        <input
                          id="convert-company-industry"
                          type="text"
                          value={companyIndustry}
                          onChange={(e) => setCompanyIndustry(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                    </div>
                  ) : null}

                  {companyMode === "existing" ? (
                    <select
                      aria-label="Existing company"
                      value={existingCompanyId}
                      onChange={(e) => setExistingCompanyId(e.target.value)}
                      className={INPUT_CLASS}
                    >
                      <option value="">Select company...</option>
                      {[
                        ...companyMatches,
                        ...companies.filter(
                          (c) => !companyMatches.some((m) => m.id === c.id),
                        ),
                      ].map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.domain ? ` (${c.domain})` : ""}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </fieldset>

                <fieldset className="space-y-3 border-t border-border-subtle pt-4">
                  <legend className="text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
                    Contact
                  </legend>

                  {contactMatches.length > 0 ? (
                    <div
                      role="status"
                      className="space-y-2 rounded-lg border border-border-subtle bg-warning-bg p-3 text-xs text-warning-text"
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle
                          className="h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        {contactMatches.length} matching contact
                        {contactMatches.length === 1 ? "" : "s"} found for{" "}
                        {lookupEmail}
                      </div>
                      <div className="space-y-1.5">
                        {contactMatches.map((match) => (
                          <div
                            key={match.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-text-primary"
                          >
                            <div className="min-w-0 truncate">
                              <span className="font-medium">
                                {fullName(match)}
                              </span>
                              {match.email ? (
                                <span className="ml-1.5 text-text-muted">
                                  {match.email}
                                </span>
                              ) : null}
                            </div>
                            <Button
                              type="button"
                              variant={
                                contactMode === "existing" &&
                                existingContactId === match.id
                                  ? "primary"
                                  : "secondary"
                              }
                              size="sm"
                              onClick={() => {
                                setContactMode("existing");
                                setExistingContactId(match.id);
                              }}
                            >
                              {contactMode === "existing" &&
                              existingContactId === match.id
                                ? "Linked"
                                : "Use match"}
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-1.5">
                    {(["create", "existing"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={contactMode === mode}
                        disabled={
                          mode === "existing" && contactMatches.length === 0
                        }
                        onClick={() => {
                          setContactMode(mode);
                          if (
                            mode === "existing" &&
                            !existingContactId &&
                            contactMatches[0]
                          ) {
                            setExistingContactId(contactMatches[0].id);
                          }
                        }}
                        className={
                          contactMode === mode
                            ? "aa-chip min-h-10 cursor-pointer rounded-lg border border-accent-primary bg-accent-subtle px-3 text-xs font-medium text-accent-text disabled:opacity-50 sm:min-h-8"
                            : "aa-chip min-h-10 cursor-pointer rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-50 sm:min-h-8"
                        }
                      >
                        {mode === "create"
                          ? "Create new contact"
                          : `Link existing (${contactMatches.length})`}
                      </button>
                    ))}
                  </div>

                  {contactMode === "create" ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor="convert-contact-first"
                          className="block text-xs font-medium text-text-primary"
                        >
                          First name
                        </label>
                        <input
                          id="convert-contact-first"
                          type="text"
                          required
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="convert-contact-last"
                          className="block text-xs font-medium text-text-primary"
                        >
                          Last name
                        </label>
                        <input
                          id="convert-contact-last"
                          type="text"
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="convert-contact-email"
                          className="block text-xs font-medium text-text-primary"
                        >
                          Email
                        </label>
                        <input
                          id="convert-contact-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="convert-contact-lifecycle"
                          className="block text-xs font-medium text-text-primary"
                        >
                          Lifecycle
                        </label>
                        <select
                          id="convert-contact-lifecycle"
                          value={lifecycleStatus}
                          onChange={(e) =>
                            setLifecycleStatus(
                              e.target.value as ContactLifecycleStatus,
                            )
                          }
                          className={INPUT_CLASS}
                        >
                          {contactLifecycleStatusValues.map((s) => (
                            <option key={s} value={s}>
                              {s === "mql" || s === "sql"
                                ? s.toUpperCase()
                                : s.charAt(0).toUpperCase() + s.slice(1)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <label
                          htmlFor="convert-contact-title"
                          className="block text-xs font-medium text-text-primary"
                        >
                          Job title
                        </label>
                        <input
                          id="convert-contact-title"
                          type="text"
                          value={jobTitle}
                          onChange={(e) => setJobTitle(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                    </div>
                  ) : null}
                </fieldset>
              </div>
            ) : null}

            {/* Step 3: Optional Deal */}
            {step === 3 ? (
              <fieldset className="space-y-3">
                <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg border border-border-subtle bg-muted px-3 sm:min-h-9">
                  <span className="text-xs font-semibold text-text-primary">
                    Create Deal upon conversion
                  </span>
                  <input
                    type="checkbox"
                    checked={createDeal}
                    onChange={(e) => setCreateDeal(e.target.checked)}
                    className="h-4 w-4 accent-accent-primary"
                  />
                </label>

                {createDeal ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1 sm:col-span-2">
                      <label
                        htmlFor="convert-deal-title"
                        className="block text-xs font-medium text-text-primary"
                      >
                        Deal title
                      </label>
                      <input
                        id="convert-deal-title"
                        type="text"
                        value={dealTitle}
                        onChange={(e) => setDealTitle(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>

                    {pipelines.length > 0 ? (
                      <>
                        <div className="space-y-1">
                          <label
                            htmlFor="convert-deal-pipeline"
                            className="block text-xs font-medium text-text-primary"
                          >
                            Pipeline
                          </label>
                          <select
                            id="convert-deal-pipeline"
                            value={effectivePipelineId}
                            onChange={(e) =>
                              handlePipelineChange(e.target.value)
                            }
                            className={INPUT_CLASS}
                          >
                            {pipelines.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor="convert-deal-stage"
                            className="block text-xs font-medium text-text-primary"
                          >
                            Initial stage
                          </label>
                          <select
                            id="convert-deal-stage"
                            value={effectiveStageId}
                            onChange={(e) => setStageId(e.target.value)}
                            className={INPUT_CLASS}
                          >
                            {(activePipeline?.stages ?? []).map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </>
                    ) : null}

                    <div className="space-y-1">
                      <label
                        htmlFor="convert-deal-value"
                        className="block text-xs font-medium text-text-primary"
                      >
                        Deal value
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="convert-deal-value"
                          type="text"
                          inputMode="decimal"
                          placeholder="0.00"
                          value={dealValue}
                          onChange={(e) => setDealValue(e.target.value)}
                          className={`${INPUT_CLASS} flex-1 tabular-nums`}
                        />
                        <select
                          aria-label="Deal currency"
                          value={dealCurrency}
                          onChange={(e) => setDealCurrency(e.target.value)}
                          className={`${INPUT_CLASS} w-20 font-mono uppercase`}
                        >
                          {currencies.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="convert-deal-close"
                        className="block text-xs font-medium text-text-primary"
                      >
                        Expected close date
                      </label>
                      <input
                        id="convert-deal-close"
                        type="date"
                        value={expectedCloseDate}
                        onChange={(e) => setExpectedCloseDate(e.target.value)}
                        className={`${INPUT_CLASS} tabular-nums`}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-text-secondary">
                    No deal will be created right now. You can add one later
                    from the Deals pipeline.
                  </p>
                )}
              </fieldset>
            ) : null}

            {/* Step 4: Confirm & Convert */}
            {step === 4 ? (
              <div className="space-y-3">
                <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-muted text-xs">
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <span className="text-text-muted">Company</span>
                    <span className="font-medium text-text-primary">
                      {companyMode === "existing"
                        ? `Link existing: ${selectedCompanyName}`
                        : companyMode === "create"
                          ? `Create: ${selectedCompanyName}`
                          : "Skip"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <span className="text-text-muted">Contact</span>
                    <span className="font-medium text-text-primary">
                      {contactMode === "existing" && selectedContactMatch
                        ? `Link existing: ${fullName(selectedContactMatch)}`
                        : `Create: ${firstName.trim()} ${lastName.trim()}`.trim()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <span className="text-text-muted">Deal</span>
                    <span className="font-medium text-text-primary tabular-nums">
                      {createDeal
                        ? `Create "${dealTitle.trim()}" (${selectedStageName}${dealValue.trim() ? `, ${dealCurrency} ${dealValue.trim()}` : ""})`
                        : "None"}
                    </span>
                  </div>
                </div>
                <p className="font-mono text-[10px] text-text-muted tabular-nums">
                  Idempotency Key: {idempotencyKey}
                </p>
              </div>
            ) : null}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                {step > 1 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleBack}
                    disabled={convertMutation.isPending}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Back
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenChange(false)}
                    disabled={convertMutation.isPending}
                  >
                    Cancel
                  </Button>
                )}
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                {step < 4 ? (
                  <Button
                    key={`convert-next-${step}`}
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={handleNext}
                    data-testid={`convert-step-next-${step}`}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                ) : (
                  <Button
                    key="convert-submit"
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={convertMutation.isPending}
                    data-testid="confirm-convert-lead"
                  >
                    {convertMutation.isPending
                      ? "Converting..."
                      : attempts > 0 && error
                        ? "Retry conversion"
                        : "Confirm & Convert"}
                  </Button>
                )}
              </div>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateLeadDialog({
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
  onCreated: () => void;
}) {
  const { toast } = useToast();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [companyDomain, setCompanyDomain] = useState("");
  const [debouncedEmail, setDebouncedEmail] = useState<string | null>(null);
  const [debouncedDomain, setDebouncedDomain] = useState<string | null>(null);
  const [jobTitle, setJobTitle] = useState("");
  const [source, setSource] = useState("");
  const [estimatedValue, setEstimatedValue] = useState("");
  const [currency, setCurrency] = useState(defaultCurrency);
  const [status, setStatus] = useState<Exclude<LeadStatus, "converted">>("new");
  const [ownerUserId, setOwnerUserId] = useState("");
  const [cfDraft, setCfDraft] = useState<CustomFieldDraft>(() =>
    buildInitialCustomFieldsDraft(customFieldDefs, {}, defaultCurrency),
  );
  const [error, setError] = useState<ClientApiError | null>(null);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedEmail(normalizeEmailForLookup(email));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [email]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedDomain(normalizeDomainForLookup(companyDomain));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [companyDomain]);

  const dupContactQuery = useQuery({
    queryKey: ["lead-dup-contact", tenantId, debouncedEmail],
    enabled: Boolean(open && tenantId && debouncedEmail),
    staleTime: 15_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<ContactPageDto>>(
        `/api/workspaces/${tenantId}/contacts?email=${encodeURIComponent(debouncedEmail!)}&limit=3`,
      );
      return res.data.items;
    },
  });

  const dupCompanyQuery = useQuery({
    queryKey: ["lead-dup-company", tenantId, debouncedDomain],
    enabled: Boolean(open && tenantId && debouncedDomain),
    staleTime: 15_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<CompanyPageDto>>(
        `/api/workspaces/${tenantId}/companies?domain=${encodeURIComponent(debouncedDomain!)}&limit=3`,
      );
      return res.data.items;
    },
  });

  const dupContacts = dupContactQuery.data ?? [];
  const dupCompanies = dupCompanyQuery.data ?? [];

  const currencies = useMemo(
    () => buildCurrencyOptions(defaultCurrency),
    [defaultCurrency],
  );

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      fetchJson<ApiSuccess<LeadDto>>(`/api/workspaces/${tenantId}/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setError(null);
      setLocalErrors({});
      toast({
        title: `Created lead "${fullName(res.data)}"`,
        variant: "success",
      });
      onCreated();
      onOpenChange(false);
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, getDisplayErrorMessage(err).message);
      setError(clientErr);
      toast({
        title: "Failed to create lead",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createMutation.isPending) return;

    const nextLocal: Record<string, string> = {};
    if (!firstName.trim()) nextLocal.firstName = "First name is required";

    let parsedValueCents: number | undefined;
    if (estimatedValue.trim()) {
      try {
        parsedValueCents = parseMoneyInputToCents(estimatedValue, currency);
      } catch (err) {
        nextLocal.estimatedValue =
          err instanceof Error ? err.message : "Invalid value";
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
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      status,
      currency,
    };
    const normEmail = emptyToNull(email);
    if (normEmail) payload.email = normEmail;
    const normPhone = emptyToNull(phone);
    if (normPhone) payload.phone = normPhone;
    const normCoName = emptyToNull(companyName);
    if (normCoName) payload.companyName = normCoName;
    const normCoDomain = emptyToNull(companyDomain);
    if (normCoDomain) payload.companyDomain = normCoDomain;
    const normTitle = emptyToNull(jobTitle);
    if (normTitle) payload.jobTitle = normTitle;
    const normSource = emptyToNull(source);
    if (normSource) payload.source = normSource;
    if (parsedValueCents !== undefined) {
      payload.estimatedValueCents = parsedValueCents;
    }
    if (canAssignOthers && ownerUserId) payload.ownerUserId = ownerUserId;
    if (Object.keys(cfResult.payload).length > 0) {
      payload.customFields = cfResult.payload;
    }

    createMutation.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-[540px] overflow-y-auto p-4 sm:p-5">
        <DialogTitle>New Lead</DialogTitle>
        <DialogDescription className="mt-0.5 text-xs">
          Capture an inbound or outbound prospect for qualification.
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

          {dupContacts.length > 0 || dupCompanies.length > 0 ? (
            <div
              role="status"
              data-testid="lead-duplicate-warning"
              className="space-y-1.5 rounded-lg border border-border-subtle bg-warning-bg px-3 py-2 text-xs text-warning-text"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Possible existing match
              </div>
              {dupContacts.length > 0 ? (
                <p>
                  Existing contact{dupContacts.length === 1 ? "" : "s"} for{" "}
                  <span className="font-mono">{debouncedEmail}</span>:{" "}
                  {dupContacts.map((c, idx) => (
                    <span key={c.id}>
                      {idx > 0 ? ", " : ""}
                      <Link
                        href={`/contacts?id=${encodeURIComponent(c.id)}`}
                        className="font-medium underline"
                      >
                        {fullName(c)}
                      </Link>
                    </span>
                  ))}
                </p>
              ) : null}
              {dupCompanies.length > 0 ? (
                <p>
                  Existing compan{dupCompanies.length === 1 ? "y" : "ies"} for{" "}
                  <span className="font-mono">{debouncedDomain}</span>:{" "}
                  {dupCompanies.map((c, idx) => (
                    <span key={c.id}>
                      {idx > 0 ? ", " : ""}
                      <Link
                        href={`/companies?id=${encodeURIComponent(c.id)}`}
                        className="font-medium underline"
                      >
                        {c.name}
                      </Link>
                    </span>
                  ))}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="new-lead-first"
                className="block text-xs font-medium text-text-primary"
              >
                First name <span className="text-danger-text">*</span>
              </label>
              <input
                id="new-lead-first"
                type="text"
                required
                autoFocus
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-last"
                className="block text-xs font-medium text-text-primary"
              >
                Last name
              </label>
              <input
                id="new-lead-last"
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-email"
                className="block text-xs font-medium text-text-primary"
              >
                Email
              </label>
              <input
                id="new-lead-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-phone"
                className="block text-xs font-medium text-text-primary"
              >
                Phone
              </label>
              <input
                id="new-lead-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-company"
                className="block text-xs font-medium text-text-primary"
              >
                Company name
              </label>
              <input
                id="new-lead-company"
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-domain"
                className="block text-xs font-medium text-text-primary"
              >
                Company domain
              </label>
              <input
                id="new-lead-domain"
                type="text"
                placeholder="acme.com"
                value={companyDomain}
                onChange={(e) => setCompanyDomain(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-title"
                className="block text-xs font-medium text-text-primary"
              >
                Job title
              </label>
              <input
                id="new-lead-title"
                type="text"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-source"
                className="block text-xs font-medium text-text-primary"
              >
                Source
              </label>
              <input
                id="new-lead-source"
                type="text"
                placeholder="Inbound, Referral..."
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-status"
                className="block text-xs font-medium text-text-primary"
              >
                Status
              </label>
              <select
                id="new-lead-status"
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as Exclude<LeadStatus, "converted">)
                }
                className={MODAL_INPUT_CLASS}
              >
                {EDITABLE_LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {leadStatusLabel(s)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-lead-value"
                className="block text-xs font-medium text-text-primary"
              >
                Est. value
              </label>
              <div className="flex gap-2">
                <input
                  id="new-lead-value"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={estimatedValue}
                  onChange={(e) => setEstimatedValue(e.target.value)}
                  className={`${MODAL_INPUT_CLASS} flex-1 tabular-nums`}
                />
                <select
                  aria-label="Currency"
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
              {localErrors.estimatedValue ? (
                <p className="text-[11px] text-danger-text">
                  {localErrors.estimatedValue}
                </p>
              ) : null}
            </div>

            {canAssignOthers ? (
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="new-lead-owner"
                  className="block text-xs font-medium text-text-primary"
                >
                  Owner
                </label>
                <select
                  id="new-lead-owner"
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
            idPrefix="new-lead-cf"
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
              {createMutation.isPending ? "Creating..." : "Create lead"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LeadDrawerEditor({
  tenantId,
  lead,
  defaultCurrency,
  members,
  canWrite,
  canDelete,
  canAssignOthers,
  customFieldDefs,
  onMutated,
  onArchived,
  onOpenConvert,
}: {
  tenantId: string;
  lead: LeadDto;
  defaultCurrency: string;
  members: WorkspaceMemberOption[];
  canWrite: boolean;
  canDelete: boolean;
  canAssignOthers: boolean;
  customFieldDefs: CustomFieldDefinitionDto[];
  onMutated: () => void;
  onArchived?: () => void;
  onOpenConvert: () => void;
}) {
  const { toast } = useToast();
  const isDeleted = Boolean(lead.deletedAt);
  const isConverted = lead.status === "converted";
  const editable = canWrite && !isDeleted && !isConverted;

  const [firstName, setFirstName] = useState(lead.firstName);
  const [lastName, setLastName] = useState(lead.lastName);
  const [email, setEmail] = useState(lead.email ?? "");
  const [phone, setPhone] = useState(lead.phone ?? "");
  const [companyName, setCompanyName] = useState(lead.companyName ?? "");
  const [companyDomain, setCompanyDomain] = useState(lead.companyDomain ?? "");
  const [jobTitle, setJobTitle] = useState(lead.jobTitle ?? "");
  const [source, setSource] = useState(lead.source ?? "");
  const [estimatedValue, setEstimatedValue] = useState(
    formatCentsForInput(lead.estimatedValueCents, lead.currency),
  );
  const [currency, setCurrency] = useState(lead.currency);
  const [status, setStatus] = useState<Exclude<LeadStatus, "converted">>(
    lead.status === "converted" ? "qualified" : lead.status,
  );
  const [disqualifiedReason, setDisqualifiedReason] = useState(
    lead.disqualifiedReason ?? "",
  );
  const [ownerUserId, setOwnerUserId] = useState(lead.ownerUserId ?? "");
  const [cfDraft, setCfDraft] = useState<CustomFieldDraft>(() =>
    buildInitialCustomFieldsDraft(
      customFieldDefs,
      lead.customFields,
      lead.currency || defaultCurrency,
    ),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ClientApiError | null>(null);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  const currencies = useMemo(
    () => buildCurrencyOptions(lead.currency || defaultCurrency),
    [lead.currency, defaultCurrency],
  );

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      fetchJson<ApiSuccess<LeadDto>>(
        `/api/workspaces/${tenantId}/leads/${lead.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => {
      setError(null);
      setLocalErrors({});
      setNotice("Lead updated.");
      toast({
        title: `Updated "${firstName.trim() || fullName(lead)}"`,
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
        title: "Failed to update lead",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<{ deleted: boolean }>>(
        `/api/workspaces/${tenantId}/leads/${lead.id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setConfirmDelete(false);
      setNotice("Lead archived.");
      toast({
        title: `Archived "${fullName(lead)}"`,
        variant: "success",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              await fetchJson(
                `/api/workspaces/${tenantId}/leads/${lead.id}/restore`,
                { method: "POST" },
              );
              onMutated();
              toast({
                title: `Restored "${fullName(lead)}"`,
                variant: "success",
              });
            } catch (err) {
              toast({
                title: "Could not restore lead",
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
      setError(clientErr);
      toast({
        title: "Failed to archive lead",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<LeadDto>>(
        `/api/workspaces/${tenantId}/leads/${lead.id}/restore`,
        { method: "POST" },
      ),
    onSuccess: () => {
      setNotice("Lead restored.");
      toast({
        title: `Restored "${fullName(lead)}"`,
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
        title: "Failed to restore lead",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editable || updateMutation.isPending) return;

    const nextLocal: Record<string, string> = {};
    if (!firstName.trim()) nextLocal.firstName = "First name is required";

    let parsedValueCents: number | null = null;
    if (estimatedValue.trim()) {
      try {
        parsedValueCents = parseMoneyInputToCents(estimatedValue, currency);
      } catch (err) {
        nextLocal.estimatedValue =
          err instanceof Error ? err.message : "Invalid value";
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
      status,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: emptyToNull(email),
      phone: emptyToNull(phone),
      companyName: emptyToNull(companyName),
      companyDomain: emptyToNull(companyDomain),
      jobTitle: emptyToNull(jobTitle),
      source: emptyToNull(source),
      estimatedValueCents: parsedValueCents,
      currency,
      disqualifiedReason:
        status === "disqualified" ? emptyToNull(disqualifiedReason) : null,
    };
    if (canAssignOthers) patch.ownerUserId = ownerUserId || null;
    if (customFieldDefs.length > 0) patch.customFields = cfResult.payload;

    updateMutation.mutate(patch);
  };

  return (
    <div className="space-y-5">
      {isConverted ? (
        <div className="space-y-2 rounded-lg border border-border-subtle bg-success-bg p-3 text-xs text-success-text">
          <p className="font-semibold">
            Converted on {formatDateShort(lead.convertedAt)}
          </p>
          <div className="flex flex-wrap gap-3">
            {lead.convertedCompanyId ? (
              <Link
                href={`/companies?id=${encodeURIComponent(lead.convertedCompanyId)}`}
                className="inline-flex items-center gap-1 font-medium underline"
              >
                Company
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </Link>
            ) : null}
            {lead.convertedContactId ? (
              <Link
                href={`/contacts?id=${encodeURIComponent(lead.convertedContactId)}`}
                className="inline-flex items-center gap-1 font-medium underline"
              >
                Contact
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </Link>
            ) : null}
            {lead.convertedDealId ? (
              <Link
                href={`/deals?id=${encodeURIComponent(lead.convertedDealId)}`}
                className="inline-flex items-center gap-1 font-medium underline"
              >
                Deal
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </div>
      ) : editable ? (
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={onOpenConvert}
          className="w-full"
          data-testid="open-convert-lead"
        >
          <ArrowRightCircle className="h-4 w-4" aria-hidden="true" />
          Convert Lead
        </Button>
      ) : null}

      {isDeleted ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-warning-bg px-3 py-2 text-xs text-warning-text">
          <span>Archived on {formatDateShort(lead.deletedAt)}.</span>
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

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-first"
              className="block text-xs font-medium text-text-primary"
            >
              First name
            </label>
            <input
              id="edit-lead-first"
              type="text"
              required
              disabled={!editable || updateMutation.isPending}
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-last"
              className="block text-xs font-medium text-text-primary"
            >
              Last name
            </label>
            <input
              id="edit-lead-last"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-status"
              className="block text-xs font-medium text-text-primary"
            >
              Status
            </label>
            <select
              id="edit-lead-status"
              disabled={!editable || updateMutation.isPending}
              value={isConverted ? "converted" : status}
              onChange={(e) =>
                setStatus(e.target.value as Exclude<LeadStatus, "converted">)
              }
              className={INPUT_CLASS}
            >
              {isConverted ? (
                <option value="converted">Converted</option>
              ) : null}
              {EDITABLE_LEAD_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {leadStatusLabel(s)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-source"
              className="block text-xs font-medium text-text-primary"
            >
              Source
            </label>
            <input
              id="edit-lead-source"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          {!isConverted && status === "disqualified" ? (
            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="edit-lead-reason"
                className="block text-xs font-medium text-text-primary"
              >
                Disqualification reason
              </label>
              <input
                id="edit-lead-reason"
                type="text"
                disabled={!editable || updateMutation.isPending}
                value={disqualifiedReason}
                onChange={(e) => setDisqualifiedReason(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-email"
              className="block text-xs font-medium text-text-primary"
            >
              Email
            </label>
            <input
              id="edit-lead-email"
              type="email"
              disabled={!editable || updateMutation.isPending}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-phone"
              className="block text-xs font-medium text-text-primary"
            >
              Phone
            </label>
            <input
              id="edit-lead-phone"
              type="tel"
              disabled={!editable || updateMutation.isPending}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-company"
              className="block text-xs font-medium text-text-primary"
            >
              Company name
            </label>
            <input
              id="edit-lead-company"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-domain"
              className="block text-xs font-medium text-text-primary"
            >
              Company domain
            </label>
            <input
              id="edit-lead-domain"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={companyDomain}
              onChange={(e) => setCompanyDomain(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-title"
              className="block text-xs font-medium text-text-primary"
            >
              Job title
            </label>
            <input
              id="edit-lead-title"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-lead-value"
              className="block text-xs font-medium text-text-primary"
            >
              Est. value
            </label>
            <div className="flex gap-2">
              <input
                id="edit-lead-value"
                type="text"
                inputMode="decimal"
                disabled={!editable || updateMutation.isPending}
                value={estimatedValue}
                onChange={(e) => setEstimatedValue(e.target.value)}
                className={`${INPUT_CLASS} flex-1 tabular-nums`}
              />
              <select
                aria-label="Currency"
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
            {localErrors.estimatedValue ? (
              <p className="text-[11px] text-danger-text">
                {localErrors.estimatedValue}
              </p>
            ) : null}
          </div>

          {canAssignOthers ? (
            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="edit-lead-owner"
                className="block text-xs font-medium text-text-primary"
              >
                Owner
              </label>
              <select
                id="edit-lead-owner"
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

        <CustomFieldsForm
          definitions={customFieldDefs}
          draft={cfDraft}
          onChange={setCfDraft}
          defaultCurrency={currency || defaultCurrency}
          disabled={!editable || updateMutation.isPending}
          fieldErrors={{ ...error?.fieldErrors, ...localErrors }}
          idPrefix="edit-lead-cf"
        />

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

      <ActivityTimeline
        tenantId={tenantId}
        parentType="leadId"
        parentId={lead.id}
        canWrite={editable}
      />

      {canDelete && !isDeleted ? (
        <div className="border-t border-border-subtle pt-4">
          {confirmDelete ? (
            <div className="space-y-2.5 rounded-lg border border-border-subtle bg-danger-bg p-3">
              <p className="text-xs font-medium text-danger-text">
                Archive {fullName(lead)}? You can restore it later.
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate()}
                >
                  {deleteMutation.isPending ? "Archiving..." : "Confirm archive"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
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
              Archive lead
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function LeadsPageContent() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const drawer = useDrawerParam("id");
  const ws = useActiveWorkspace();
  const { tenantId, defaultCurrency, canWrite, canDelete, canAssignOthers } = ws;

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<LeadStatus | "">("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [createOpenLocal, setCreateOpenLocal] = useState(false);
  const createOpen =
    createOpenLocal || (searchParams.get("new") === "1" && canWrite);
  const [convertOpen, setConvertOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const trimmedSource = sourceFilter.trim();
  const hasActiveFilters = Boolean(
    debouncedQ || statusFilter || trimmedSource || ownerFilter || includeDeleted,
  );
  const paginationResetKey = `${tenantId}|${debouncedQ}|${statusFilter}|${trimmedSource}|${ownerFilter}|${includeDeleted ? "1" : "0"}`;
  const pagination = useCursorPagination({ resetKey: paginationResetKey });

  const membersQuery = useWorkspaceMembers(tenantId);
  const cfDefsQuery = useCustomFieldDefinitions(tenantId, "lead");
  const companiesOptionsQuery = useQuery({
    queryKey: ["companies-options", tenantId],
    enabled: Boolean(tenantId && convertOpen),
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<CompanyPageDto>>(
        `/api/workspaces/${tenantId}/companies?limit=100`,
      );
      return res.data.items;
    },
  });
  const pipelinesQuery = useQuery({
    queryKey: ["pipelines", tenantId],
    enabled: Boolean(tenantId && convertOpen),
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<PipelineDto[]>>(
        `/api/workspaces/${tenantId}/pipelines`,
      );
      return res.data;
    },
  });

  const members = membersQuery.data ?? [];
  const customFieldDefs = cfDefsQuery.data ?? [];
  const companyOptions = companiesOptionsQuery.data ?? [];
  const pipelines = pipelinesQuery.data ?? [];

  const summaryQuery = useQuery({
    queryKey: ["leads-summary", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<LeadsSummaryDto>>(
        `/api/workspaces/${tenantId}/leads/summary`,
      );
      return res.data;
    },
  });

  const listQuery = useQuery({
    queryKey: [
      "leads",
      tenantId,
      debouncedQ,
      statusFilter,
      trimmedSource,
      ownerFilter,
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
      if (statusFilter) params.set("status", statusFilter);
      if (trimmedSource) params.set("source", trimmedSource);
      if (ownerFilter) params.set("ownerUserId", ownerFilter);
      if (includeDeleted) params.set("includeDeleted", "true");
      if (pagination.cursor) params.set("cursor", pagination.cursor);
      const res = await fetchJson<ApiSuccess<LeadPageDto>>(
        `/api/workspaces/${tenantId}/leads?${params.toString()}`,
      );
      return res.data;
    },
  });

  const leads = useMemo(
    () => listQuery.data?.items ?? [],
    [listQuery.data],
  );
  const nextCursor = listQuery.data?.nextCursor ?? null;

  const selectedFromList = useMemo(
    () => leads.find((l) => l.id === drawer.id) ?? null,
    [leads, drawer.id],
  );

  const selectedDetailQuery = useQuery({
    queryKey: ["lead-detail", tenantId, drawer.id],
    enabled: Boolean(tenantId && drawer.id && !selectedFromList),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<LeadDto>>(
        `/api/workspaces/${tenantId}/leads/${drawer.id}`,
      );
      return res.data;
    },
  });

  const selectedLead = selectedFromList ?? selectedDetailQuery.data ?? null;

  const totalCount = summaryQuery.data?.totalCount;
  const displayCount =
    typeof totalCount === "number" ? totalCount : leads.length;

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["leads", tenantId] });
    void queryClient.invalidateQueries({
      queryKey: ["leads-summary", tenantId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["lead-detail", tenantId],
    });
    void queryClient.invalidateQueries({ queryKey: ["companies", tenantId] });
    void queryClient.invalidateQueries({ queryKey: ["contacts", tenantId] });
    void queryClient.invalidateQueries({ queryKey: ["deals", tenantId] });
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
      router.replace(qs ? `/leads?${qs}` : "/leads", { scroll: false });
    }
  };

  const columns = useMemo<ColumnDef<LeadDto, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Lead",
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium text-text-primary">
                {fullName(row.original)}
              </span>
              {row.original.deletedAt ? (
                <Badge variant="warning">Archived</Badge>
              ) : null}
            </div>
            <div className="truncate text-[11px] text-text-muted">
              {row.original.email ? (
                <a
                  href={`mailto:${row.original.email}`}
                  onClick={(event) => event.stopPropagation()}
                  className="hover:text-accent-text hover:underline"
                >
                  {row.original.email}
                </a>
              ) : (
                row.original.companyName ?? "No email"
              )}
            </div>
          </div>
        ),
      },
      {
        id: "company",
        header: "Company",
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="truncate text-text-primary">
              {row.original.companyName ?? "—"}
            </div>
            <div className="truncate text-[11px] text-text-muted">
              {row.original.source ?? "—"}
            </div>
          </div>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={leadStatusVariant(row.original.status)}>
            {leadStatusLabel(row.original.status)}
          </Badge>
        ),
      },
      {
        id: "value",
        header: "Est. Value",
        cell: ({ row }) => (
          <span className="font-medium text-text-primary tabular-nums whitespace-nowrap">
            {safeFormatMoney(
              row.original.estimatedValueCents,
              row.original.currency,
            )}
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
              Leads
            </h1>
            <Badge variant="neutral" className="tabular-nums">
              {displayCount}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-text-secondary">
            Triage inbound prospects and convert qualified leads cleanly.
          </p>
        </div>

        {canWrite ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setCreateOpenLocal(true)}
            data-testid="new-lead-button"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Lead
          </Button>
        ) : null}
      </header>

      <LeadsKpiStrip
        summary={summaryQuery.data}
        loading={ws.isLoading || summaryQuery.isLoading}
      />

      {/* Status triage chips */}
      <div
        role="group"
        aria-label="Filter leads by status"
        className="flex flex-wrap gap-1.5"
      >
        <button
          type="button"
          aria-pressed={statusFilter === ""}
          onClick={() => setStatusFilter("")}
          className={
            statusFilter === ""
              ? "aa-chip min-h-10 cursor-pointer rounded-lg border border-accent-primary bg-accent-subtle px-3 text-xs font-medium text-accent-text sm:min-h-8"
              : "aa-chip min-h-10 cursor-pointer rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-secondary hover:text-text-primary sm:min-h-8"
          }
        >
          All
        </button>
        {leadStatusValues.map((status) => {
          const active = statusFilter === status;
          return (
            <button
              key={status}
              type="button"
              aria-pressed={active}
              onClick={() => setStatusFilter(status)}
              className={
                active
                  ? "aa-chip min-h-10 cursor-pointer rounded-lg border border-accent-primary bg-accent-subtle px-3 text-xs font-medium text-accent-text sm:min-h-8"
                  : "aa-chip min-h-10 cursor-pointer rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-secondary hover:text-text-primary sm:min-h-8"
              }
            >
              {leadStatusLabel(status)}
            </button>
          );
        })}
      </div>

      {/* Filter bar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface p-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative min-w-0 flex-1 sm:min-w-52">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search leads"
            placeholder="Search by name, email, or company..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={`${INPUT_CLASS} pl-8`}
          />
        </div>

        <input
          type="text"
          aria-label="Filter by source"
          placeholder="Source..."
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className={`${INPUT_CLASS} sm:w-40`}
        />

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
              setStatusFilter("");
              setSourceFilter("");
              setOwnerFilter("");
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
          data={leads}
          columns={columns}
          getRowId={(row) => row.id}
          ariaLabel="Leads"
          selectedId={drawer.id}
          onRowSelect={(row) => drawer.openItem(row.id)}
          loading={ws.isLoading || listQuery.isLoading}
          fetching={listQuery.isPlaceholderData}
          tableTestId="leads-table"
          cardStackTestId="leads-card-stack"
          emptyState={
            <div className="space-y-2 py-4">
              <Sparkles
                className="mx-auto h-6 w-6 text-text-muted"
                aria-hidden="true"
              />
              {pagination.page > 1 ? (
                <>
                  <p className="text-sm font-medium text-text-primary">
                    No leads on page {pagination.page}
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
                    No leads found
                  </p>
                  <p className="text-xs text-text-secondary">
                    {debouncedQ || statusFilter || trimmedSource || ownerFilter
                      ? "Try adjusting your filters."
                      : "Capture your first lead to start your pipeline funnel."}
                  </p>
                </>
              )}
            </div>
          }
          renderCard={(lead) => (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-text-primary">
                    {fullName(lead)}
                  </div>
                  <div className="truncate text-xs text-text-muted">
                    {lead.companyName ?? lead.email ?? "No company"}
                  </div>
                </div>
                <Badge variant={leadStatusVariant(lead.status)}>
                  {leadStatusLabel(lead.status)}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <span className="font-semibold text-text-primary tabular-nums">
                  {safeFormatMoney(lead.estimatedValueCents, lead.currency)}
                </span>
                <span className="tabular-nums text-text-muted">
                  {formatDateShort(lead.updatedAt)}
                </span>
              </div>
            </div>
          )}
        />
      )}

      {!listQuery.error && (leads.length > 0 || pagination.page > 1) ? (
        <PaginationBar
          page={pagination.page}
          itemCount={leads.length}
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
          totalCount={!hasActiveFilters ? totalCount : undefined}
          testId="leads-pagination"
        />
      ) : null}

      <CreateLeadDialog
        key={`create-${tenantId}-${defaultCurrency}-${createOpen ? "open" : "closed"}`}
        open={createOpen}
        onOpenChange={handleCreateOpenChange}
        tenantId={tenantId}
        defaultCurrency={defaultCurrency}
        members={members}
        canAssignOthers={canAssignOthers}
        customFieldDefs={customFieldDefs}
        onCreated={invalidateAll}
      />

      <DetailDrawer
        open={drawer.open}
        onOpenChange={(open) => {
          if (!open) {
            setConvertOpen(false);
            drawer.close();
          }
        }}
        title={selectedLead ? fullName(selectedLead) : "Lead Details"}
        description={
          selectedLead?.companyName ?? selectedLead?.email ?? "Lead record"
        }
        headerBadge={
          selectedLead ? (
            <Badge variant={leadStatusVariant(selectedLead.status)}>
              {leadStatusLabel(selectedLead.status)}
            </Badge>
          ) : undefined
        }
        testId="lead-detail-drawer"
      >
        {selectedDetailQuery.isLoading && !selectedLead ? (
          <div className="space-y-3">
            <div className="h-10 animate-pulse rounded-lg bg-muted" />
            <div className="h-32 animate-pulse rounded-lg bg-muted" />
          </div>
        ) : !selectedLead ? (
          <p className="text-xs text-text-secondary">
            Lead not found or outside your access scope.
          </p>
        ) : (
          <LeadDrawerEditor
            key={`${selectedLead.id}-${selectedLead.updatedAt}`}
            tenantId={tenantId}
            lead={selectedLead}
            defaultCurrency={defaultCurrency}
            members={members}
            canWrite={canWrite}
            canDelete={canDelete}
            canAssignOthers={canAssignOthers}
            customFieldDefs={customFieldDefs}
            onMutated={invalidateAll}
            onArchived={() => {
              invalidateAll();
              if (!includeDeleted) {
                drawer.close();
              }
            }}
            onOpenConvert={() => setConvertOpen(true)}
          />
        )}
      </DetailDrawer>

      {selectedLead && convertOpen ? (
        <ConvertLeadDialog
          key={`convert-${selectedLead.id}-${convertOpen ? "open" : "closed"}`}
          open={convertOpen}
          onOpenChange={setConvertOpen}
          tenantId={tenantId}
          lead={selectedLead}
          defaultCurrency={defaultCurrency}
          companies={companyOptions}
          pipelines={pipelines}
          onConverted={invalidateAll}
        />
      ) : null}
    </div>
  );
}

export default function LeadsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1600px] space-y-4">
          <div className="h-8 w-40 animate-pulse rounded bg-muted" />
          <div className="h-24 animate-pulse rounded-xl bg-surface" />
        </div>
      }
    >
      <LeadsPageContent />
    </Suspense>
  );
}
