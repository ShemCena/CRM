"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Archive, Lock, Plus, Trash2 } from "lucide-react";
import { parseAsBoolean, parseAsString, useQueryState } from "nuqs";
import { Suspense, useMemo, useState, type FormEvent } from "react";
import {
  PAGE_SIZE_OPTIONS,
  PaginationBar,
  type PageSize,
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
import { useToast } from "@/components/ui/toast";
import {
  customFieldTypeValues,
  type CustomFieldEntity,
  type CustomFieldType,
  type ThemePreference,
  type WorkspaceRole,
} from "@/db/schema/enums";
import { cn } from "@/lib/utils";
import type { CustomFieldDefinitionDto } from "@/modules/custom-fields/dto";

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

interface EditableOption {
  value: string;
  label: string;
  valueTouched: boolean;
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

const ENTITY_TABS: readonly { key: CustomFieldEntity; label: string }[] = [
  { key: "company", label: "Companies" },
  { key: "contact", label: "Contacts" },
  { key: "lead", label: "Leads" },
  { key: "deal", label: "Deals" },
];

const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: "Text",
  number: "Number",
  currency: "Currency",
  date: "Date",
  boolean: "Boolean",
  select: "Select",
  multiselect: "Multi-select",
  url: "URL",
};

function slugifyFieldKey(label: string): string {
  const cleaned = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return "";
  const prefixed = /^[a-z]/.test(cleaned) ? cleaned : `f_${cleaned}`;
  return prefixed.slice(0, 63);
}

function slugifyOptionValue(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
    .slice(0, 64);
}

function isChoiceType(type: CustomFieldType): boolean {
  return type === "select" || type === "multiselect";
}

function fieldTypeVariant(type: CustomFieldType): BadgeVariant {
  if (type === "select" || type === "multiselect") return "accent";
  if (type === "currency" || type === "number") return "success";
  if (type === "date" || type === "url") return "warning";
  return "neutral";
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function OptionsEditor({
  options,
  disabled,
  onChange,
}: {
  options: EditableOption[];
  disabled: boolean;
  onChange: (next: EditableOption[]) => void;
}) {
  const handleAdd = () => {
    onChange([...options, { value: "", label: "", valueTouched: false }]);
  };

  const handleRemove = (index: number) => {
    onChange(options.filter((_, idx) => idx !== index));
  };

  const handleLabelChange = (index: number, label: string) => {
    onChange(
      options.map((opt, idx) =>
        idx === index
          ? {
              ...opt,
              label,
              value: opt.valueTouched ? opt.value : slugifyOptionValue(label),
            }
          : opt,
      ),
    );
  };

  const handleValueChange = (index: number, value: string) => {
    onChange(
      options.map((opt, idx) =>
        idx === index
          ? {
              ...opt,
              value: value.toLowerCase().replace(/[^a-z0-9_-]/g, ""),
              valueTouched: true,
            }
          : opt,
      ),
    );
  };

  return (
    <div className="space-y-2 rounded-lg border border-border-subtle bg-muted p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-text-muted uppercase tracking-wide">
          Options
        </span>
        {!disabled ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleAdd}
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            Add option
          </Button>
        ) : null}
      </div>

      {options.length === 0 ? (
        <p className="text-xs text-text-muted">
          Add at least one option for select / multi-select fields.
        </p>
      ) : (
        <div className="space-y-2">
          {options.map((opt, index) => (
            <div key={index} className="flex items-center gap-2">
              <input
                type="text"
                aria-label={`Option ${index + 1} label`}
                placeholder="Label (e.g. Enterprise)"
                required
                maxLength={80}
                disabled={disabled}
                value={opt.label}
                onChange={(event) =>
                  handleLabelChange(index, event.target.value)
                }
                className="block h-10 min-w-0 flex-1 rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted md:h-8 sm:text-xs"
              />
              <input
                type="text"
                aria-label={`Option ${index + 1} value`}
                placeholder="value_key"
                required
                maxLength={64}
                disabled={disabled}
                value={opt.value}
                onChange={(event) =>
                  handleValueChange(index, event.target.value)
                }
                className="block h-10 w-32 shrink-0 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted md:h-8 sm:text-xs"
              />
              {!disabled ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove option ${index + 1}`}
                  onClick={() => handleRemove(index)}
                  className="text-danger-text hover:bg-danger-bg hover:text-danger-text"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function formatUsageLabel(count: number): string {
  return `Used on ${count.toLocaleString("en-US")} record${count === 1 ? "" : "s"}`;
}

function CustomFieldDrawerEditor({
  tenantId,
  field,
  canManage,
  onMutated,
  onArchived,
}: {
  tenantId: string;
  field: CustomFieldDefinitionDto;
  canManage: boolean;
  onMutated: () => void;
  onArchived: () => void;
}) {
  const { toast } = useToast();
  const [label, setLabel] = useState(field.label);
  const [description, setDescription] = useState(field.description);
  const [isRequired, setIsRequired] = useState(field.isRequired);
  const [sortOrder, setSortOrder] = useState(String(field.sortOrder));
  const [options, setOptions] = useState<EditableOption[]>(
    field.options.map((opt) => ({
      value: opt.value,
      label: opt.label,
      valueTouched: true,
    })),
  );
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);
  const [archiveError, setArchiveError] = useState<ClientApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<ClientApiError | null>(null);

  const isArchived = Boolean(field.archivedAt);
  const canEdit = canManage && !isArchived;

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      fetchJson<ApiSuccess<CustomFieldDefinitionDto>>(
        `/api/workspaces/${tenantId}/custom-fields/${field.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: (res) => {
      setFormError(null);
      setNotice("Custom field updated.");
      toast({
        title: `Updated "${res.data.label}"`,
        variant: "success",
      });
      onMutated();
    },
    onError: (err) => {
      setNotice(null);
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to update custom field.");
      setFormError(clientErr);
      toast({
        title: "Failed to update custom field",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<CustomFieldDefinitionDto>>(
        `/api/workspaces/${tenantId}/custom-fields/${field.id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setFormError(null);
      setArchiveError(null);
      setArchiveDialogOpen(false);
      toast({
        title: `Archived "${field.label}"`,
        description: `${formatUsageLabel(field.usageCount)}. Historical values remain intact.`,
        variant: "success",
      });
      onArchived();
    },
    onError: (err) => {
      setNotice(null);
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to archive custom field.");
      setArchiveError(clientErr);
      toast({
        title: "Failed to archive custom field",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEdit || updateMutation.isPending) return;
    setFormError(null);
    setNotice(null);

    const parsedSort = Number.parseInt(sortOrder, 10);
    if (!Number.isInteger(parsedSort) || parsedSort < 0 || parsedSort > 9999) {
      setFormError(
        new ClientApiError(400, "Sort order must be between 0 and 9999."),
      );
      return;
    }

    const patch: Record<string, unknown> = {
      label: label.trim(),
      description: description.trim(),
      isRequired,
      sortOrder: parsedSort,
    };

    if (isChoiceType(field.fieldType)) {
      const normalizedOptions = options
        .map((o) => ({ value: o.value.trim(), label: o.label.trim() }))
        .filter((o) => o.value && o.label);
      if (normalizedOptions.length === 0) {
        setFormError(
          new ClientApiError(
            400,
            "Select and multi-select fields require at least one option.",
          ),
        );
        return;
      }
      const uniqueValues = new Set(normalizedOptions.map((o) => o.value));
      if (uniqueValues.size !== normalizedOptions.length) {
        setFormError(
          new ClientApiError(400, "Option values must be unique."),
        );
        return;
      }
      patch.options = normalizedOptions;
    }

    updateMutation.mutate(patch);
  };

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-muted p-3.5 text-xs">
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Field key</dt>
          <dd className="mt-0.5 font-mono text-text-primary">
            {field.fieldKey}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Type</dt>
          <dd className="mt-0.5">
            <Badge variant={fieldTypeVariant(field.fieldType)}>
              {FIELD_TYPE_LABELS[field.fieldType]}
            </Badge>
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Entity</dt>
          <dd className="mt-0.5 capitalize text-text-primary">
            {field.entityType}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Usage</dt>
          <dd className="mt-0.5 text-text-primary tabular-nums">
            {formatUsageLabel(field.usageCount)}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Created</dt>
          <dd className="mt-0.5 text-text-primary tabular-nums">
            {formatDate(field.createdAt)}
          </dd>
        </div>
        {isArchived && field.archivedAt ? (
          <div className="col-span-2">
            <dt className="text-[11px] font-medium text-text-muted">
              Archived
            </dt>
            <dd className="mt-0.5 text-text-secondary tabular-nums">
              {formatDate(field.archivedAt)}
            </dd>
          </div>
        ) : null}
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

      <form onSubmit={handleSave} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="drawer-cf-label"
            className="block text-xs font-medium text-text-primary"
          >
            Label
          </label>
          <input
            id="drawer-cf-label"
            type="text"
            required
            autoFocus={canEdit}
            maxLength={80}
            disabled={!canEdit || updateMutation.isPending}
            value={label}
            onChange={(event) => {
              setNotice(null);
              setLabel(event.target.value);
            }}
            className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="drawer-cf-description"
            className="block text-xs font-medium text-text-primary"
          >
            Description
          </label>
          <textarea
            id="drawer-cf-description"
            rows={2}
            maxLength={240}
            disabled={!canEdit || updateMutation.isPending}
            value={description}
            onChange={(event) => {
              setNotice(null);
              setDescription(event.target.value);
            }}
            className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary sm:text-xs"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="drawer-cf-sort"
              className="block text-xs font-medium text-text-primary"
            >
              Sort order
            </label>
            <input
              id="drawer-cf-sort"
              type="number"
              min={0}
              max={9999}
              disabled={!canEdit || updateMutation.isPending}
              value={sortOrder}
              onChange={(event) => {
                setNotice(null);
                setSortOrder(event.target.value);
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            />
          </div>

          <div className="flex items-end pb-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-text-primary">
              <input
                type="checkbox"
                checked={isRequired}
                disabled={!canEdit || updateMutation.isPending}
                onChange={(event) => {
                  setNotice(null);
                  setIsRequired(event.target.checked);
                }}
                className="h-4 w-4 rounded-sm accent-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed"
              />
              Required on create
            </label>
          </div>
        </div>

        {isChoiceType(field.fieldType) ? (
          <OptionsEditor
            options={options}
            disabled={!canEdit || updateMutation.isPending}
            onChange={(next) => {
              setNotice(null);
              setOptions(next);
            }}
          />
        ) : null}

        {canEdit ? (
          <div className="flex justify-end pt-1">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={updateMutation.isPending || !label.trim()}
            >
              {updateMutation.isPending ? "Saving..." : "Save changes"}
            </Button>
          </div>
        ) : null}
      </form>

      {canEdit ? (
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
            Archive field
          </Button>

          <Dialog
            open={archiveDialogOpen}
            onOpenChange={(open) => {
              if (!archiveMutation.isPending) {
                setArchiveDialogOpen(open);
                if (!open) setArchiveError(null);
              }
            }}
          >
            <DialogContent
              className="max-w-md"
              data-testid="archive-custom-field-dialog"
            >
              <DialogTitle>Archive Field</DialogTitle>
              <DialogDescription className="mt-1">
                Archive &ldquo;{field.label}&rdquo; ({field.fieldKey})?
              </DialogDescription>

              <div className="mt-4 space-y-3">
                <div className="rounded-lg border border-border-subtle bg-warning-bg px-3.5 py-2.5 text-xs text-warning-text">
                  <p className="font-semibold tabular-nums">
                    {formatUsageLabel(field.usageCount)}
                  </p>
                  <p className="mt-1 opacity-90">
                    Existing records keep their historical values, and new
                    writes will no longer accept this field.
                  </p>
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
                    disabled={archiveMutation.isPending}
                    onClick={() => setArchiveDialogOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={archiveMutation.isPending}
                    onClick={() => archiveMutation.mutate()}
                    data-testid="confirm-archive-custom-field"
                  >
                    {archiveMutation.isPending
                      ? "Archiving..."
                      : "Archive field"}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      ) : null}
    </div>
  );
}

function CustomFieldsContent() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const drawer = useDrawerParam("field");

  const [entityParam, setEntityParam] = useQueryState(
    "entity",
    parseAsString
      .withDefault("company")
      .withOptions({ history: "replace", shallow: true }),
  );
  const [includeArchived, setIncludeArchived] = useQueryState(
    "archived",
    parseAsBoolean
      .withDefault(false)
      .withOptions({ history: "replace", shallow: true }),
  );

  const activeEntity: CustomFieldEntity =
    entityParam === "contact" ||
    entityParam === "lead" ||
    entityParam === "deal"
      ? entityParam
      : "company";

  const [createOpen, setCreateOpen] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newKeyTouched, setNewKeyTouched] = useState(false);
  const [newDescription, setNewDescription] = useState("");
  const [newType, setNewType] = useState<CustomFieldType>("text");
  const [newRequired, setNewRequired] = useState(false);
  const [newSortOrder, setNewSortOrder] = useState("0");
  const [newOptions, setNewOptions] = useState<EditableOption[]>([
    { value: "", label: "", valueTouched: false },
  ]);
  const [createError, setCreateError] = useState<ClientApiError | null>(null);
  const [pageSize, setPageSize] = useState<PageSize>(10);
  const [pageState, setPageState] = useState<{
    key: string;
    page: number;
  }>(() => ({ key: "", page: 1 }));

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
  const canManage = actorRole === "OWNER" || actorRole === "ADMIN";

  const fieldsQuery = useQuery({
    queryKey: ["custom-fields", tenantId, activeEntity, includeArchived],
    enabled: Boolean(tenantId),
    queryFn: () => {
      const params = new URLSearchParams();
      params.set("entityType", activeEntity);
      if (includeArchived) params.set("includeArchived", "true");
      return fetchJson<ApiSuccess<CustomFieldDefinitionDto[]>>(
        `/api/workspaces/${tenantId}/custom-fields?${params.toString()}`,
      );
    },
  });

  const fields = useMemo(
    () => fieldsQuery.data?.data ?? [],
    [fieldsQuery.data],
  );

  const paginationResetKey = `${tenantId}|${activeEntity}|${includeArchived ? "1" : "0"}`;
  const totalPages = Math.max(1, Math.ceil(fields.length / pageSize));
  const rawPage =
    pageState.key === paginationResetKey ? pageState.page : 1;
  const safePage = Math.min(rawPage, totalPages);
  const pagedFields = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return fields.slice(start, start + pageSize);
  }, [fields, safePage, pageSize]);

  const setPage = (nextPage: number) => {
    setPageState({
      key: paginationResetKey,
      page: Math.max(1, nextPage),
    });
  };

  const selectedField = useMemo(
    () => fields.find((f) => f.id === drawer.id) ?? null,
    [fields, drawer.id],
  );

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      fetchJson<ApiSuccess<CustomFieldDefinitionDto>>(
        `/api/workspaces/${tenantId}/custom-fields`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (res) => {
      setCreateError(null);
      setCreateOpen(false);
      setNewLabel("");
      setNewKey("");
      setNewKeyTouched(false);
      setNewDescription("");
      setNewType("text");
      setNewRequired(false);
      setNewSortOrder("0");
      setNewOptions([{ value: "", label: "", valueTouched: false }]);
      void queryClient.invalidateQueries({
        queryKey: ["custom-fields", tenantId],
      });
      toast({
        title: `Created "${res.data.label}"`,
        variant: "success",
      });
      drawer.openItem(res.data.id);
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to create custom field.");
      setCreateError(clientErr);
      toast({
        title: "Failed to create custom field",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canManage || createMutation.isPending) return;
    setCreateError(null);

    const effectiveKey = (newKeyTouched ? newKey : slugifyFieldKey(newLabel))
      .trim()
      .toLowerCase();

    if (!/^[a-z][a-z0-9_]{1,62}$/.test(effectiveKey)) {
      setCreateError(
        new ClientApiError(
          400,
          "Field key must start with a lowercase letter and use only lowercase letters, numbers, or underscores (2-63 chars).",
        ),
      );
      return;
    }

    const parsedSort = Number.parseInt(newSortOrder, 10);
    if (!Number.isInteger(parsedSort) || parsedSort < 0 || parsedSort > 9999) {
      setCreateError(
        new ClientApiError(400, "Sort order must be between 0 and 9999."),
      );
      return;
    }

    const payload: Record<string, unknown> = {
      entityType: activeEntity,
      fieldKey: effectiveKey,
      label: newLabel.trim(),
      description: newDescription.trim(),
      fieldType: newType,
      isRequired: newRequired,
      sortOrder: parsedSort,
    };

    if (isChoiceType(newType)) {
      const normalizedOptions = newOptions
        .map((o) => ({ value: o.value.trim(), label: o.label.trim() }))
        .filter((o) => o.value && o.label);
      if (normalizedOptions.length === 0) {
        setCreateError(
          new ClientApiError(
            400,
            "Select and multi-select fields require at least one option.",
          ),
        );
        return;
      }
      const uniqueValues = new Set(normalizedOptions.map((o) => o.value));
      if (uniqueValues.size !== normalizedOptions.length) {
        setCreateError(
          new ClientApiError(400, "Option values must be unique."),
        );
        return;
      }
      payload.options = normalizedOptions;
    }

    createMutation.mutate(payload);
  };

  const columns = useMemo<ColumnDef<CustomFieldDefinitionDto, unknown>[]>(
    () => [
      {
        id: "label",
        header: "Field",
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="truncate font-medium text-text-primary">
              {row.original.label}
            </div>
            <div className="truncate font-mono text-[11px] text-text-muted">
              {row.original.fieldKey}
            </div>
          </div>
        ),
      },
      {
        id: "type",
        header: "Type",
        cell: ({ row }) => (
          <Badge variant={fieldTypeVariant(row.original.fieldType)}>
            {FIELD_TYPE_LABELS[row.original.fieldType]}
          </Badge>
        ),
      },
      {
        id: "options",
        header: "Options",
        cell: ({ row }) =>
          isChoiceType(row.original.fieldType) ? (
            <span className="text-text-secondary tabular-nums">
              {row.original.options.length}
            </span>
          ) : (
            <span className="text-text-muted">—</span>
          ),
      },
      {
        id: "required",
        header: "Required",
        cell: ({ row }) =>
          row.original.isRequired ? (
            <Badge variant="warning">Required</Badge>
          ) : (
            <span className="text-text-muted">Optional</span>
          ),
      },
      {
        id: "usage",
        header: "Usage",
        cell: ({ row }) => (
          <span className="text-xs text-text-secondary tabular-nums whitespace-nowrap">
            {formatUsageLabel(row.original.usageCount)}
          </span>
        ),
      },
      {
        id: "sortOrder",
        header: "Order",
        cell: ({ row }) => (
          <span className="text-text-secondary tabular-nums">
            {row.original.sortOrder}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={row.original.archivedAt ? "neutral" : "success"}>
            {row.original.archivedAt ? "Archived" : "Active"}
          </Badge>
        ),
      },
    ],
    [],
  );

  const initialLoading =
    sessionQuery.isLoading || workspacesQuery.isLoading || fieldsQuery.isLoading;

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">
              Custom Fields
            </h1>
            <Badge variant="neutral">{fields.length}</Badge>
          </div>
          <p className="mt-1 text-xs text-text-secondary">
            Define structured tenant fields across companies, contacts, leads,
            and deals.
          </p>
        </div>
        {canManage ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => {
              setCreateError(null);
              setCreateOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Field
          </Button>
        ) : activeWorkspace ? (
          <Badge variant="neutral">{activeWorkspace.role}</Badge>
        ) : null}
      </header>

      {!canManage && activeWorkspace ? (
        <div
          data-testid="custom-fields-readonly-banner"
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
            create, edit, or archive custom field definitions.
          </span>
        </div>
      ) : null}

      {/* Entity Tabs + Archived toggle */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav
          aria-label="Entity type tabs"
          className="inline-flex flex-wrap gap-1 rounded-lg border border-border-subtle bg-muted p-1"
        >
          {ENTITY_TABS.map((tab) => {
            const isActive = tab.key === activeEntity;
            return (
              <button
                key={tab.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  drawer.close();
                  setPage(1);
                  void setEntityParam(tab.key);
                }}
                className={cn(
                  "aa-chip inline-flex h-10 items-center justify-center rounded-md px-3 text-xs font-medium cursor-pointer md:h-7",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                  isActive
                    ? "bg-surface text-text-primary shadow-xs"
                    : "text-text-secondary hover:text-text-primary",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-text-secondary">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => {
              setPage(1);
              void setIncludeArchived(event.target.checked);
            }}
            className="h-4 w-4 rounded-sm accent-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
          Show archived fields
        </label>
      </div>

      {fieldsQuery.error ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-xl border border-border-subtle bg-danger-bg p-4 text-xs text-danger-text"
        >
          <p className="font-semibold">Unable to load custom fields</p>
          <p className="mt-1">
            {fieldsQuery.error instanceof Error
              ? fieldsQuery.error.message
              : "Unexpected error."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="[&_tbody_tr]:[animation:aa-row-enter_var(--dur-row)_var(--ease-expo-out)_both]">
            <ResponsiveDataView<CustomFieldDefinitionDto>
              data={pagedFields}
              columns={columns}
              getRowId={(row) => row.id}
              ariaLabel="Custom field definitions"
              tableTestId="custom-fields-table"
              cardStackTestId="custom-fields-card-stack"
              loading={initialLoading}
              fetching={fieldsQuery.isFetching}
              selectedId={drawer.id}
              onRowSelect={(row) => drawer.openItem(row.id)}
          emptyState={
            <div className="space-y-3">
              <p className="text-sm font-medium text-text-primary">
                No custom fields defined for{" "}
                {ENTITY_TABS.find((t) => t.key === activeEntity)?.label ??
                  activeEntity}
              </p>
              <p className="text-xs text-text-secondary">
                Extend this record schema with tenant-specific attributes.
              </p>
              {canManage ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setCreateError(null);
                    setCreateOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Field
                </Button>
              ) : null}
            </div>
          }
          renderCard={(field) => (
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-text-primary">
                    {field.label}
                  </div>
                  <div className="truncate font-mono text-[11px] text-text-muted">
                    {field.fieldKey}
                  </div>
                </div>
                <Badge variant={field.archivedAt ? "neutral" : "success"}>
                  {field.archivedAt ? "Archived" : "Active"}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <Badge variant={fieldTypeVariant(field.fieldType)}>
                  {FIELD_TYPE_LABELS[field.fieldType]}
                </Badge>
                {field.isRequired ? (
                  <Badge variant="warning">Required</Badge>
                ) : null}
                {isChoiceType(field.fieldType) ? (
                  <span className="text-text-secondary tabular-nums">
                    {field.options.length} options
                  </span>
                ) : null}
                <span className="text-text-muted tabular-nums">
                  {formatUsageLabel(field.usageCount)}
                </span>
              </div>
            </div>
          )}
            />
          </div>
          {fields.length > 0 ? (
            <PaginationBar
              page={safePage}
              itemCount={pagedFields.length}
              pageSize={pageSize}
              pageSizeOptions={PAGE_SIZE_OPTIONS}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
              canPrevious={safePage > 1}
              canNext={safePage < totalPages}
              onFirst={() => setPage(1)}
              onPrevious={() => setPage(Math.max(1, safePage - 1))}
              onNext={() => setPage(Math.min(totalPages, safePage + 1))}
              loading={fieldsQuery.isFetching}
              totalCount={fields.length}
              testId="custom-fields-pagination-bar"
            />
          ) : null}
        </div>
      )}

      {/* Edit / Archive Drawer */}
      <DetailDrawer
        open={Boolean(drawer.id && selectedField)}
        onOpenChange={(open) => {
          if (!open) drawer.close();
        }}
        title={selectedField?.label ?? "Custom field"}
        description={selectedField?.fieldKey}
        headerBadge={
          selectedField ? (
            <Badge variant={selectedField.archivedAt ? "neutral" : "success"}>
              {selectedField.archivedAt ? "Archived" : "Active"}
            </Badge>
          ) : null
        }
        testId="custom-field-detail-drawer"
      >
        {selectedField ? (
          <CustomFieldDrawerEditor
            key={`${selectedField.id}-${selectedField.updatedAt}`}
            tenantId={tenantId}
            field={selectedField}
            canManage={canManage}
            onMutated={() => {
              void queryClient.invalidateQueries({
                queryKey: ["custom-fields", tenantId],
              });
            }}
            onArchived={() => {
              drawer.close();
              void queryClient.invalidateQueries({
                queryKey: ["custom-fields", tenantId],
              });
            }}
          />
        ) : null}
      </DetailDrawer>

      {/* Create Custom Field Dialog */}
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) setCreateError(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto p-4 sm:p-5">
          <DialogTitle>New Custom Field</DialogTitle>
          <DialogDescription className="mt-0.5 text-xs">
            Create a custom attribute for{" "}
            {ENTITY_TABS.find((t) => t.key === activeEntity)?.label ??
              activeEntity}
            .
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
              <div className="space-y-1">
                <label
                  htmlFor="create-cf-label"
                  className="block text-xs font-medium text-text-primary"
                >
                  Label
                </label>
                <input
                  id="create-cf-label"
                  type="text"
                  required
                  autoFocus
                  maxLength={80}
                  value={newLabel}
                  onChange={(event) => {
                    const nextLabel = event.target.value;
                    setNewLabel(nextLabel);
                    if (!newKeyTouched) {
                      setNewKey(slugifyFieldKey(nextLabel));
                    }
                  }}
                  placeholder="Industry Vertical"
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="create-cf-key"
                  className="block text-xs font-medium text-text-primary"
                >
                  Field key
                </label>
                <input
                  id="create-cf-key"
                  type="text"
                  required
                  maxLength={63}
                  pattern="[a-z][a-z0-9_]{1,62}"
                  value={newKey}
                  onChange={(event) => {
                    setNewKeyTouched(true);
                    setNewKey(
                      event.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9_]/g, ""),
                    );
                  }}
                  placeholder="industry_vertical"
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 font-mono text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label
                  htmlFor="create-cf-type"
                  className="block text-xs font-medium text-text-primary"
                >
                  Field type
                </label>
                <select
                  id="create-cf-type"
                  value={newType}
                  onChange={(event) =>
                    setNewType(event.target.value as CustomFieldType)
                  }
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                >
                  {customFieldTypeValues.map((t) => (
                    <option key={t} value={t}>
                      {FIELD_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="create-cf-sort"
                  className="block text-xs font-medium text-text-primary"
                >
                  Sort order
                </label>
                <input
                  id="create-cf-sort"
                  type="number"
                  min={0}
                  max={9999}
                  value={newSortOrder}
                  onChange={(event) => setNewSortOrder(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-medium text-text-primary">
              <span>Required on create</span>
              <input
                type="checkbox"
                checked={newRequired}
                onChange={(event) => setNewRequired(event.target.checked)}
                className="h-4 w-4 rounded-sm accent-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </label>

            <div className="space-y-1">
              <label
                htmlFor="create-cf-description"
                className="block text-xs font-medium text-text-primary"
              >
                Description (optional)
              </label>
              <textarea
                id="create-cf-description"
                rows={2}
                maxLength={240}
                value={newDescription}
                onChange={(event) => setNewDescription(event.target.value)}
                placeholder="Displayed as helper text in record forms."
                className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
              />
            </div>

            {isChoiceType(newType) ? (
              <OptionsEditor
                options={newOptions}
                disabled={createMutation.isPending}
                onChange={setNewOptions}
              />
            ) : null}

            <div className="flex justify-end gap-2 border-t border-border-subtle pt-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={createMutation.isPending || !newLabel.trim()}
              >
                {createMutation.isPending ? "Creating..." : "Create field"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function CustomFieldsSettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1600px] space-y-6">
          <div className="h-8 w-44 animate-pulse rounded bg-muted" />
          <div className="h-40 animate-pulse rounded-xl border border-border-subtle bg-surface" />
        </div>
      }
    >
      <CustomFieldsContent />
    </Suspense>
  );
}
