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
  Contact,
  ExternalLink,
  Plus,
  RotateCcw,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { parseAsString, useQueryState } from "nuqs";
import { Suspense, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { ActivityTimeline } from "@/components/crm/activity-timeline";
import {
  ClientApiError,
  emptyToNull,
  fetchJson,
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
  type ContactLifecycleStatus,
} from "@/db/schema/enums";
import { cn } from "@/lib/utils";
import type { CompanyDto, CompanyPageDto } from "@/modules/companies/dto";
import type {
  ContactDto,
  ContactPageDto,
  ContactsSummaryDto,
} from "@/modules/contacts/dto";
import type { CustomFieldDefinitionDto } from "@/modules/custom-fields/dto";
import type { DealPageDto } from "@/modules/deals/dto";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmailForLookup(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || !EMAIL_RE.test(trimmed)) return null;
  return trimmed;
}

type ContactDrawerTab = "overview" | "activities" | "deals";

const CONTACT_DRAWER_TABS: readonly {
  key: ContactDrawerTab;
  label: string;
}[] = [
  { key: "overview", label: "Overview" },
  { key: "activities", label: "Activities" },
  { key: "deals", label: "Deals" },
];

const INPUT_CLASS =
  "block min-h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary sm:min-h-9 sm:text-xs";

const MODAL_INPUT_CLASS =
  "block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary transition-colors focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary sm:h-8 sm:text-xs";

