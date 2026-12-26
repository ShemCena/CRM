"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Activity,
  CalendarClock,
  CheckCircle2,
  Circle,
  Clock,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import { parseAsString, useQueryState } from "nuqs";
import { Suspense, useMemo, useState, type FormEvent } from "react";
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
import { useToast } from "@/components/ui/toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  activityTypeValues,
  taskPriorityValues,
  type ActivityType,
  type TaskPriority,
  type TaskStatus,
  type ThemePreference,
  type WorkspaceRole,
} from "@/db/schema/enums";
import { cn } from "@/lib/utils";
import type {
  ActivityDto,
  ActivityPageDto,
  ActivityParentType,
} from "@/modules/activities/dto";
import type { TaskDto, TaskPageDto } from "@/modules/tasks/dto";

type InboxTab =
  | "my_attention"
  | "due_today"
  | "overdue"
  | "high_priority"
  | "unassigned"
  | "snoozed"
  | "completed";

type FilterTab = InboxTab | "activities";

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
    userId?: string | null;
  } | null;
  user?: {
    id?: string | null;
  } | null;
}

interface EntityOption {
  id: string;
  label: string;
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

const INBOX_TABS: readonly { key: InboxTab; label: string }[] = [
  { key: "my_attention", label: "My Attention" },
  { key: "due_today", label: "Due Today" },
  { key: "overdue", label: "Overdue" },
  { key: "high_priority", label: "High Priority" },
  { key: "unassigned", label: "Unassigned" },
  { key: "snoozed", label: "Snoozed" },
  { key: "completed", label: "Completed" },
];

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

function isTaskSnoozed(task: TaskDto): boolean {
  if (!task.snoozedUntil) return false;
  const snoozeMs = new Date(task.snoozedUntil).getTime();
  return !Number.isNaN(snoozeMs) && snoozeMs > Date.now();
}

function isTaskDueToday(task: TaskDto): boolean {
  if (task.status !== "open" || !task.dueAt) return false;
  const due = new Date(task.dueAt);
  if (Number.isNaN(due.getTime())) return false;
  const now = new Date();
  return (
    due.getFullYear() === now.getFullYear() &&
    due.getMonth() === now.getMonth() &&
    due.getDate() === now.getDate()
  );
}

const PARENT_TYPE_LABELS: Record<ActivityParentType, string> = {
  company: "Company",
  contact: "Contact",
  lead: "Lead",
  deal: "Deal",
};

const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  note: "Note",
  call: "Call",
  email: "Email",
  meeting: "Meeting",
  status_change: "Status change",
};

function priorityBadgeVariant(priority: TaskPriority): BadgeVariant {
  if (priority === "urgent" || priority === "high") return "danger";
  if (priority === "medium") return "warning";
  return "neutral";
}

function activityTypeVariant(type: ActivityType): BadgeVariant {
  if (type === "call" || type === "meeting") return "accent";
  if (type === "email") return "success";
  if (type === "status_change") return "warning";
  return "neutral";
}

