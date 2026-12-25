"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  Calendar,
  FileText,
  Mail,
  Phone,
  Plus,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  fetchJson,
  formatDateTimeShort,
  getDisplayErrorMessage,
  type ApiSuccess,
} from "@/components/crm/crm-api";
import { Button } from "@/components/ui/button";
import type { ActivityType } from "@/db/schema/enums";
import type { ActivityPageDto } from "@/modules/activities/dto";

const LOGGABLE_TYPES: { value: ActivityType; label: string }[] = [
  { value: "note", label: "Note" },
  { value: "call", label: "Call" },
  { value: "email", label: "Email" },
  { value: "meeting", label: "Meeting" },
];

function ActivityIcon({ type }: { type: ActivityType }) {
  switch (type) {
    case "call":
      return <Phone className="h-3.5 w-3.5" aria-hidden="true" />;
    case "email":
      return <Mail className="h-3.5 w-3.5" aria-hidden="true" />;
    case "meeting":
      return <Calendar className="h-3.5 w-3.5" aria-hidden="true" />;
    case "status_change":
      return <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />;
    default:
      return <FileText className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

export interface ActivityTimelineProps {
  tenantId: string;
  parentType: "companyId" | "contactId" | "leadId" | "dealId";
  parentId: string;
  canWrite?: boolean;
}

export function ActivityTimeline({
  tenantId,
  parentType,
  parentId,
  canWrite = false,
}: ActivityTimelineProps) {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [activityType, setActivityType] = useState<ActivityType>("note");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const queryKey = ["activities-timeline", tenantId, parentType, parentId];

  const activitiesQuery = useQuery({
    queryKey,
    enabled: Boolean(tenantId && parentId),
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<ActivityPageDto>>(
        `/api/workspaces/${tenantId}/activities?${parentType}=${encodeURIComponent(parentId)}&limit=15`,
      );
      return res.data;
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        activityType,
        subject: subject.trim(),
        body: body.trim(),
        [parentType]: parentId,
      };
      return fetchJson(`/api/workspaces/${tenantId}/activities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setSubject("");
      setBody("");
      setFormError(null);
      setShowForm(false);
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (err) => {
      setFormError(getDisplayErrorMessage(err).message);
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!subject.trim() || createMutation.isPending) {
      return;
    }
    createMutation.mutate();
  };

  const items = activitiesQuery.data?.items ?? [];

  return (
    <section
      aria-label="Activity timeline"
      className="space-y-3 border-t border-border-subtle pt-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.06em] text-text-muted">
          Activity Timeline
        </h3>
        {canWrite ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowForm((prev) => !prev)}
            className="h-7 min-w-0 px-2 text-[11px]"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            {showForm ? "Cancel" : "Log"}
          </Button>
        ) : null}
      </div>

      {showForm && canWrite ? (
        <form
          onSubmit={handleSubmit}
          className="space-y-2.5 rounded-lg border border-border-subtle bg-muted p-3"
        >
          {formError ? (
            <p role="alert" className="text-[11px] text-danger-text">
              {formError}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Activity type"
              value={activityType}
              onChange={(event) =>
                setActivityType(event.target.value as ActivityType)
              }
              className="min-h-10 rounded-md border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:min-h-8 sm:text-xs"
            >
              {LOGGABLE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              maxLength={200}
              placeholder="Subject..."
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              className="min-h-10 min-w-0 flex-1 rounded-md border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:min-h-8 sm:text-xs"
            />
          </div>
          <textarea
            rows={2}
            placeholder="Optional notes..."
            value={body}
            onChange={(event) => setBody(event.target.value)}
            className="block w-full rounded-md border border-border-subtle bg-canvas px-2.5 py-2 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
          />
          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!subject.trim() || createMutation.isPending}
            >
              {createMutation.isPending ? "Saving..." : "Add activity"}
            </Button>
          </div>
        </form>
      ) : null}

      {activitiesQuery.isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-10 animate-pulse rounded-lg bg-muted"
            />
          ))}
        </div>
      ) : activitiesQuery.error ? (
        <p className="text-xs text-danger-text">Could not load activity timeline.</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-border-subtle bg-muted px-3 py-4 text-center text-xs text-text-muted">
          No activity recorded yet.
        </p>
      ) : (
        <ol className="space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-start gap-2.5 rounded-lg border border-border-subtle bg-canvas p-2.5"
            >
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted text-text-secondary">
                <ActivityIcon type={item.activityType} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <p className="truncate text-xs font-medium text-text-primary">
                    {item.subject}
                  </p>
                  <time
                    dateTime={item.occurredAt}
                    className="shrink-0 text-[10px] text-text-muted tabular-nums"
                  >
                    {formatDateTimeShort(item.occurredAt)}
                  </time>
                </div>
                {item.body ? (
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-text-secondary">
                    {item.body}
                  </p>
                ) : null}
                <p className="mt-1 text-[10px] text-text-muted">
                  {item.actorName ?? "System"} ·{" "}
                  <span className="capitalize">
                    {item.activityType.replace(/_/g, " ")}
                  </span>
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
