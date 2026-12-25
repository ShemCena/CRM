"use client";

import { useQuery } from "@tanstack/react-query";
import type {
  CustomFieldEntity,
  ThemePreference,
  WorkspaceRole,
} from "@/db/schema/enums";
import { formatMoneyCents, getCurrencyDecimals } from "@/lib/money";
import type { CustomFieldDefinitionDto } from "@/modules/custom-fields/dto";

export interface ApiSuccess<T> {
  data: T;
  correlationId: string;
}

export interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    correlationId?: string;
    fieldErrors?: Record<string, string[]>;
  };
}

export class ClientApiError extends Error {
  status: number;
  code: string | null;
  correlationId: string | null;
  fieldErrors: Record<string, string[]>;

  constructor(
    status: number,
    message: string,
    options?: {
      code?: string | null;
      correlationId?: string | null;
      fieldErrors?: Record<string, string[]>;
    },
  ) {
    super(message);
    this.name = "ClientApiError";
    this.status = status;
    this.code = options?.code ?? null;
    this.correlationId = options?.correlationId ?? null;
    this.fieldErrors = options?.fieldErrors ?? {};
  }
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    throw new ClientApiError(
      res.status,
      body?.error?.message ?? `Request failed (${res.status})`,
      {
        code: body?.error?.code ?? null,
        correlationId: body?.error?.correlationId ?? null,
        fieldErrors: body?.error?.fieldErrors ?? {},
      },
    );
  }
  return (await res.json()) as T;
}

export interface WorkspaceSummaryDto {
  id: string;
  name: string;
  slug: string;
  role: WorkspaceRole;
  teamId: string | null;
  defaultCurrency: string;
  repCsvExportEnabled: boolean;
  themePreference: ThemePreference;
}

export interface SessionResponse {
  session?: {
    activeTenantId?: string | null;
  } | null;
  user?: {
    id?: string;
    name?: string;
    email?: string;
  } | null;
}

export interface WorkspaceMemberOption {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  teamId: string | null;
  teamName: string | null;
  status: "ACTIVE" | "SUSPENDED";
}

export interface WorkspaceTeamOption {
  id: string;
  name: string;
  description: string;
  memberCount: number;
}

export function useActiveWorkspace() {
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
  const role: WorkspaceRole = activeWorkspace?.role ?? "VIEWER";
  const defaultCurrency = (activeWorkspace?.defaultCurrency ?? "USD")
    .trim()
    .toUpperCase();
  const canWrite =
    role === "OWNER" || role === "ADMIN" || role === "MANAGER" || role === "REP";
  const canDelete = role === "OWNER" || role === "ADMIN" || role === "MANAGER";
  const canManageCustomFields = role === "OWNER" || role === "ADMIN";
  const canAssignOthers =
    role === "OWNER" || role === "ADMIN" || role === "MANAGER";

  return {
    activeWorkspace,
    workspaces,
    tenantId,
    role,
    userId: sessionQuery.data?.user?.id ?? null,
    defaultCurrency,
    canWrite,
    canDelete,
    canManageCustomFields,
    canAssignOthers,
    isLoading: sessionQuery.isLoading || workspacesQuery.isLoading,
    error: workspacesQuery.error ?? sessionQuery.error,
  };
}

export function useWorkspaceMembers(tenantId: string) {
  return useQuery({
    queryKey: ["members", tenantId],
    enabled: Boolean(tenantId),
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<WorkspaceMemberOption[]>>(
        `/api/workspaces/${tenantId}/members`,
      );
      return res.data.filter((m) => m.status === "ACTIVE");
    },
  });
}

export function useWorkspaceTeams(tenantId: string) {
  return useQuery({
    queryKey: ["teams", tenantId],
    enabled: Boolean(tenantId),
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<WorkspaceTeamOption[]>>(
        `/api/workspaces/${tenantId}/teams`,
      );
      return res.data;
    },
  });
}

export function useCustomFieldDefinitions(
  tenantId: string,
  entityType: CustomFieldEntity,
) {
  return useQuery({
    queryKey: ["custom-fields", tenantId, entityType],
    enabled: Boolean(tenantId),
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetchJson<ApiSuccess<CustomFieldDefinitionDto[]>>(
        `/api/workspaces/${tenantId}/custom-fields?entityType=${encodeURIComponent(entityType)}`,
      );
      return res.data
        .filter((def) => def.archivedAt === null)
        .sort((a, b) => a.sortOrder - b.sortOrder);
    },
  });
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function safeFormatMoney(
  cents: number | null | undefined,
  currency = "USD",
): string {
  if (cents === null || cents === undefined) return "—";
  try {
    return formatMoneyCents(cents, currency);
  } catch {
    return `${cents} ${currency}`;
  }
}

export function formatCentsForInput(
  cents: number | null | undefined,
  currency = "USD",
): string {
  if (cents === null || cents === undefined) return "";
  try {
    const decimals = getCurrencyDecimals(currency);
    if (decimals === 0) return String(cents);
    const divisor = 10n ** BigInt(decimals);
    const big = BigInt(cents);
    const whole = big / divisor;
    const frac = (big % divisor).toString().padStart(decimals, "0");
    return `${whole.toString()}.${frac}`;
  } catch {
    return (cents / 100).toFixed(2);
  }
}

export function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

const COMMON_CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "SGD"];

export function buildCurrencyOptions(defaultCurrency = "USD"): string[] {
  const normalized = defaultCurrency.trim().toUpperCase() || "USD";
  return Array.from(new Set([normalized, ...COMMON_CURRENCIES]));
}

export function generateUuidV4(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getDisplayErrorMessage(err: unknown): {
  message: string;
  correlationId: string | null;
} {
  if (err instanceof ClientApiError) {
    return { message: err.message, correlationId: err.correlationId };
  }
  if (err instanceof Error) {
    return { message: err.message, correlationId: null };
  }
  return { message: "An unexpected error occurred.", correlationId: null };
}