function renderActivityIcon(type: ActivityType) {
  switch (type) {
    case "call":
      return <Phone className="h-3.5 w-3.5" aria-hidden="true" />;
    case "email":
      return <Mail className="h-3.5 w-3.5" aria-hidden="true" />;
    case "meeting":
      return <Users className="h-3.5 w-3.5" aria-hidden="true" />;
    case "status_change":
      return <Activity className="h-3.5 w-3.5" aria-hidden="true" />;
    default:
      return <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalValue(localStr: string): string | null {
  const trimmed = localStr.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function getOverdueDays(task: TaskDto): number | null {
  if (task.status !== "open" || !task.dueAt) return null;
  const dueMs = new Date(task.dueAt).getTime();
  if (Number.isNaN(dueMs)) return null;
  const diffMs = Date.now() - dueMs;
  if (diffMs <= 0) return null;
  return Math.max(1, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

function resolveLinkedEntity(
  record: {
    companyId: string | null;
    contactId: string | null;
    leadId: string | null;
    dealId: string | null;
  },
  lookup: Record<ActivityParentType, Map<string, string>>,
): { type: ActivityParentType; id: string; label: string } | null {
  if (record.companyId) {
    return {
      type: "company",
      id: record.companyId,
      label:
        lookup.company.get(record.companyId) ??
        `Company ${record.companyId.slice(0, 8)}`,
    };
  }
  if (record.contactId) {
    return {
      type: "contact",
      id: record.contactId,
      label:
        lookup.contact.get(record.contactId) ??
        `Contact ${record.contactId.slice(0, 8)}`,
    };
  }
  if (record.leadId) {
    return {
      type: "lead",
      id: record.leadId,
      label:
        lookup.lead.get(record.leadId) ?? `Lead ${record.leadId.slice(0, 8)}`,
    };
  }
  if (record.dealId) {
    return {
      type: "deal",
      id: record.dealId,
      label:
        lookup.deal.get(record.dealId) ?? `Deal ${record.dealId.slice(0, 8)}`,
    };
  }
  return null;
}

function buildParentPayload(
  parentType: ActivityParentType | "",
  parentId: string,
): {
  companyId?: string | null;
  contactId?: string | null;
  leadId?: string | null;
  dealId?: string | null;
} {
  if (!parentType || !parentId) return {};
  if (parentType === "company") return { companyId: parentId };
  if (parentType === "contact") return { contactId: parentId };
  if (parentType === "lead") return { leadId: parentId };
  return { dealId: parentId };
}

function TaskDrawerEditor({
  tenantId,
  task,
  lookup,
  canWrite,
  canDelete,
  onToggleComplete,
  onSnooze3d,
  onUnsnooze,
  isToggling,
  isSnoozing,
  onMutated,
  onDeleted,
}: {
  tenantId: string;
  task: TaskDto;
  lookup: Record<ActivityParentType, Map<string, string>>;
  canWrite: boolean;
  canDelete: boolean;
  onToggleComplete: (task: TaskDto) => void;
  onSnooze3d: (task: TaskDto) => void;
  onUnsnooze: (task: TaskDto) => void;
  isToggling: boolean;
  isSnoozing: boolean;
  onMutated: () => void;
  onDeleted: () => void;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [dueAtLocal, setDueAtLocal] = useState(
    toDatetimeLocalValue(task.dueAt),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<ClientApiError | null>(null);

  const overdueDays = getOverdueDays(task);
  const linked = resolveLinkedEntity(task, lookup);

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      fetchJson<ApiSuccess<TaskDto>>(
        `/api/workspaces/${tenantId}/tasks/${task.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => {
      setFormError(null);
      setNotice("Task updated.");
      toast({
        title: `Updated "${title.trim() || task.title}"`,
        variant: "success",
      });
      onMutated();
    },
    onError: (err) => {
      setNotice(null);
      setFormError(
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to update task."),
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<{ deleted: boolean }>>(
        `/api/workspaces/${tenantId}/tasks/${task.id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setFormError(null);
      toast({
        title: `Deleted "${task.title}"`,
        variant: "success",
      });
      onDeleted();
    },
    onError: (err) => {
      setNotice(null);
      setFormError(
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to delete task."),
      );
    },
  });

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWrite || updateMutation.isPending) return;
    setFormError(null);
    setNotice(null);

    const patch: Record<string, unknown> = {};
    if (title.trim() !== task.title) patch.title = title.trim();
    if (description !== task.description) patch.description = description;
    if (priority !== task.priority) patch.priority = priority;
    if (status !== task.status) patch.status = status;
    const nextDueIso = dueAtLocal ? fromDatetimeLocalValue(dueAtLocal) : null;
    if (nextDueIso !== task.dueAt) patch.dueAt = nextDueIso;
    if (Object.keys(patch).length === 0) return;

    updateMutation.mutate(patch);
  };

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-muted p-3.5 text-xs">
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Status</dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <Badge
              variant={
                task.status === "completed"
                  ? "success"
                  : overdueDays
                    ? "danger"
                    : "accent"
              }
            >
              {task.status}
            </Badge>
            {overdueDays ? (
              <Badge variant="danger">{overdueDays}d overdue</Badge>
            ) : null}
            {isTaskSnoozed(task) ? (
              <Badge variant="warning">
                Snoozed until {formatDateTime(task.snoozedUntil)}
              </Badge>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Completed</dt>
          <dd className="mt-0.5 text-text-primary tabular-nums">
            {task.completedAt ? formatDateTime(task.completedAt) : "—"}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-[11px] font-medium text-text-muted">
            Linked record
          </dt>
          <dd className="mt-0.5 text-text-primary">
            {linked
              ? `${PARENT_TYPE_LABELS[linked.type]}: ${linked.label}`
              : "None"}
          </dd>
        </div>
      </dl>

      {canWrite ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={task.status === "completed" ? "secondary" : "primary"}
            size="sm"
            disabled={isToggling || isSnoozing}
            onClick={() => onToggleComplete(task)}
            className="flex-1"
          >
            {task.status === "completed" ? (
              <>
                <Circle className="h-3.5 w-3.5" aria-hidden="true" />
                Reopen task
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Mark completed
              </>
            )}
          </Button>
          {task.status === "open" ? (
            isTaskSnoozed(task) ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isToggling || isSnoozing}
                onClick={() => onUnsnooze(task)}
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                {isSnoozing ? "Unsnoozing..." : "Unsnooze"}
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isToggling || isSnoozing}
                onClick={() => onSnooze3d(task)}
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                {isSnoozing ? "Snoozing..." : "Snooze 3d"}
              </Button>
            )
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
            htmlFor="drawer-task-title"
            className="block text-xs font-medium text-text-primary"
          >
            Title
          </label>
          <input
            id="drawer-task-title"
            type="text"
            required
            maxLength={200}
            disabled={!canWrite || updateMutation.isPending}
            value={title}
            onChange={(event) => {
              setNotice(null);
              setTitle(event.target.value);
            }}
            className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="drawer-task-priority"
              className="block text-xs font-medium text-text-primary"
            >
              Priority
            </label>
            <select
              id="drawer-task-priority"
              disabled={!canWrite || updateMutation.isPending}
              value={priority}
              onChange={(event) => {
                setNotice(null);
                setPriority(event.target.value as TaskPriority);
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            >
              {taskPriorityValues.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="drawer-task-status"
              className="block text-xs font-medium text-text-primary"
            >
              Status
            </label>
            <select
              id="drawer-task-status"
              disabled={!canWrite || updateMutation.isPending}
              value={status}
              onChange={(event) => {
                setNotice(null);
                setStatus(event.target.value as TaskStatus);
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            >
              <option value="open">open</option>
              <option value="completed">completed</option>
              <option value="cancelled">cancelled</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="drawer-task-due"
            className="block text-xs font-medium text-text-primary"
          >
            Due date &amp; time
          </label>
          <input
            id="drawer-task-due"
            type="datetime-local"
            disabled={!canWrite || updateMutation.isPending}
            value={dueAtLocal}
            onChange={(event) => {
              setNotice(null);
              setDueAtLocal(event.target.value);
            }}
            className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="drawer-task-desc"
            className="block text-xs font-medium text-text-primary"
          >
            Description
          </label>
          <textarea
            id="drawer-task-desc"
            rows={4}
            maxLength={10000}
            disabled={!canWrite || updateMutation.isPending}
            value={description}
            onChange={(event) => {
              setNotice(null);
              setDescription(event.target.value);
            }}
            className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary sm:text-xs"
          />
        </div>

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
                Delete task &ldquo;{task.title}&rdquo;?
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
              Delete task
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ActivityDrawerEditor({
  tenantId,
  activity,
  lookup,
  canWrite,
  canDelete,
  onMutated,
  onDeleted,
}: {
  tenantId: string;
  activity: ActivityDto;
  lookup: Record<ActivityParentType, Map<string, string>>;
  canWrite: boolean;
  canDelete: boolean;
  onMutated: () => void;
  onDeleted: () => void;
}) {
  const { toast } = useToast();
  const [activityType, setActivityType] = useState<ActivityType>(
    activity.activityType,
  );
  const [subject, setSubject] = useState(activity.subject);
  const [body, setBody] = useState(activity.body);
  const [occurredAtLocal, setOccurredAtLocal] = useState(
    toDatetimeLocalValue(activity.occurredAt),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<ClientApiError | null>(null);

  const linked = resolveLinkedEntity(activity, lookup);

  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      fetchJson<ApiSuccess<ActivityDto>>(
        `/api/workspaces/${tenantId}/activities/${activity.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => {
      setFormError(null);
      setNotice("Activity updated.");
      toast({
        title: `Updated "${subject.trim() || activity.subject}"`,
        variant: "success",
      });
      onMutated();
    },
    onError: (err) => {
      setNotice(null);
      setFormError(
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to update activity."),
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<{ deleted: boolean }>>(
        `/api/workspaces/${tenantId}/activities/${activity.id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setFormError(null);
      toast({
        title: `Deleted "${activity.subject}"`,
        variant: "success",
      });
      onDeleted();
    },
    onError: (err) => {
      setNotice(null);
      setFormError(
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to delete activity."),
      );
    },
  });

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWrite || updateMutation.isPending) return;
    setFormError(null);
    setNotice(null);

    const patch: Record<string, unknown> = {};
    if (activityType !== activity.activityType) {
      patch.activityType = activityType;
    }
    if (subject.trim() !== activity.subject) patch.subject = subject.trim();
    if (body !== activity.body) patch.body = body;
    const nextOccurredIso = occurredAtLocal
      ? fromDatetimeLocalValue(occurredAtLocal)
      : null;
    if (nextOccurredIso && nextOccurredIso !== activity.occurredAt) {
      patch.occurredAt = nextOccurredIso;
    }
    if (Object.keys(patch).length === 0) return;

    updateMutation.mutate(patch);
  };

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-muted p-3.5 text-xs">
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Actor</dt>
          <dd className="mt-0.5 text-text-primary">
            {activity.actorName ?? "System"}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Occurred</dt>
          <dd className="mt-0.5 text-text-primary tabular-nums">
            {formatDateTime(activity.occurredAt)}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-[11px] font-medium text-text-muted">
            Parent record
          </dt>
          <dd className="mt-0.5 text-text-primary">
            {linked
              ? `${PARENT_TYPE_LABELS[linked.type]}: ${linked.label}`
              : "—"}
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
        </div>
      ) : null}

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="drawer-activity-type"
              className="block text-xs font-medium text-text-primary"
            >
              Type
            </label>
            <select
              id="drawer-activity-type"
              disabled={!canWrite || updateMutation.isPending}
              value={activityType}
              onChange={(event) => {
                setNotice(null);
                setActivityType(event.target.value as ActivityType);
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            >
              {activityTypeValues.map((t) => (
                <option key={t} value={t}>
                  {ACTIVITY_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="drawer-activity-occurred"
              className="block text-xs font-medium text-text-primary"
            >
              Occurred at
            </label>
            <input
              id="drawer-activity-occurred"
              type="datetime-local"
              disabled={!canWrite || updateMutation.isPending}
              value={occurredAtLocal}
              onChange={(event) => {
                setNotice(null);
                setOccurredAtLocal(event.target.value);
              }}
              className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="drawer-activity-subject"
            className="block text-xs font-medium text-text-primary"
          >
            Subject
          </label>
          <input
            id="drawer-activity-subject"
            type="text"
            required
            maxLength={200}
            disabled={!canWrite || updateMutation.isPending}
            value={subject}
            onChange={(event) => {
              setNotice(null);
              setSubject(event.target.value);
            }}
            className="block h-10 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary md:h-9 sm:text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="drawer-activity-body"
            className="block text-xs font-medium text-text-primary"
          >
            Notes
          </label>
          <textarea
            id="drawer-activity-body"
            rows={5}
            maxLength={10000}
            disabled={!canWrite || updateMutation.isPending}
            value={body}
            onChange={(event) => {
              setNotice(null);
              setBody(event.target.value);
            }}
            className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:bg-muted disabled:text-text-secondary sm:text-xs"
          />
        </div>

        {canWrite ? (
          <div className="flex justify-end pt-1">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={updateMutation.isPending || !subject.trim()}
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
                Delete activity &ldquo;{activity.subject}&rdquo;?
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
              Delete activity
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ActivitiesPageContent() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const drawer = useDrawerParam("id");

  const [filterParam, setFilterParam] = useQueryState(
    "filter",
    parseAsString
      .withDefault("my_attention")
      .withOptions({ history: "replace", shallow: true }),
  );
  const [newParam, setNewParam] = useQueryState(
    "new",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );
  const [activityTypeFilter, setActivityTypeFilter] = useQueryState(
    "activityType",
    parseAsString.withOptions({ history: "replace", shallow: true }),
  );

  const activeFilter: FilterTab =
    filterParam === "activities"
      ? "activities"
      : filterParam === "overdue"
        ? "overdue"
        : filterParam === "due_today"
          ? "due_today"
          : filterParam === "high_priority"
            ? "high_priority"
            : filterParam === "unassigned"
              ? "unassigned"
              : filterParam === "snoozed"
                ? "snoozed"
                : filterParam === "completed"
                  ? "completed"
                  : "my_attention";

  const isActivityLogView = activeFilter === "activities";
  const lastInboxTabRef = "my_attention" as const;

  const createTaskOpen = newParam === "1" || newParam === "task";
  const [logActivityOpenState, setLogActivityOpenState] = useState(false);
  const logActivityOpen = logActivityOpenState || newParam === "activity";
  const setLogActivityOpen = (open: boolean) => {
    setLogActivityOpenState(open);
    if (!open && newParam === "activity") {
      void setNewParam(null);
    }
  };

  // Create Task state
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskPriority, setTaskPriority] = useState<TaskPriority>("medium");
  const [taskDueLocal, setTaskDueLocal] = useState("");
  const [taskParentType, setTaskParentType] = useState<ActivityParentType | "">(
    "",
  );
  const [taskParentId, setTaskParentId] = useState("");
  const [taskError, setTaskError] = useState<ClientApiError | null>(null);

  // Log Activity state
  const [actType, setActType] = useState<ActivityType>("note");
  const [actSubject, setActSubject] = useState("");
  const [actBody, setActBody] = useState("");
  const [actOccurredLocal, setActOccurredLocal] = useState("");
  const [actParentType, setActParentType] =
    useState<ActivityParentType>("company");
  const [actParentId, setActParentId] = useState("");
  const [actError, setActError] = useState<ClientApiError | null>(null);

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
  const currentUserId =
    sessionQuery.data?.user?.id ?? sessionQuery.data?.session?.userId ?? null;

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

  // Entity lookups for human-readable linked records and creation selectors
  const companiesQuery = useQuery({
    queryKey: ["lookup-companies", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () =>
      fetchJson<ApiSuccess<{ items: Array<{ id: string; name: string }> }>>(
        `/api/workspaces/${tenantId}/companies?limit=100`,
      ),
  });

  const contactsQuery = useQuery({
    queryKey: ["lookup-contacts", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () =>
      fetchJson<
        ApiSuccess<{
          items: Array<{ id: string; firstName: string; lastName: string }>;
        }>
      >(`/api/workspaces/${tenantId}/contacts?limit=100`),
  });

  const leadsQuery = useQuery({
    queryKey: ["lookup-leads", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () =>
      fetchJson<
        ApiSuccess<{
          items: Array<{
            id: string;
            firstName: string;
            lastName: string;
            companyName: string | null;
          }>;
        }>
      >(`/api/workspaces/${tenantId}/leads?limit=100`),
  });

  const dealsQuery = useQuery({
    queryKey: ["lookup-deals", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () =>
      fetchJson<ApiSuccess<{ items: Array<{ id: string; title: string }> }>>(
        `/api/workspaces/${tenantId}/deals?limit=100`,
      ),
  });

  const entityOptions = useMemo<Record<ActivityParentType, EntityOption[]>>(
    () => ({
      company: (companiesQuery.data?.data.items ?? []).map((c) => ({
        id: c.id,
        label: c.name,
      })),
      contact: (contactsQuery.data?.data.items ?? []).map((c) => ({
        id: c.id,
        label: `${c.firstName} ${c.lastName}`.trim() || "Unnamed contact",
      })),
      lead: (leadsQuery.data?.data.items ?? []).map((l) => ({
        id: l.id,
        label:
          `${l.firstName} ${l.lastName}`.trim() +
          (l.companyName ? ` (${l.companyName})` : ""),
      })),
      deal: (dealsQuery.data?.data.items ?? []).map((d) => ({
        id: d.id,
        label: d.title,
      })),
    }),
    [
      companiesQuery.data,
      contactsQuery.data,
      leadsQuery.data,
      dealsQuery.data,
    ],
  );

  const entityLookup = useMemo<
    Record<ActivityParentType, Map<string, string>>
  >(
    () => ({
      company: new Map(entityOptions.company.map((o) => [o.id, o.label])),
      contact: new Map(entityOptions.contact.map((o) => [o.id, o.label])),
      lead: new Map(entityOptions.lead.map((o) => [o.id, o.label])),
      deal: new Map(entityOptions.deal.map((o) => [o.id, o.label])),
    }),
    [entityOptions],
  );

  // Task & Activity queries
  const taskQueryMode =
    activeFilter === "completed"
      ? "completed"
      : activeFilter === "overdue"
        ? "overdue"
        : "open";
  const isServerPaginatedTaskTab =
    activeFilter === "overdue" || activeFilter === "completed";

  const taskPagination = useCursorPagination({
    defaultLimit: 25,
    resetKey: `${tenantId}:${activeFilter}`,
  });

  const activityPagination = useCursorPagination({
    defaultLimit: 25,
    resetKey: `${tenantId}:${activityTypeFilter ?? ""}`,
  });

  const clientTaskResetKey = `${tenantId}:${activeFilter}:${taskPagination.limit}`;
  const [clientTaskPageState, setClientTaskPageState] = useState<{
    key: string;
    page: number;
  }>(() => ({ key: clientTaskResetKey, page: 1 }));

  const effectiveTaskLimit = isServerPaginatedTaskTab
    ? taskPagination.limit
    : 100;
  const effectiveTaskCursor = isServerPaginatedTaskTab
    ? taskPagination.cursor
    : null;

  const tasksQuery = useQuery({
    queryKey: [
      "tasks",
      tenantId,
      taskQueryMode,
      effectiveTaskLimit,
      effectiveTaskCursor ?? "",
    ],
    enabled: Boolean(tenantId) && !isActivityLogView,
    placeholderData: isServerPaginatedTaskTab ? keepPreviousData : undefined,
    queryFn: () => {
      const params = new URLSearchParams();
      params.set("limit", String(effectiveTaskLimit));
      if (effectiveTaskCursor) params.set("cursor", effectiveTaskCursor);
      if (taskQueryMode === "overdue") {
        params.set("status", "open");
        params.set("overdueOnly", "true");
      } else if (taskQueryMode === "completed") {
        params.set("status", "completed");
      } else {
        params.set("status", "open");
      }
      return fetchJson<ApiSuccess<TaskPageDto>>(
        `/api/workspaces/${tenantId}/tasks?${params.toString()}`,
      );
    },
  });

  const activitiesQuery = useQuery({
    queryKey: [
      "activities",
      tenantId,
      activityTypeFilter ?? "",
      activityPagination.limit,
      activityPagination.cursor ?? "",
    ],
    enabled: Boolean(tenantId) && isActivityLogView,
    placeholderData: keepPreviousData,
    queryFn: () => {
      const params = new URLSearchParams();
      params.set("limit", String(activityPagination.limit));
      if (activityPagination.cursor) {
        params.set("cursor", activityPagination.cursor);
      }
      if (activityTypeFilter) params.set("activityType", activityTypeFilter);
      return fetchJson<ApiSuccess<ActivityPageDto>>(
        `/api/workspaces/${tenantId}/activities?${params.toString()}`,
      );
    },
  });

  const rawTasks = useMemo(
    () => tasksQuery.data?.data.items ?? [],
    [tasksQuery.data],
  );

  const { tasks, snoozedHiddenCount } = useMemo(() => {
    if (activeFilter === "completed") {
      return { tasks: rawTasks, snoozedHiddenCount: 0 };
    }
    if (activeFilter === "snoozed") {
      return {
        tasks: rawTasks.filter((task) => isTaskSnoozed(task)),
        snoozedHiddenCount: 0,
      };
    }

    const filterMatch = (task: TaskDto): boolean => {
      if (activeFilter === "overdue") return true;
      if (activeFilter === "due_today") return isTaskDueToday(task);
      if (activeFilter === "high_priority") {
        return task.priority === "high" || task.priority === "urgent";
      }
      if (activeFilter === "unassigned") return !task.ownerUserId;
      // my_attention: assigned to me, overdue, or high/urgent priority
      const assignedToMe =
        Boolean(currentUserId) && task.ownerUserId === currentUserId;
      const isUrgentOrHigh =
        task.priority === "high" || task.priority === "urgent";
      return assignedToMe || Boolean(getOverdueDays(task)) || isUrgentOrHigh;
    };

    const matching = rawTasks.filter(filterMatch);
    const active: TaskDto[] = [];
    let hidden = 0;
    for (const task of matching) {
      if (isTaskSnoozed(task)) {
        hidden += 1;
      } else {
        active.push(task);
      }
    }
    return { tasks: active, snoozedHiddenCount: hidden };
  }, [rawTasks, activeFilter, currentUserId]);

  const clientTaskTotalPages = Math.max(
    1,
    Math.ceil(tasks.length / taskPagination.limit),
  );
  const activeClientTaskState =
    clientTaskPageState.key === clientTaskResetKey
      ? clientTaskPageState
      : { key: clientTaskResetKey, page: 1 };
  const clientTaskPage = Math.min(
    activeClientTaskState.page,
    clientTaskTotalPages,
  );
  const visibleTasks = useMemo(
    () =>
      isServerPaginatedTaskTab
        ? tasks
        : tasks.slice(
            (clientTaskPage - 1) * taskPagination.limit,
            clientTaskPage * taskPagination.limit,
          ),
    [isServerPaginatedTaskTab, tasks, clientTaskPage, taskPagination.limit],
  );

  const activities = useMemo(
    () => activitiesQuery.data?.data.items ?? [],
    [activitiesQuery.data],
  );

  const selectedTaskFromList = useMemo(
    () =>
      !isActivityLogView
        ? (rawTasks.find((t) => t.id === drawer.id) ?? null)
        : null,
    [isActivityLogView, rawTasks, drawer.id],
  );

  const selectedTaskDetailQuery = useQuery({
    queryKey: ["task-detail", tenantId, drawer.id],
    enabled: Boolean(
      tenantId && !isActivityLogView && drawer.id && !selectedTaskFromList,
    ),
    queryFn: () =>
      fetchJson<ApiSuccess<TaskDto>>(
        `/api/workspaces/${tenantId}/tasks/${drawer.id}`,
      ),
  });

  const selectedTask =
    selectedTaskFromList ??
    (!isActivityLogView ? (selectedTaskDetailQuery.data?.data ?? null) : null);

  const selectedActivityFromList = useMemo(
    () =>
      isActivityLogView
        ? (activities.find((a) => a.id === drawer.id) ?? null)
        : null,
    [isActivityLogView, activities, drawer.id],
  );

  const selectedActivityDetailQuery = useQuery({
    queryKey: ["activity-detail", tenantId, drawer.id],
    enabled: Boolean(
      tenantId && isActivityLogView && drawer.id && !selectedActivityFromList,
    ),
    queryFn: () =>
      fetchJson<ApiSuccess<ActivityDto>>(
        `/api/workspaces/${tenantId}/activities/${drawer.id}`,
      ),
  });

  const selectedActivity =
    selectedActivityFromList ??
    (isActivityLogView
      ? (selectedActivityDetailQuery.data?.data ?? null)
      : null);

  const invalidateTaskViews = () => {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tasks", tenantId] }),
      queryClient.invalidateQueries({
        queryKey: ["workspace-dashboard", tenantId],
      }),
      queryClient.invalidateQueries({
        queryKey: ["workspace-dashboard-counts", tenantId],
      }),
    ]);
  };

  const toggleTaskMutation = useMutation({
    mutationFn: async (task: TaskDto) => {
      const nextStatus: TaskStatus =
        task.status === "completed" ? "open" : "completed";
      await fetchJson<ApiSuccess<TaskDto>>(
        `/api/workspaces/${tenantId}/tasks/${task.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      return { task, previousStatus: task.status, nextStatus };
    },
    onSuccess: ({ task, previousStatus, nextStatus }) => {
      invalidateTaskViews();
      toast({
        title:
          nextStatus === "completed" ? "Task completed" : "Task reopened",
        description: task.title,
        variant: "success",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              await fetchJson<ApiSuccess<TaskDto>>(
                `/api/workspaces/${tenantId}/tasks/${task.id}`,
                {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ status: previousStatus }),
                },
              );
              invalidateTaskViews();
            } catch (err) {
              toast({
                title: "Could not undo task update",
                description:
                  err instanceof Error ? err.message : "Unexpected error.",
                variant: "error",
              });
            }
          },
        },
      });
    },
    onError: (err) => {
      toast({
        title: "Could not update task",
        description:
          err instanceof Error ? err.message : "Unexpected error.",
        variant: "error",
      });
    },
  });

  const snoozeTaskMutation = useMutation({
    mutationFn: async (task: TaskDto) => {
      const snoozedUntil = addDaysIso(3);
      await fetchJson<ApiSuccess<TaskDto>>(
        `/api/workspaces/${tenantId}/tasks/${task.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ snoozedUntil }),
        },
      );
      return { task, previousSnoozedUntil: task.snoozedUntil };
    },
    onSuccess: ({ task, previousSnoozedUntil }) => {
      invalidateTaskViews();
      toast({
        title: "Task snoozed for 3 days",
        description: task.title,
        variant: "info",
        undo: {
          label: "Undo",
          onUndo: async () => {
            try {
              await fetchJson<ApiSuccess<TaskDto>>(
                `/api/workspaces/${tenantId}/tasks/${task.id}`,
                {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    snoozedUntil: previousSnoozedUntil,
                  }),
                },
              );
              invalidateTaskViews();
            } catch (err) {
              toast({
                title: "Could not undo snooze",
                description:
                  err instanceof Error ? err.message : "Unexpected error.",
                variant: "error",
              });
            }
          },
        },
      });
    },
    onError: (err) => {
      toast({
        title: "Could not snooze task",
        description:
          err instanceof Error ? err.message : "Unexpected error.",
        variant: "error",
      });
    },
  });

  const unsnoozeTaskMutation = useMutation({
    mutationFn: async (task: TaskDto) => {
      await fetchJson<ApiSuccess<TaskDto>>(
        `/api/workspaces/${tenantId}/tasks/${task.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ snoozedUntil: null }),
        },
      );
      return task;
    },
    onSuccess: (task) => {
      invalidateTaskViews();
      toast({
        title: "Task unsnoozed",
        description: task.title,
        variant: "success",
      });
    },
    onError: (err) => {
      toast({
        title: "Could not unsnooze task",
        description:
          err instanceof Error ? err.message : "Unexpected error.",
        variant: "error",
      });
    },
  });

  const createTaskMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      fetchJson<ApiSuccess<TaskDto>>(`/api/workspaces/${tenantId}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setTaskError(null);
      setTaskTitle("");
      setTaskDescription("");
      setTaskPriority("medium");
      setTaskDueLocal("");
      setTaskParentType("");
      setTaskParentId("");
      void setNewParam(null);
      invalidateTaskViews();
      toast({
        title: `Created task "${res.data.title}"`,
        variant: "success",
      });
      if (isActivityLogView) {
        void setFilterParam(lastInboxTabRef);
      }
    },
    onError: (err) => {
      setTaskError(
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to create task."),
      );
    },
  });

  const createActivityMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      fetchJson<ApiSuccess<ActivityDto>>(
        `/api/workspaces/${tenantId}/activities`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (res) => {
      setActError(null);
      setActType("note");
      setActSubject("");
      setActBody("");
      setActOccurredLocal("");
      setActParentId("");
      setLogActivityOpen(false);
      void queryClient.invalidateQueries({
        queryKey: ["activities", tenantId],
      });
      toast({
        title: `Logged ${ACTIVITY_TYPE_LABELS[res.data.activityType].toLowerCase()}`,
        description: res.data.subject,
        variant: "success",
      });
      void setFilterParam("activities");
    },
    onError: (err) => {
      setActError(
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to log activity."),
      );
    },
  });

  const taskColumns = useMemo<ColumnDef<TaskDto, unknown>[]>(
    () => [
      {
        id: "toggle",
        header: "Done",
        cell: ({ row }) => {
          const isCompleted = row.original.status === "completed";
          return (
            <button
              type="button"
              disabled={!canWrite || toggleTaskMutation.isPending}
              aria-label={
                isCompleted
                  ? `Reopen task ${row.original.title}`
                  : `Complete task ${row.original.title}`
              }
              onClick={(event) => {
                event.stopPropagation();
                toggleTaskMutation.mutate(row.original);
              }}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-40"
            >
              {isCompleted ? (
                <CheckCircle2
                  className="h-4 w-4 text-success-text"
                  aria-hidden="true"
                />
              ) : (
                <Circle className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          );
        },
      },
      {
        id: "title",
        header: "Task",
        cell: ({ row }) => {
          const isCompleted = row.original.status === "completed";
          const linked = resolveLinkedEntity(row.original, entityLookup);
          return (
            <div className="min-w-0 max-w-80">
              <div
                className={cn(
                  "truncate font-medium",
                  isCompleted
                    ? "text-text-muted line-through"
                    : "text-text-primary",
                )}
              >
                {row.original.title}
              </div>
              {linked ? (
                <div className="truncate text-[11px] text-text-secondary">
                  {PARENT_TYPE_LABELS[linked.type]}: {linked.label}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "priority",
        header: "Priority",
        cell: ({ row }) => (
          <Badge variant={priorityBadgeVariant(row.original.priority)}>
            {row.original.priority}
          </Badge>
        ),
      },
      {
        id: "due",
        header: "Due / Age",
        cell: ({ row }) => {
          const overdueDays = getOverdueDays(row.original);
          return (
            <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
              <span className="text-text-secondary tabular-nums">
                {formatDateTime(
                  row.original.status === "completed"
                    ? row.original.completedAt
                    : row.original.dueAt,
                )}
              </span>
              {overdueDays ? (
                <Badge variant="danger">{overdueDays}d overdue</Badge>
              ) : null}
            </div>
          );
        },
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
      {
        id: "actions",
        header: "Actions",
        cell: ({ row }) => {
          if (!canWrite || row.original.status !== "open") return null;
          return (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={
                  toggleTaskMutation.isPending || snoozeTaskMutation.isPending
                }
                onClick={(event) => {
                  event.stopPropagation();
                  toggleTaskMutation.mutate(row.original);
                }}
                className="h-7 px-2 text-[11px]"
              >
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Complete
              </Button>
              {isTaskSnoozed(row.original) ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={
                    toggleTaskMutation.isPending ||
                    snoozeTaskMutation.isPending ||
                    unsnoozeTaskMutation.isPending
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    unsnoozeTaskMutation.mutate(row.original);
                  }}
                  className="h-7 px-2 text-[11px]"
                >
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Unsnooze
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={
                    toggleTaskMutation.isPending ||
                    snoozeTaskMutation.isPending ||
                    unsnoozeTaskMutation.isPending
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    snoozeTaskMutation.mutate(row.original);
                  }}
                  className="h-7 px-2 text-[11px]"
                >
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Snooze 3d
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [
      canWrite,
      entityLookup,
      toggleTaskMutation,
      snoozeTaskMutation,
      unsnoozeTaskMutation,
    ],
  );

  const activityColumns = useMemo<ColumnDef<ActivityDto, unknown>[]>(
    () => [
      {
        id: "type",
        header: "Type",
        cell: ({ row }) => (
          <Badge
            variant={activityTypeVariant(row.original.activityType)}
            className="gap-1"
          >
            {renderActivityIcon(row.original.activityType)}
            {ACTIVITY_TYPE_LABELS[row.original.activityType]}
          </Badge>
        ),
      },
      {
        id: "subject",
        header: "Subject",
        cell: ({ row }) => {
          const linked = resolveLinkedEntity(row.original, entityLookup);
          return (
            <div className="min-w-0 max-w-96">
              <div className="truncate font-medium text-text-primary">
                {row.original.subject}
              </div>
              {linked ? (
                <div className="truncate text-[11px] text-text-secondary">
                  {PARENT_TYPE_LABELS[linked.type]}: {linked.label}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "actor",
        header: "Actor",
        cell: ({ row }) => (
          <span className="text-text-secondary whitespace-nowrap">
            {row.original.actorName ?? "System"}
          </span>
        ),
      },
      {
        id: "occurredAt",
        header: "Occurred",
        cell: ({ row }) => (
          <span className="text-text-secondary tabular-nums whitespace-nowrap">
            {formatDateTime(row.original.occurredAt)}
          </span>
        ),
      },
    ],
    [entityLookup],
  );

  const handleCreateTaskSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWrite || createTaskMutation.isPending) return;
    setTaskError(null);
    createTaskMutation.mutate({
      title: taskTitle.trim(),
      description: taskDescription,
      priority: taskPriority,
      dueAt: taskDueLocal ? fromDatetimeLocalValue(taskDueLocal) : null,
      ...buildParentPayload(taskParentType, taskParentId),
    });
  };

  const handleOpenLogActivity = () => {
    setActError(null);
    const firstOption = entityOptions[actParentType][0];
    if (!actParentId && firstOption) {
      setActParentId(firstOption.id);
    }
    setLogActivityOpen(true);
  };

  const handleLogActivitySubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWrite || createActivityMutation.isPending) return;
    setActError(null);
    if (!actParentId) {
      setActError(
        new ClientApiError(400, "Select a parent record to link this activity."),
      );
      return;
    }
    const occurredIso = actOccurredLocal
      ? fromDatetimeLocalValue(actOccurredLocal)
      : undefined;
    createActivityMutation.mutate({
      activityType: actType,
      subject: actSubject.trim(),
      body: actBody,
      ...(occurredIso ? { occurredAt: occurredIso } : {}),
      ...buildParentPayload(actParentType, actParentId),
    });
  };

  const initialLoading =
    sessionQuery.isLoading ||
    workspacesQuery.isLoading ||
    (activeFilter === "activities"
      ? activitiesQuery.isLoading
      : tasksQuery.isLoading);

  const currentCount =
    activeFilter === "activities" ? activities.length : tasks.length;

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5">
      {/* Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">
              Activities &amp; Tasks
            </h1>
            <Badge variant="neutral">{currentCount}</Badge>
          </div>
          <p className="mt-1 text-xs text-text-secondary">
            Triage overdue follow-ups, complete tasks, and log customer
            interactions.
          </p>
        </div>

        {canWrite ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleOpenLogActivity}
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              Log Activity
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setTaskError(null);
                void setNewParam("1");
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Task
            </Button>
          </div>
        ) : null}
      </header>

      {/* Top-level View Separation: Tasks Inbox vs Activity Log */}
      <div className="space-y-3 border-b border-border-subtle pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="tablist"
            aria-label="Activities workspace view"
            className="inline-flex w-fit rounded-lg border border-border-subtle bg-muted p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isActivityLogView}
              onClick={() => {
                drawer.close();
                if (isActivityLogView) void setFilterParam(lastInboxTabRef);
              }}
              className={cn(
                "aa-tab aa-chip inline-flex h-9 cursor-pointer items-center justify-center rounded-md px-3.5 text-xs font-semibold md:h-7",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                !isActivityLogView
                  ? "bg-surface text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary",
              )}
            >
              Tasks Inbox
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isActivityLogView}
              onClick={() => {
                drawer.close();
                void setFilterParam("activities");
              }}
              className={cn(
                "aa-tab aa-chip inline-flex h-9 cursor-pointer items-center justify-center rounded-md px-3.5 text-xs font-semibold md:h-7",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                isActivityLogView
                  ? "bg-surface text-text-primary shadow-xs"
                  : "text-text-secondary hover:text-text-primary",
              )}
            >
              Activity Log
            </button>
          </div>

          {!isActivityLogView && snoozedHiddenCount > 0 ? (
            <span className="text-[11px] text-text-muted tabular-nums">
              {snoozedHiddenCount} snoozed{" "}
              {snoozedHiddenCount === 1 ? "task" : "tasks"} hidden
            </span>
          ) : null}
        </div>

        {isActivityLogView ? (
          <nav
            aria-label="Activity type filters"
            className="flex flex-wrap items-center gap-1.5"
          >
            <button
              type="button"
              aria-pressed={!activityTypeFilter}
              onClick={() => void setActivityTypeFilter(null)}
              className={cn(
                "aa-chip inline-flex h-9 cursor-pointer items-center justify-center rounded-md border px-2.5 text-xs font-medium md:h-7",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                !activityTypeFilter
                  ? "border-border-strong bg-accent-subtle text-accent-text"
                  : "border-border-subtle bg-surface text-text-secondary hover:bg-muted hover:text-text-primary",
              )}
            >
              All
            </button>
            {activityTypeValues.map((type) => {
              const isActive = activityTypeFilter === type;
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => void setActivityTypeFilter(type)}
                  className={cn(
                    "aa-chip inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2.5 text-xs font-medium md:h-7",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    isActive
                      ? "border-border-strong bg-accent-subtle text-accent-text"
                      : "border-border-subtle bg-surface text-text-secondary hover:bg-muted hover:text-text-primary",
                  )}
                >
                  {renderActivityIcon(type)}
                  {ACTIVITY_TYPE_LABELS[type]}
                </button>
              );
            })}
          </nav>
        ) : (
          <nav
            aria-label="Tasks inbox filters"
            className="flex flex-wrap items-center gap-1.5"
          >
            {INBOX_TABS.map((tab) => {
              const isActive = tab.key === activeFilter;
              return (
                <button
                  key={tab.key}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => {
                    drawer.close();
                    void setFilterParam(tab.key);
                  }}
                  className={cn(
                    "aa-chip inline-flex h-9 cursor-pointer items-center justify-center rounded-md border px-2.5 text-xs font-medium md:h-7",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    isActive
                      ? "border-border-strong bg-accent-subtle text-accent-text"
                      : "border-border-subtle bg-surface text-text-secondary hover:bg-muted hover:text-text-primary",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Main Content */}
      {activeFilter !== "activities" ? (
        tasksQuery.error ? (
          <div
            role="alert"
            className="aa-banner-enter rounded-xl border border-border-subtle bg-danger-bg p-4 text-xs text-danger-text"
          >
            <p className="font-semibold">Unable to load tasks</p>
            <p className="mt-1">
              {tasksQuery.error instanceof Error
                ? tasksQuery.error.message
                : "Unexpected error."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="[&_tbody_tr]:[animation:aa-row-enter_var(--dur-row)_var(--ease-expo-out)_both]">
              <ResponsiveDataView<TaskDto>
                data={visibleTasks}
                columns={taskColumns}
                getRowId={(row) => row.id}
                ariaLabel="Tasks list"
                tableTestId="tasks-table"
                cardStackTestId="tasks-card-stack"
                loading={initialLoading}
                fetching={
                  isServerPaginatedTaskTab && tasksQuery.isPlaceholderData
                }
                selectedId={drawer.id}
                onRowSelect={(row) => drawer.openItem(row.id)}
            emptyState={
              <div className="space-y-3">
                <p className="text-sm font-medium text-text-primary">
                  {activeFilter === "overdue"
                    ? "All caught up — no overdue tasks"
                    : activeFilter === "due_today"
                      ? "Nothing due today"
                      : activeFilter === "high_priority"
                        ? "No high-priority tasks"
                        : activeFilter === "unassigned"
                          ? "No unassigned tasks"
                          : activeFilter === "completed"
                            ? "No completed tasks yet"
                            : "Your attention inbox is clear"}
                </p>
                <p className="text-xs text-text-secondary">
                  {activeFilter === "overdue"
                    ? "Overdue follow-ups will surface here automatically."
                    : activeFilter === "due_today"
                      ? "Tasks scheduled for today will appear here."
                      : activeFilter === "high_priority"
                        ? "High and urgent tasks will appear here."
                        : activeFilter === "unassigned"
                          ? "Open tasks without an owner will appear here."
                          : activeFilter === "completed"
                            ? "Complete tasks to see them archived here."
                            : "Assigned, overdue, and high-priority tasks surface here."}
                </p>
                {canWrite ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setTaskError(null);
                      void setNewParam("1");
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    New Task
                  </Button>
                ) : null}
              </div>
            }
            renderCard={(task) => {
              const isCompleted = task.status === "completed";
              const overdueDays = getOverdueDays(task);
              const linked = resolveLinkedEntity(task, entityLookup);
              return (
                <div className="space-y-2">
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      disabled={!canWrite || toggleTaskMutation.isPending}
                      aria-label={
                        isCompleted
                          ? `Reopen task ${task.title}`
                          : `Complete task ${task.title}`
                      }
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleTaskMutation.mutate(task);
                      }}
                      className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-muted text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-40"
                    >
                      {isCompleted ? (
                        <CheckCircle2
                          className="h-4 w-4 text-success-text"
                          aria-hidden="true"
                        />
                      ) : (
                        <Circle className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div
                        className={cn(
                          "text-sm font-semibold",
                          isCompleted
                            ? "text-text-muted line-through"
                            : "text-text-primary",
                        )}
                      >
                        {task.title}
                      </div>
                      {linked ? (
                        <div className="mt-0.5 truncate text-xs text-text-secondary">
                          {PARENT_TYPE_LABELS[linked.type]}: {linked.label}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={priorityBadgeVariant(task.priority)}>
                        {task.priority}
                      </Badge>
                      {overdueDays ? (
                        <Badge variant="danger">{overdueDays}d overdue</Badge>
                      ) : null}
                    </div>
                    <span className="text-text-muted">
                      {formatDateTime(
                        isCompleted ? task.completedAt : task.dueAt,
                      )}
                    </span>
                  </div>
                  {canWrite && !isCompleted ? (
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={
                          toggleTaskMutation.isPending ||
                          snoozeTaskMutation.isPending
                        }
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleTaskMutation.mutate(task);
                        }}
                        className="h-8 px-2.5 text-[11px]"
                      >
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Complete
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={
                          toggleTaskMutation.isPending ||
                          snoozeTaskMutation.isPending
                        }
                        onClick={(event) => {
                          event.stopPropagation();
                          snoozeTaskMutation.mutate(task);
                        }}
                        className="h-8 px-2 text-[11px]"
                      >
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        Snooze 3d
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            }}
              />
            </div>
            {isServerPaginatedTaskTab ? (
              tasks.length > 0 || taskPagination.canPrevious ? (
                <PaginationBar
                  page={taskPagination.page}
                  itemCount={tasks.length}
                  pageSize={taskPagination.limit}
                  onPageSizeChange={taskPagination.setLimit}
                  canPrevious={taskPagination.canPrevious}
                  canNext={Boolean(tasksQuery.data?.data.nextCursor)}
                  onFirst={taskPagination.goFirst}
                  onPrevious={taskPagination.goPrevious}
                  onNext={() =>
                    taskPagination.goNext(tasksQuery.data?.data.nextCursor)
                  }
                  loading={
                    tasksQuery.isPlaceholderData || tasksQuery.isFetching
                  }
                  testId="tasks-pagination-bar"
                />
              ) : null
            ) : tasks.length > 0 ? (
              <PaginationBar
                page={clientTaskPage}
                itemCount={visibleTasks.length}
                pageSize={taskPagination.limit}
                onPageSizeChange={taskPagination.setLimit}
                canPrevious={clientTaskPage > 1}
                canNext={clientTaskPage < clientTaskTotalPages}
                onFirst={() =>
                  setClientTaskPageState({
                    key: clientTaskResetKey,
                    page: 1,
                  })
                }
                onPrevious={() =>
                  setClientTaskPageState({
                    key: clientTaskResetKey,
                    page: Math.max(1, clientTaskPage - 1),
                  })
                }
                onNext={() =>
                  setClientTaskPageState({
                    key: clientTaskResetKey,
                    page: Math.min(clientTaskTotalPages, clientTaskPage + 1),
                  })
                }
                loading={tasksQuery.isFetching}
                totalCount={tasks.length}
                filteredNote={
                  tasksQuery.data?.data.nextCursor
                    ? "Filtered from first 100 open tasks"
                    : undefined
                }
                testId="tasks-pagination-bar"
              />
            ) : null}
          </div>
        )
      ) : activitiesQuery.error ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-xl border border-border-subtle bg-danger-bg p-4 text-xs text-danger-text"
        >
          <p className="font-semibold">Unable to load activities</p>
          <p className="mt-1">
            {activitiesQuery.error instanceof Error
              ? activitiesQuery.error.message
              : "Unexpected error."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="[&_tbody_tr]:[animation:aa-row-enter_var(--dur-row)_var(--ease-expo-out)_both]">
            <ResponsiveDataView<ActivityDto>
              data={activities}
              columns={activityColumns}
              getRowId={(row) => row.id}
              ariaLabel="Activity log"
              tableTestId="activities-table"
              cardStackTestId="activities-card-stack"
              loading={initialLoading}
              fetching={activitiesQuery.isPlaceholderData}
              selectedId={drawer.id}
              onRowSelect={(row) => drawer.openItem(row.id)}
            emptyState={
              <div className="space-y-3">
                <p className="text-sm font-medium text-text-primary">
                  No logged activities yet
                </p>
                <p className="text-xs text-text-secondary">
                  Record calls, emails, meetings, or notes against any CRM record.
                </p>
                {canWrite ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={handleOpenLogActivity}
                  >
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    Log Activity
                  </Button>
                ) : null}
              </div>
            }
          renderCard={(activity) => {
            const linked = resolveLinkedEntity(activity, entityLookup);
            return (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge
                    variant={activityTypeVariant(activity.activityType)}
                    className="gap-1"
                  >
                    {renderActivityIcon(activity.activityType)}
                    {ACTIVITY_TYPE_LABELS[activity.activityType]}
                  </Badge>
                  <span className="text-[11px] text-text-muted tabular-nums">
                    {formatDateTime(activity.occurredAt)}
                  </span>
                </div>
                <div className="text-sm font-semibold text-text-primary">
                  {activity.subject}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
                  <span>
                    {linked
                      ? `${PARENT_TYPE_LABELS[linked.type]}: ${linked.label}`
                      : "—"}
                  </span>
                  <span className="text-[11px] text-text-muted">
                    {activity.actorName ?? "System"}
                  </span>
                </div>
              </div>
            );
          }}
            />
          </div>
          {activities.length > 0 || activityPagination.canPrevious ? (
            <PaginationBar
              page={activityPagination.page}
              itemCount={activities.length}
              pageSize={activityPagination.limit}
              onPageSizeChange={activityPagination.setLimit}
              canPrevious={activityPagination.canPrevious}
              canNext={Boolean(activitiesQuery.data?.data.nextCursor)}
              onFirst={activityPagination.goFirst}
              onPrevious={activityPagination.goPrevious}
              onNext={() =>
                activityPagination.goNext(
                  activitiesQuery.data?.data.nextCursor,
                )
              }
              loading={
                activitiesQuery.isPlaceholderData || activitiesQuery.isFetching
              }
              testId="activities-pagination-bar"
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
        title={
          selectedTask?.title ??
          selectedActivity?.subject ??
          (activeFilter === "activities" ? "Activity details" : "Task details")
        }
        description={
          selectedTask
            ? `Task · ${selectedTask.priority} priority`
            : selectedActivity
              ? ACTIVITY_TYPE_LABELS[selectedActivity.activityType]
              : undefined
        }
        headerBadge={
          selectedTask ? (
            <Badge variant={priorityBadgeVariant(selectedTask.priority)}>
              {selectedTask.priority}
            </Badge>
          ) : selectedActivity ? (
            <Badge variant={activityTypeVariant(selectedActivity.activityType)}>
              {ACTIVITY_TYPE_LABELS[selectedActivity.activityType]}
            </Badge>
          ) : null
        }
        testId="activity-task-detail-drawer"
      >
        {selectedTask ? (
          <TaskDrawerEditor
            key={`${selectedTask.id}-${selectedTask.updatedAt}`}
            tenantId={tenantId}
            task={selectedTask}
            lookup={entityLookup}
            canWrite={canWrite}
            canDelete={canDelete}
            isToggling={toggleTaskMutation.isPending}
            isSnoozing={snoozeTaskMutation.isPending}
            onToggleComplete={(t) => toggleTaskMutation.mutate(t)}
            onSnooze3d={(t) => snoozeTaskMutation.mutate(t)}
            onUnsnooze={(t) => unsnoozeTaskMutation.mutate(t)}
            onMutated={() => {
              invalidateTaskViews();
              void queryClient.invalidateQueries({
                queryKey: ["task-detail", tenantId, selectedTask.id],
              });
            }}
            onDeleted={() => {
              drawer.close();
              invalidateTaskViews();
            }}
          />
        ) : selectedActivity ? (
          <ActivityDrawerEditor
            key={`${selectedActivity.id}-${selectedActivity.updatedAt}`}
            tenantId={tenantId}
            activity={selectedActivity}
            lookup={entityLookup}
            canWrite={canWrite}
            canDelete={canDelete}
            onMutated={() => {
              void queryClient.invalidateQueries({
                queryKey: ["activities", tenantId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["activity-detail", tenantId, selectedActivity.id],
              });
            }}
            onDeleted={() => {
              drawer.close();
              void queryClient.invalidateQueries({
                queryKey: ["activities", tenantId],
              });
            }}
          />
        ) : initialLoading ||
          (!isActivityLogView && selectedTaskDetailQuery.isLoading) ||
          (isActivityLogView && selectedActivityDetailQuery.isLoading) ? (
          <div className="space-y-3" aria-label="Loading record details">
            <div className="h-20 animate-pulse rounded-lg border border-border-subtle bg-muted" />
            <div className="h-9 animate-pulse rounded-lg bg-muted" />
            <div className="grid grid-cols-2 gap-3">
              <div className="h-9 animate-pulse rounded-lg bg-muted" />
              <div className="h-9 animate-pulse rounded-lg bg-muted" />
            </div>
            <div className="h-24 animate-pulse rounded-lg bg-muted" />
          </div>
        ) : (
          <p className="text-xs text-text-secondary">
            Record not found in the current view.
          </p>
        )}
      </DetailDrawer>

      {/* Create Task Dialog (?new=1) */}
      <Dialog
        open={createTaskOpen}
        onOpenChange={(open) => {
          if (!open) {
            setTaskError(null);
            void setNewParam(null);
          }
        }}
      >
        <DialogContent className="max-w-lg p-4 sm:p-5">
          <DialogTitle>New Task</DialogTitle>
          <DialogDescription className="mt-0.5 text-xs">
            Schedule a follow-up task and optionally link it to a CRM record.
          </DialogDescription>

          <form onSubmit={handleCreateTaskSubmit} className="mt-2.5 space-y-2.5">
            {taskError ? (
              <div
                role="alert"
                className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
              >
                {taskError.message}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="create-task-title"
                  className="block text-xs font-medium text-text-primary"
                >
                  Title <span className="text-danger-text">*</span>
                </label>
                <input
                  id="create-task-title"
                  type="text"
                  required
                  autoFocus
                  maxLength={200}
                  value={taskTitle}
                  onChange={(event) => setTaskTitle(event.target.value)}
                  placeholder="Send renewal proposal"
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="create-task-priority"
                  className="block text-xs font-medium text-text-primary"
                >
                  Priority
                </label>
                <select
                  id="create-task-priority"
                  value={taskPriority}
                  onChange={(event) =>
                    setTaskPriority(event.target.value as TaskPriority)
                  }
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                >
                  {taskPriorityValues.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="create-task-due"
                  className="block text-xs font-medium text-text-primary"
                >
                  Due date &amp; time
                </label>
                <input
                  id="create-task-due"
                  type="datetime-local"
                  value={taskDueLocal}
                  onChange={(event) => setTaskDueLocal(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="create-task-parent-type"
                  className="block text-xs font-medium text-text-primary"
                >
                  Link to (optional)
                </label>
                <select
                  id="create-task-parent-type"
                  value={taskParentType}
                  onChange={(event) => {
                    setTaskParentType(
                      event.target.value as ActivityParentType | "",
                    );
                    setTaskParentId("");
                  }}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                >
                  <option value="">None</option>
                  <option value="company">Company</option>
                  <option value="contact">Contact</option>
                  <option value="lead">Lead</option>
                  <option value="deal">Deal</option>
                </select>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="create-task-parent-id"
                  className="block text-xs font-medium text-text-primary"
                >
                  {taskParentType ? PARENT_TYPE_LABELS[taskParentType] : "Record"}
                </label>
                <select
                  id="create-task-parent-id"
                  disabled={!taskParentType}
                  value={taskParentId}
                  onChange={(event) => setTaskParentId(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-muted sm:h-8 sm:text-xs"
                >
                  {taskParentType ? (
                    <>
                      <option value="">Select...</option>
                      {entityOptions[taskParentType].map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </>
                  ) : (
                    <option value="">Select type first</option>
                  )}
                </select>
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="create-task-desc"
                  className="block text-xs font-medium text-text-primary"
                >
                  Description (optional)
                </label>
                <textarea
                  id="create-task-desc"
                  rows={2}
                  maxLength={10000}
                  value={taskDescription}
                  onChange={(event) => setTaskDescription(event.target.value)}
                  className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
                />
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
                disabled={createTaskMutation.isPending || !taskTitle.trim()}
              >
                {createTaskMutation.isPending ? "Creating..." : "Create task"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Log Activity Dialog */}
      <Dialog
        open={logActivityOpen}
        onOpenChange={(open) => {
          setLogActivityOpen(open);
          if (!open) setActError(null);
        }}
      >
        <DialogContent className="max-w-lg p-4 sm:p-5">
          <DialogTitle>Log Activity</DialogTitle>
          <DialogDescription className="mt-0.5 text-xs">
            Attach a call, email, meeting, note, or status update to a CRM
            record.
          </DialogDescription>

          <form onSubmit={handleLogActivitySubmit} className="mt-2.5 space-y-2.5">
            {actError ? (
              <div
                role="alert"
                className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
              >
                {actError.message}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="log-act-subject"
                  className="block text-xs font-medium text-text-primary"
                >
                  Subject <span className="text-danger-text">*</span>
                </label>
                <input
                  id="log-act-subject"
                  type="text"
                  required
                  autoFocus
                  maxLength={200}
                  value={actSubject}
                  onChange={(event) => setActSubject(event.target.value)}
                  placeholder="Discovery call summary"
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="log-act-type"
                  className="block text-xs font-medium text-text-primary"
                >
                  Activity type
                </label>
                <select
                  id="log-act-type"
                  value={actType}
                  onChange={(event) =>
                    setActType(event.target.value as ActivityType)
                  }
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                >
                  {activityTypeValues.map((t) => (
                    <option key={t} value={t}>
                      {ACTIVITY_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="log-act-occurred"
                  className="block text-xs font-medium text-text-primary"
                >
                  Occurred at (optional)
                </label>
                <input
                  id="log-act-occurred"
                  type="datetime-local"
                  value={actOccurredLocal}
                  onChange={(event) => setActOccurredLocal(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary tabular-nums focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="log-act-parent-type"
                  className="block text-xs font-medium text-text-primary"
                >
                  Record type
                </label>
                <select
                  id="log-act-parent-type"
                  required
                  value={actParentType}
                  onChange={(event) => {
                    const nextType = event.target.value as ActivityParentType;
                    setActParentType(nextType);
                    setActParentId(entityOptions[nextType][0]?.id ?? "");
                  }}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                >
                  <option value="company">Company</option>
                  <option value="contact">Contact</option>
                  <option value="lead">Lead</option>
                  <option value="deal">Deal</option>
                </select>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="log-act-parent-id"
                  className="block text-xs font-medium text-text-primary"
                >
                  {PARENT_TYPE_LABELS[actParentType]}
                </label>
                <select
                  id="log-act-parent-id"
                  required
                  value={actParentId}
                  onChange={(event) => setActParentId(event.target.value)}
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                >
                  <option value="">Select {actParentType}...</option>
                  {entityOptions[actParentType].map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label
                  htmlFor="log-act-body"
                  className="block text-xs font-medium text-text-primary"
                >
                  Notes
                </label>
                <textarea
                  id="log-act-body"
                  rows={3}
                  maxLength={10000}
                  value={actBody}
                  onChange={(event) => setActBody(event.target.value)}
                  placeholder="Key takeaways and next steps..."
                  className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-border-subtle pt-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setLogActivityOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={
                  createActivityMutation.isPending ||
                  !actSubject.trim() ||
                  !actParentId
                }
              >
                {createActivityMutation.isPending
                  ? "Saving..."
                  : "Log activity"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ActivitiesPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1600px] space-y-4">
          <div className="h-8 w-48 animate-pulse rounded bg-muted" />
          <div className="h-48 animate-pulse rounded-xl border border-border-subtle bg-surface" />
        </div>
      }
    >
      <ActivitiesPageContent />
    </Suspense>
  );
}