function lifecycleLabel(status: ContactLifecycleStatus): string {
  if (status === "mql" || status === "sql") return status.toUpperCase();
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function lifecycleVariant(status: ContactLifecycleStatus): BadgeVariant {
  switch (status) {
    case "customer":
      return "success";
    case "opportunity":
    case "sql":
      return "accent";
    case "mql":
      return "warning";
    case "churned":
      return "danger";
    default:
      return "neutral";
  }
}

function fullName(c: { firstName: string; lastName: string }): string {
  return `${c.firstName} ${c.lastName}`.trim() || "Unnamed";
}

function ContactsKpiStrip({
  summary,
  loading,
}: {
  summary: ContactsSummaryDto | undefined;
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
      aria-label="Contacts summary metrics"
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
            {card.value.toLocaleString("en-US")}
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

function CreateContactDialog({
  open,
  onOpenChange,
  tenantId,
  defaultCurrency,
  defaultCompanyId,
  companies,
  members,
  canAssignOthers,
  customFieldDefs,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  defaultCurrency: string;
  defaultCompanyId: string;
  companies: CompanyDto[];
  members: WorkspaceMemberOption[];
  canAssignOthers: boolean;
  customFieldDefs: CustomFieldDefinitionDto[];
  onCreated: () => void;
}) {
  const { toast } = useToast();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [debouncedEmail, setDebouncedEmail] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [companyId, setCompanyId] = useState(defaultCompanyId);
  const [lifecycleStatus, setLifecycleStatus] =
    useState<ContactLifecycleStatus>("lead");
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

  const dupQuery = useQuery({
    queryKey: ["contact-dup-check", tenantId, debouncedEmail],
    enabled: Boolean(open && tenantId && debouncedEmail),
    staleTime: 15_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<ContactPageDto>>(
        `/api/workspaces/${tenantId}/contacts?email=${encodeURIComponent(debouncedEmail!)}&limit=3`,
      );
      return res.data.items;
    },
  });
  const duplicateMatches = dupQuery.data ?? [];

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      fetchJson<ApiSuccess<ContactDto>>(`/api/workspaces/${tenantId}/contacts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setError(null);
      setLocalErrors({});
      toast({
        title: `Created "${fullName(res.data)}"`,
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
        title: "Failed to create contact",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createMutation.isPending) return;

    const nextLocal: Record<string, string> = {};
    if (!firstName.trim()) {
      nextLocal.firstName = "First name is required";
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
      lifecycleStatus,
    };
    if (companyId) payload.companyId = companyId;
    const normEmail = emptyToNull(email);
    if (normEmail) payload.email = normEmail;
    const normPhone = emptyToNull(phone);
    if (normPhone) payload.phone = normPhone;
    const normTitle = emptyToNull(jobTitle);
    if (normTitle) payload.jobTitle = normTitle;
    if (canAssignOthers && ownerUserId) payload.ownerUserId = ownerUserId;
    if (Object.keys(cfResult.payload).length > 0) {
      payload.customFields = cfResult.payload;
    }

    createMutation.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto p-4 sm:p-5">
        <DialogTitle>New Contact</DialogTitle>
        <DialogDescription className="mt-0.5 text-xs">
          Create a person record and optionally link it to a company.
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
              data-testid="contact-duplicate-warning"
              className="space-y-1.5 rounded-lg border border-border-subtle bg-warning-bg px-3 py-2 text-xs text-warning-text"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Active contact already uses {debouncedEmail}
              </div>
              <p>
                Matching record{duplicateMatches.length === 1 ? "" : "s"}:{" "}
                {duplicateMatches.map((match, idx) => (
                  <span key={match.id}>
                    {idx > 0 ? ", " : ""}
                    <Link
                      href={`/contacts?id=${encodeURIComponent(match.id)}`}
                      onClick={() => onOpenChange(false)}
                      className="font-medium underline"
                    >
                      {fullName(match)}
                    </Link>
                  </span>
                ))}
              </p>
            </div>
          ) : null}

          <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="new-contact-first"
                className="block text-xs font-medium text-text-primary"
              >
                First name <span className="text-danger-text">*</span>
              </label>
              <input
                id="new-contact-first"
                type="text"
                required
                autoFocus
                maxLength={80}
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
              {localErrors.firstName ? (
                <p className="text-[11px] text-danger-text">
                  {localErrors.firstName}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-contact-last"
                className="block text-xs font-medium text-text-primary"
              >
                Last name
              </label>
              <input
                id="new-contact-last"
                type="text"
                maxLength={80}
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-contact-email"
                className="block text-xs font-medium text-text-primary"
              >
                Email
              </label>
              <input
                id="new-contact-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
              {error?.fieldErrors.email?.[0] ? (
                <p className="text-[11px] text-danger-text">
                  {error.fieldErrors.email[0]}
                </p>
              ) : null}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-contact-phone"
                className="block text-xs font-medium text-text-primary"
              >
                Phone
              </label>
              <input
                id="new-contact-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-contact-title"
                className="block text-xs font-medium text-text-primary"
              >
                Job title
              </label>
              <input
                id="new-contact-title"
                type="text"
                maxLength={120}
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                className={MODAL_INPUT_CLASS}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-contact-company"
                className="block text-xs font-medium text-text-primary"
              >
                Company
              </label>
              <select
                id="new-contact-company"
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className={MODAL_INPUT_CLASS}
              >
                <option value="">No linked company</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.domain ? ` (${c.domain})` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className={cn("space-y-1", !canAssignOthers && "sm:col-span-2")}>
              <label
                htmlFor="new-contact-lifecycle"
                className="block text-xs font-medium text-text-primary"
              >
                Lifecycle status
              </label>
              <select
                id="new-contact-lifecycle"
                value={lifecycleStatus}
                onChange={(e) =>
                  setLifecycleStatus(e.target.value as ContactLifecycleStatus)
                }
                className={MODAL_INPUT_CLASS}
              >
                {contactLifecycleStatusValues.map((status) => (
                  <option key={status} value={status}>
                    {lifecycleLabel(status)}
                  </option>
                ))}
              </select>
            </div>

            {canAssignOthers ? (
              <div className="space-y-1">
                <label
                  htmlFor="new-contact-owner"
                  className="block text-xs font-medium text-text-primary"
                >
                  Owner
                </label>
                <select
                  id="new-contact-owner"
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
            idPrefix="new-contact-cf"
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
              {createMutation.isPending ? "Creating..." : "Create contact"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ContactDrawerEditor({
  tenantId,
  contact,
  defaultCurrency,
  companies,
  members,
  canWrite,
  canDelete,
  canAssignOthers,
  customFieldDefs,
  onMutated,
  onArchived,
}: {
  tenantId: string;
  contact: ContactDto;
  defaultCurrency: string;
  companies: CompanyDto[];
  members: WorkspaceMemberOption[];
  canWrite: boolean;
  canDelete: boolean;
  canAssignOthers: boolean;
  customFieldDefs: CustomFieldDefinitionDto[];
  onMutated: () => void;
  onArchived?: () => void;
}) {
  const { toast } = useToast();
  const isDeleted = Boolean(contact.deletedAt);
  const editable = canWrite && !isDeleted;

  const [activeTab, setActiveTab] = useState<ContactDrawerTab>("overview");
  const [firstName, setFirstName] = useState(contact.firstName);
  const [lastName, setLastName] = useState(contact.lastName);
  const [email, setEmail] = useState(contact.email ?? "");
  const [phone, setPhone] = useState(contact.phone ?? "");
  const [jobTitle, setJobTitle] = useState(contact.jobTitle ?? "");
  const [companyId, setCompanyId] = useState(contact.companyId ?? "");
  const [lifecycleStatus, setLifecycleStatus] =
    useState<ContactLifecycleStatus>(contact.lifecycleStatus);
  const [ownerUserId, setOwnerUserId] = useState(contact.ownerUserId ?? "");
  const [cfDraft, setCfDraft] = useState<CustomFieldDraft>(() =>
    buildInitialCustomFieldsDraft(
      customFieldDefs,
      contact.customFields,
      defaultCurrency,
    ),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ClientApiError | null>(null);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});

  const linkedDealsQuery = useQuery({
    queryKey: ["contact-linked-deals", tenantId, contact.id],
    enabled: Boolean(tenantId && activeTab === "deals"),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<DealPageDto>>(
        `/api/workspaces/${tenantId}/deals?limit=100`,
      );
      return res.data.items.filter(
        (deal) => deal.primaryContactId === contact.id,
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      fetchJson<ApiSuccess<ContactDto>>(
        `/api/workspaces/${tenantId}/contacts/${contact.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: (res) => {
      setError(null);
      setLocalErrors({});
      setNotice("Contact updated.");
      toast({
        title: `Updated "${fullName(res.data)}"`,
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
        title: "Failed to update contact",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<{ deleted: boolean }>>(
        `/api/workspaces/${tenantId}/contacts/${contact.id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setConfirmDelete(false);
      setNotice("Contact archived.");
      toast({
        title: `Archived "${fullName(contact)}"`,
        variant: "success",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              await fetchJson(
                `/api/workspaces/${tenantId}/contacts/${contact.id}/restore`,
                { method: "POST" },
              );
              onMutated();
              toast({
                title: `Restored "${fullName(contact)}"`,
                variant: "success",
              });
            } catch (err) {
              toast({
                title: "Could not restore contact",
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
        title: "Failed to archive contact",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<ContactDto>>(
        `/api/workspaces/${tenantId}/contacts/${contact.id}/restore`,
        { method: "POST" },
      ),
    onSuccess: () => {
      setNotice("Contact restored.");
      toast({
        title: `Restored "${fullName(contact)}"`,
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
        title: "Failed to restore contact",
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

    const cfResult = prepareCustomFieldsPayload(
      customFieldDefs,
      cfDraft,
      "update",
      defaultCurrency,
    );
    Object.assign(nextLocal, cfResult.errors);

    if (Object.keys(nextLocal).length > 0) {
      setLocalErrors(nextLocal);
      return;
    }

    setLocalErrors({});
    setNotice(null);

    const patch: Record<string, unknown> = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      email: emptyToNull(email),
      phone: emptyToNull(phone),
      jobTitle: emptyToNull(jobTitle),
      companyId: companyId || null,
      lifecycleStatus,
    };
    if (canAssignOthers) patch.ownerUserId = ownerUserId || null;
    if (customFieldDefs.length > 0) patch.customFields = cfResult.payload;

    updateMutation.mutate(patch);
  };

  return (
    <div className="space-y-4">
      {/* Tab bar */}
      <div
        role="tablist"
        aria-label="Contact sections"
        className="flex gap-1 overflow-x-auto border-b border-border-subtle pb-px"
      >
        {CONTACT_DRAWER_TABS.map((tab) => {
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
            </button>
          );
        })}
      </div>

      {isDeleted ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-warning-bg px-3 py-2 text-xs text-warning-text">
          <span>Archived on {formatDateShort(contact.deletedAt)}.</span>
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
          {contact.companyId ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-muted px-3.5 py-2.5 text-xs">
              <span className="truncate text-text-secondary">
                Company:{" "}
                <strong className="font-semibold text-text-primary">
                  {contact.companyName ?? "Company"}
                </strong>
              </span>
              <Link
                href={`/companies?id=${encodeURIComponent(contact.companyId)}`}
                className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-text hover:underline"
              >
                Open
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>
          ) : null}

          <form onSubmit={handleSave} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="edit-contact-first"
              className="block text-xs font-medium text-text-primary"
            >
              First name
            </label>
            <input
              id="edit-contact-first"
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
              htmlFor="edit-contact-last"
              className="block text-xs font-medium text-text-primary"
            >
              Last name
            </label>
            <input
              id="edit-contact-last"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-contact-email"
              className="block text-xs font-medium text-text-primary"
            >
              Email
            </label>
            <input
              id="edit-contact-email"
              type="email"
              disabled={!editable || updateMutation.isPending}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-contact-phone"
              className="block text-xs font-medium text-text-primary"
            >
              Phone
            </label>
            <input
              id="edit-contact-phone"
              type="tel"
              disabled={!editable || updateMutation.isPending}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-contact-title"
              className="block text-xs font-medium text-text-primary"
            >
              Job title
            </label>
            <input
              id="edit-contact-title"
              type="text"
              disabled={!editable || updateMutation.isPending}
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-contact-lifecycle"
              className="block text-xs font-medium text-text-primary"
            >
              Lifecycle status
            </label>
            <select
              id="edit-contact-lifecycle"
              disabled={!editable || updateMutation.isPending}
              value={lifecycleStatus}
              onChange={(e) =>
                setLifecycleStatus(e.target.value as ContactLifecycleStatus)
              }
              className={INPUT_CLASS}
            >
              {contactLifecycleStatusValues.map((status) => (
                <option key={status} value={status}>
                  {lifecycleLabel(status)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <label
              htmlFor="edit-contact-company"
              className="block text-xs font-medium text-text-primary"
            >
              Company
            </label>
            <select
              id="edit-contact-company"
              disabled={!editable || updateMutation.isPending}
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className={INPUT_CLASS}
            >
              <option value="">No linked company</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.domain ? ` (${c.domain})` : ""}
                </option>
              ))}
            </select>
          </div>

          {canAssignOthers ? (
            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="edit-contact-owner"
                className="block text-xs font-medium text-text-primary"
              >
                Owner
              </label>
              <select
                id="edit-contact-owner"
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
          defaultCurrency={defaultCurrency}
          disabled={!editable || updateMutation.isPending}
          fieldErrors={{ ...error?.fieldErrors, ...localErrors }}
          idPrefix="edit-contact-cf"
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

        {canDelete && !isDeleted ? (
          <div className="border-t border-border-subtle pt-4">
            {confirmDelete ? (
              <div className="space-y-2.5 rounded-lg border border-border-subtle bg-danger-bg p-3">
                <p className="text-xs font-medium text-danger-text">
                  Archive {fullName(contact)}? You can restore it later.
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate()}
                  >
                    {deleteMutation.isPending
                      ? "Archiving..."
                      : "Confirm archive"}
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
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                Archive contact
              </Button>
            )}
          </div>
        ) : null}
      </div>
      ) : null}

      {activeTab === "activities" ? (
        <ActivityTimeline
          tenantId={tenantId}
          parentType="contactId"
          parentId={contact.id}
          canWrite={editable}
        />
      ) : null}

      {activeTab === "deals" ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-text-secondary">
              Associated deals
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
              No deals associated with this contact yet.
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
      </div>
    </div>
  );
}

function ContactsPageContent() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const drawer = useDrawerParam("id");
  const ws = useActiveWorkspace();
  const { tenantId, defaultCurrency, canWrite, canDelete, canAssignOthers } = ws;

  const [companyParam, setCompanyParam] = useQueryState(
    "companyId",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const companyFilter = companyParam ?? "";

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [lifecycleFilter, setLifecycleFilter] = useState<
    ContactLifecycleStatus | ""
  >("");
  const [ownerFilter, setOwnerFilter] = useState("");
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

  const hasActiveFilters = Boolean(
    debouncedQ ||
      lifecycleFilter ||
      companyFilter ||
      ownerFilter ||
      includeDeleted,
  );
  const paginationResetKey = `${tenantId}|${debouncedQ}|${lifecycleFilter}|${companyFilter}|${ownerFilter}|${includeDeleted ? "1" : "0"}`;
  const pagination = useCursorPagination({ resetKey: paginationResetKey });

  const membersQuery = useWorkspaceMembers(tenantId);
  const cfDefsQuery = useCustomFieldDefinitions(tenantId, "contact");
  const companiesOptionsQuery = useQuery({
    queryKey: ["companies-options", tenantId],
    enabled: Boolean(tenantId),
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<CompanyPageDto>>(
        `/api/workspaces/${tenantId}/companies?limit=100`,
      );
      return res.data.items;
    },
  });

  const members = membersQuery.data ?? [];
  const customFieldDefs = cfDefsQuery.data ?? [];
  const companyOptions = companiesOptionsQuery.data ?? [];

  const summaryQuery = useQuery({
    queryKey: ["contacts-summary", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<ContactsSummaryDto>>(
        `/api/workspaces/${tenantId}/contacts/summary`,
      );
      return res.data;
    },
  });

  const listQuery = useQuery({
    queryKey: [
      "contacts",
      tenantId,
      debouncedQ,
      lifecycleFilter,
      companyFilter,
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
      if (lifecycleFilter) params.set("lifecycleStatus", lifecycleFilter);
      if (companyFilter) params.set("companyId", companyFilter);
      if (ownerFilter) params.set("ownerUserId", ownerFilter);
      if (includeDeleted) params.set("includeDeleted", "true");
      if (pagination.cursor) params.set("cursor", pagination.cursor);
      const res = await fetchJson<ApiSuccess<ContactPageDto>>(
        `/api/workspaces/${tenantId}/contacts?${params.toString()}`,
      );
      return res.data;
    },
  });

  const contacts = useMemo(
    () => listQuery.data?.items ?? [],
    [listQuery.data],
  );
  const nextCursor = listQuery.data?.nextCursor ?? null;

  const selectedFromList = useMemo(
    () => contacts.find((c) => c.id === drawer.id) ?? null,
    [contacts, drawer.id],
  );

  const selectedDetailQuery = useQuery({
    queryKey: ["contact-detail", tenantId, drawer.id],
    enabled: Boolean(tenantId && drawer.id && !selectedFromList),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<ContactDto>>(
        `/api/workspaces/${tenantId}/contacts/${drawer.id}`,
      );
      return res.data;
    },
  });

  const selectedContact = selectedFromList ?? selectedDetailQuery.data ?? null;

  const totalCard = summaryQuery.data?.cards.find(
    (c) => c.key === "totalContacts" || c.key === "total",
  );
  const displayCount = totalCard ? totalCard.value : contacts.length;

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["contacts", tenantId] });
    void queryClient.invalidateQueries({
      queryKey: ["contacts-summary", tenantId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["contact-detail", tenantId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["companies", tenantId],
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
      router.replace(qs ? `/contacts?${qs}` : "/contacts", { scroll: false });
    }
  };

  const columns = useMemo<ColumnDef<ContactDto, unknown>[]>(
    () => [
      {
        id: "name",
        header: "Contact",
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
              ) : row.original.phone ? (
                <a
                  href={`tel:${row.original.phone}`}
                  onClick={(event) => event.stopPropagation()}
                  className="hover:text-accent-text hover:underline"
                >
                  {row.original.phone}
                </a>
              ) : (
                "No contact info"
              )}
            </div>
          </div>
        ),
      },
      {
        id: "title",
        header: "Role & Company",
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="truncate text-text-primary">
              {row.original.companyName ?? "—"}
            </div>
            <div className="truncate text-[11px] text-text-muted">
              {row.original.jobTitle ?? "—"}
            </div>
          </div>
        ),
      },
      {
        id: "lifecycle",
        header: "Lifecycle",
        cell: ({ row }) => (
          <Badge variant={lifecycleVariant(row.original.lifecycleStatus)}>
            {lifecycleLabel(row.original.lifecycleStatus)}
          </Badge>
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
              Contacts
            </h1>
            <Badge variant="neutral" className="tabular-nums">
              {displayCount}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-text-secondary">
            Track people, lifecycle stages, and company relationships.
          </p>
        </div>

        {canWrite ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setCreateOpenLocal(true)}
            data-testid="new-contact-button"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Contact
          </Button>
        ) : null}
      </header>

      <ContactsKpiStrip
        summary={summaryQuery.data}
        loading={ws.isLoading || summaryQuery.isLoading}
      />

      {/* Lifecycle triage chips */}
      <div
        role="group"
        aria-label="Filter contacts by lifecycle status"
        className="flex flex-wrap gap-1.5"
      >
        <button
          type="button"
          aria-pressed={lifecycleFilter === ""}
          onClick={() => setLifecycleFilter("")}
          className={
            lifecycleFilter === ""
              ? "aa-chip min-h-10 cursor-pointer rounded-lg border border-accent-primary bg-accent-subtle px-3 text-xs font-medium text-accent-text sm:min-h-8"
              : "aa-chip min-h-10 cursor-pointer rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-secondary hover:text-text-primary sm:min-h-8"
          }
        >
          All
        </button>
        {contactLifecycleStatusValues.map((status) => {
          const active = lifecycleFilter === status;
          return (
            <button
              key={status}
              type="button"
              aria-pressed={active}
              onClick={() => setLifecycleFilter(status)}
              className={
                active
                  ? "aa-chip min-h-10 cursor-pointer rounded-lg border border-accent-primary bg-accent-subtle px-3 text-xs font-medium text-accent-text sm:min-h-8"
                  : "aa-chip min-h-10 cursor-pointer rounded-lg border border-border-subtle bg-surface px-3 text-xs font-medium text-text-secondary hover:text-text-primary sm:min-h-8"
              }
            >
              {lifecycleLabel(status)}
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
            aria-label="Search contacts"
            placeholder="Search by name or email..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className={`${INPUT_CLASS} pl-8`}
          />
        </div>

        <select
          aria-label="Filter by company"
          value={companyFilter}
          onChange={(e) => void setCompanyParam(e.target.value || null)}
          className={`${INPUT_CLASS} sm:w-48`}
        >
          <option value="">All companies</option>
          {companyOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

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
              setLifecycleFilter("");
              void setCompanyParam(null);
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
          data={contacts}
          columns={columns}
          getRowId={(row) => row.id}
          ariaLabel="Contacts"
          selectedId={drawer.id}
          onRowSelect={(row) => drawer.openItem(row.id)}
          loading={ws.isLoading || listQuery.isLoading}
          fetching={listQuery.isPlaceholderData}
          tableTestId="contacts-table"
          cardStackTestId="contacts-card-stack"
          emptyState={
            <div className="space-y-2 py-4">
              <Contact
                className="mx-auto h-6 w-6 text-text-muted"
                aria-hidden="true"
              />
              {pagination.page > 1 ? (
                <>
                  <p className="text-sm font-medium text-text-primary">
                    No contacts on page {pagination.page}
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
                    No contacts found
                  </p>
                  <p className="text-xs text-text-secondary">
                    {debouncedQ || lifecycleFilter || companyFilter || ownerFilter
                      ? "Try adjusting your filters."
                      : "Create your first contact to build your directory."}
                  </p>
                </>
              )}
            </div>
          }
          renderCard={(contact) => (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-text-primary">
                    {fullName(contact)}
                  </div>
                  <div className="truncate text-xs text-text-muted">
                    {contact.email ?? contact.jobTitle ?? "No email"}
                  </div>
                </div>
                <Badge variant={lifecycleVariant(contact.lifecycleStatus)}>
                  {lifecycleLabel(contact.lifecycleStatus)}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-text-secondary">
                <span className="truncate">
                  {contact.companyName ?? "No company"}
                </span>
                <span className="tabular-nums text-text-muted">
                  {formatDateShort(contact.updatedAt)}
                </span>
              </div>
            </div>
          )}
        />
      )}

      {!listQuery.error && (contacts.length > 0 || pagination.page > 1) ? (
        <PaginationBar
          page={pagination.page}
          itemCount={contacts.length}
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
          testId="contacts-pagination"
        />
      ) : null}

      <CreateContactDialog
        key={`create-${tenantId}-${companyFilter}-${createOpen ? "open" : "closed"}`}
        open={createOpen}
        onOpenChange={handleCreateOpenChange}
        tenantId={tenantId}
        defaultCurrency={defaultCurrency}
        defaultCompanyId={companyFilter}
        companies={companyOptions}
        members={members}
        canAssignOthers={canAssignOthers}
        customFieldDefs={customFieldDefs}
        onCreated={invalidateAll}
      />

      <DetailDrawer
        open={drawer.open}
        onOpenChange={(open) => {
          if (!open) drawer.close();
        }}
        title={selectedContact ? fullName(selectedContact) : "Contact Details"}
        description={
          selectedContact?.jobTitle ??
          selectedContact?.email ??
          "Contact record"
        }
        headerBadge={
          selectedContact ? (
            <Badge variant={lifecycleVariant(selectedContact.lifecycleStatus)}>
              {lifecycleLabel(selectedContact.lifecycleStatus)}
            </Badge>
          ) : undefined
        }
        testId="contact-detail-drawer"
        className="sm:max-w-[480px] md:max-w-[480px]"
      >
        {selectedDetailQuery.isLoading && !selectedContact ? (
          <div className="space-y-3">
            <div className="h-10 animate-pulse rounded-lg bg-muted" />
            <div className="h-32 animate-pulse rounded-lg bg-muted" />
          </div>
        ) : !selectedContact ? (
          <p className="text-xs text-text-secondary">
            Contact not found or outside your access scope.
          </p>
        ) : (
          <ContactDrawerEditor
            key={`${selectedContact.id}-${selectedContact.updatedAt}`}
            tenantId={tenantId}
            contact={selectedContact}
            defaultCurrency={defaultCurrency}
            companies={companyOptions}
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
          />
        )}
      </DetailDrawer>
    </div>
  );
}

export default function ContactsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1600px] space-y-4">
          <div className="h-8 w-40 animate-pulse rounded bg-muted" />
          <div className="h-24 animate-pulse rounded-xl bg-surface" />
        </div>
      }
    >
      <ContactsPageContent />
    </Suspense>
  );
}
