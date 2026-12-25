"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Check,
  Copy,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import {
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
  workspaceRoleValues,
  type MembershipStatus,
  type ThemePreference,
  type WorkspaceRole,
} from "@/db/schema/enums";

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

interface TeamDto {
  id: string;
  name: string;
  description: string;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

interface MemberDto {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  teamId: string | null;
  teamName: string | null;
  status: MembershipStatus;
  createdAt: string;
}

interface InviteDto {
  id: string;
  email: string;
  role: WorkspaceRole;
  teamId: string | null;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface CreateInviteResult {
  invite: InviteDto;
  invitePath: string;
}

interface SessionResponse {
  session?: {
    activeTenantId?: string | null;
  } | null;
  user?: {
    id?: string;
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

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function roleBadgeVariant(role: WorkspaceRole): BadgeVariant {
  if (role === "OWNER" || role === "ADMIN") {
    return "accent";
  }
  return "neutral";
}

function statusBadgeVariant(status: MembershipStatus): BadgeVariant {
  return status === "ACTIVE" ? "success" : "warning";
}

function getInviteStatus(invite: InviteDto): {
  label: string;
  variant: BadgeVariant;
  isPending: boolean;
} {
  if (invite.acceptedAt) {
    return { label: "Accepted", variant: "success", isPending: false };
  }
  if (invite.revokedAt) {
    return { label: "Revoked", variant: "neutral", isPending: false };
  }
  if (new Date(invite.expiresAt).getTime() <= Date.now()) {
    return { label: "Expired", variant: "warning", isPending: false };
  }
  return { label: "Pending", variant: "accent", isPending: true };
}

function MemberDrawerEditor({
  tenantId,
  member,
  teams,
  actorRole,
  actorUserId,
  onMutated,
  onRemoved,
}: {
  tenantId: string;
  member: MemberDto;
  teams: TeamDto[];
  actorRole: WorkspaceRole;
  actorUserId: string | null;
  onMutated: () => void;
  onRemoved: () => void;
}) {
  const { toast } = useToast();
  const [role, setRole] = useState<WorkspaceRole>(member.role);
  const [teamId, setTeamId] = useState<string>(member.teamId ?? "");
  const [status, setStatus] = useState<MembershipStatus>(member.status);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ClientApiError | null>(null);

  const canManageMembers = actorRole === "OWNER" || actorRole === "ADMIN";
  const isOwner = actorRole === "OWNER";
  const targetIsOwner = member.role === "OWNER";
  const canEditTarget = canManageMembers && (isOwner || !targetIsOwner);
  const isSelf = Boolean(actorUserId && member.userId === actorUserId);

  const assignableRoles = isOwner
    ? workspaceRoleValues
    : workspaceRoleValues.filter((r) => r !== "OWNER");

  const updateMutation = useMutation({
    mutationFn: (patch: {
      role?: WorkspaceRole;
      teamId?: string | null;
      status?: MembershipStatus;
    }) =>
      fetchJson<ApiSuccess<MemberDto>>(
        `/api/workspaces/${tenantId}/members/${member.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      ),
    onSuccess: () => {
      setError(null);
      setNotice("Member updated.");
      toast({
        title: "Member updated",
        description: `${member.name}'s settings were saved.`,
        variant: "success",
      });
      onMutated();
    },
    onError: (err) => {
      setNotice(null);
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to update member.");
      setError(clientErr);
      toast({
        title: "Failed to update member",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: () =>
      fetchJson<ApiSuccess<{ removed: boolean }>>(
        `/api/workspaces/${tenantId}/members/${member.id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      setError(null);
      toast({
        title: "Member removed",
        description: `${member.name} was removed from this workspace.`,
        variant: "success",
      });
      onRemoved();
    },
    onError: (err) => {
      setNotice(null);
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to remove member.");
      setError(clientErr);
      toast({
        title: "Failed to remove member",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const isDirty =
    role !== member.role ||
    (teamId || null) !== member.teamId ||
    status !== member.status;

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEditTarget || !isDirty || updateMutation.isPending) {
      return;
    }
    const patch: {
      role?: WorkspaceRole;
      teamId?: string | null;
      status?: MembershipStatus;
    } = {};
    if (role !== member.role) {
      patch.role = role;
    }
    const normalizedTeam = teamId || null;
    if (normalizedTeam !== member.teamId) {
      patch.teamId = normalizedTeam;
    }
    if (status !== member.status) {
      patch.status = status;
    }
    updateMutation.mutate(patch);
  };

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-muted p-3.5 text-xs">
        <div className="col-span-2 min-w-0">
          <dt className="text-[11px] font-medium text-text-muted">Email</dt>
          <dd className="mt-0.5 truncate font-medium text-text-primary">
            {member.email}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Joined</dt>
          <dd className="mt-0.5 font-medium text-text-primary tabular-nums">
            {formatDate(member.createdAt)}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-medium text-text-muted">Status</dt>
          <dd className="mt-0.5">
            <Badge variant={statusBadgeVariant(member.status)}>
              {member.status}
            </Badge>
          </dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className="text-[11px] font-medium text-text-muted">
            Membership ID
          </dt>
          <dd className="mt-0.5 truncate font-mono text-[11px] text-text-secondary tabular-nums">
            {member.id}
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

      {error ? (
        <div
          role="alert"
          className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
        >
          <p className="font-medium">{error.message}</p>
          {error.correlationId ? (
            <p className="mt-1 font-mono text-[10px] opacity-80 tabular-nums">
              Ref: {error.correlationId}
            </p>
          ) : null}
        </div>
      ) : null}

      {canManageMembers && !canEditTarget ? (
        <p className="rounded-lg border border-border-subtle bg-muted px-3 py-2 text-xs text-text-secondary">
          Only workspace Owners can modify or remove an Owner membership.
        </p>
      ) : null}

      <form onSubmit={handleSave} className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="drawer-member-role"
            className="block text-xs font-medium text-text-primary"
          >
            Workspace role
          </label>
          <select
            id="drawer-member-role"
            value={role}
            disabled={!canEditTarget || updateMutation.isPending}
            onChange={(event) => {
              setNotice(null);
              setRole(event.target.value as WorkspaceRole);
            }}
            className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary"
          >
            {targetIsOwner && !isOwner ? (
              <option value="OWNER">OWNER</option>
            ) : null}
            {assignableRoles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="drawer-member-team"
            className="block text-xs font-medium text-text-primary"
          >
            Team
          </label>
          <select
            id="drawer-member-team"
            value={teamId}
            disabled={!canEditTarget || updateMutation.isPending}
            onChange={(event) => {
              setNotice(null);
              setTeamId(event.target.value);
            }}
            className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary"
          >
            <option value="">No team</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="drawer-member-status"
            className="block text-xs font-medium text-text-primary"
          >
            Status
          </label>
          <select
            id="drawer-member-status"
            value={status}
            disabled={!canEditTarget || updateMutation.isPending}
            onChange={(event) => {
              setNotice(null);
              setStatus(event.target.value as MembershipStatus);
            }}
            className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-text-secondary"
          >
            <option value="ACTIVE">ACTIVE</option>
            <option value="SUSPENDED">SUSPENDED</option>
          </select>
        </div>

        {canEditTarget ? (
          <div className="flex justify-end pt-1">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!isDirty || updateMutation.isPending}
            >
              {updateMutation.isPending ? "Saving..." : "Save changes"}
            </Button>
          </div>
        ) : null}
      </form>

      {canEditTarget ? (
        <div className="border-t border-border-subtle pt-4">
          {confirmRemove ? (
            <div className="space-y-2.5 rounded-lg border border-border-subtle bg-danger-bg p-3">
              <p className="text-xs font-medium text-danger-text">
                Remove {member.name} from this workspace?
                {isSelf ? " (This is your own membership.)" : ""}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={removeMutation.isPending}
                  onClick={() => removeMutation.mutate()}
                >
                  {removeMutation.isPending ? "Removing..." : "Confirm remove"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={removeMutation.isPending}
                  onClick={() => setConfirmRemove(false)}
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
              onClick={() => setConfirmRemove(true)}
              className="text-danger-text hover:bg-danger-bg hover:text-danger-text"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Remove from workspace
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function MembersSettingsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const drawer = useDrawerParam("member");

  const [memberPage, setMemberPage] = useState(1);
  const [memberPageSize, setMemberPageSize] = useState<PageSize>(10);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>("REP");
  const [inviteTeamId, setInviteTeamId] = useState("");
  const [inviteError, setInviteError] = useState<ClientApiError | null>(null);
  const [oneTimeInvitePath, setOneTimeInvitePath] = useState<string | null>(
    null,
  );
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [revokingInvite, setRevokingInvite] = useState<InviteDto | null>(null);
  const [revokeError, setRevokeError] = useState<ClientApiError | null>(null);

  const [teamDialogMode, setTeamDialogMode] = useState<
    null | { mode: "create" } | { mode: "edit"; team: TeamDto }
  >(null);
  const [teamName, setTeamName] = useState("");
  const [teamDescription, setTeamDescription] = useState("");
  const [teamError, setTeamError] = useState<ClientApiError | null>(null);
  const [deletingTeam, setDeletingTeam] = useState<TeamDto | null>(null);
  const [deleteTeamError, setDeleteTeamError] = useState<ClientApiError | null>(
    null,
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
  const actorUserId = sessionQuery.data?.user?.id ?? null;

  const workspaces = workspacesQuery.data?.data ?? [];
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeTenantId) ?? workspaces[0] ?? null;

  const tenantId = activeWorkspace?.id ?? "";
  const actorRole: WorkspaceRole = activeWorkspace?.role ?? "VIEWER";
  const isOwner = actorRole === "OWNER";
  const canManage = actorRole === "OWNER" || actorRole === "ADMIN";

  const teamsQuery = useQuery({
    queryKey: ["teams", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () =>
      fetchJson<ApiSuccess<TeamDto[]>>(`/api/workspaces/${tenantId}/teams`),
  });

  const membersQuery = useQuery({
    queryKey: ["members", tenantId],
    enabled: Boolean(tenantId),
    queryFn: () =>
      fetchJson<ApiSuccess<MemberDto[]>>(`/api/workspaces/${tenantId}/members`),
  });

  const invitesQuery = useQuery({
    queryKey: ["invites", tenantId],
    enabled: Boolean(tenantId) && canManage,
    queryFn: () =>
      fetchJson<ApiSuccess<InviteDto[]>>(`/api/workspaces/${tenantId}/invites`),
  });

  const teams = useMemo(
    () => teamsQuery.data?.data ?? [],
    [teamsQuery.data],
  );
  const members = useMemo(
    () => membersQuery.data?.data ?? [],
    [membersQuery.data],
  );
  const invites = invitesQuery.data?.data ?? [];

  const totalMemberPages = Math.max(
    1,
    Math.ceil(members.length / memberPageSize),
  );
  const safeMemberPage = Math.min(memberPage, totalMemberPages);
  const pagedMembers = useMemo(() => {
    const start = (safeMemberPage - 1) * memberPageSize;
    return members.slice(start, start + memberPageSize);
  }, [members, safeMemberPage, memberPageSize]);

  const selectedMember = useMemo(
    () => members.find((m) => m.id === drawer.id) ?? null,
    [members, drawer.id],
  );

  const memberColumns = useMemo<ColumnDef<MemberDto, unknown>[]>(
    () => [
      {
        id: "member",
        header: "Member",
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="truncate font-medium text-text-primary">
              {row.original.name}
            </div>
            <div className="truncate text-[11px] text-text-secondary">
              {row.original.email}
            </div>
          </div>
        ),
      },
      {
        id: "role",
        header: "Role",
        cell: ({ row }) => (
          <Badge variant={roleBadgeVariant(row.original.role)}>
            {row.original.role}
          </Badge>
        ),
      },
      {
        id: "team",
        header: "Team",
        cell: ({ row }) => (
          <span className="text-text-secondary">
            {row.original.teamName ?? "No team"}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.status)}>
            {row.original.status}
          </Badge>
        ),
      },
      {
        id: "joined",
        header: "Joined",
        cell: ({ row }) => (
          <span className="text-text-secondary tabular-nums whitespace-nowrap">
            {formatDate(row.original.createdAt)}
          </span>
        ),
      },
    ],
    [],
  );

  const inviteMutation = useMutation({
    mutationFn: (payload: {
      email: string;
      role: WorkspaceRole;
      teamId: string | null;
    }) =>
      fetchJson<ApiSuccess<CreateInviteResult>>(
        `/api/workspaces/${tenantId}/invites`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (res) => {
      setInviteError(null);
      setOneTimeInvitePath(res.data.invitePath);
      setCopiedInvite(false);
      toast({
        title: "Invitation created",
        description: `One-time link ready for ${res.data.invite.email}.`,
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["invites", tenantId] });
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to create invite.");
      setInviteError(clientErr);
      toast({
        title: "Failed to create invitation",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (invite: InviteDto) =>
      fetchJson<ApiSuccess<{ revoked: boolean }>>(
        `/api/workspaces/${tenantId}/invites/${invite.id}`,
        { method: "DELETE" },
      ),
    onSuccess: (_res, invite) => {
      setRevokeError(null);
      setRevokingInvite(null);
      toast({
        title: "Invitation revoked",
        description: `Revoked invite for ${invite.email}.`,
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["invites", tenantId] });
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to revoke invitation.");
      setRevokeError(clientErr);
      toast({
        title: "Failed to revoke invitation",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const saveTeamMutation = useMutation({
    mutationFn: async (input: {
      mode: "create" | "edit";
      teamId?: string;
      name: string;
      description: string;
    }) => {
      if (input.mode === "create") {
        return fetchJson<ApiSuccess<TeamDto>>(
          `/api/workspaces/${tenantId}/teams`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: input.name,
              description: input.description,
            }),
          },
        );
      }
      return fetchJson<ApiSuccess<TeamDto>>(
        `/api/workspaces/${tenantId}/teams/${input.teamId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: input.name,
            description: input.description,
          }),
        },
      );
    },
    onSuccess: (res, input) => {
      setTeamError(null);
      setTeamDialogMode(null);
      toast({
        title: input.mode === "create" ? "Team created" : "Team updated",
        description: res.data.name,
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["teams", tenantId] });
      void queryClient.invalidateQueries({ queryKey: ["members", tenantId] });
    },
    onError: (err, input) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to save team.");
      setTeamError(clientErr);
      toast({
        title:
          input.mode === "create"
            ? "Failed to create team"
            : "Failed to update team",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const deleteTeamMutation = useMutation({
    mutationFn: (team: TeamDto) =>
      fetchJson<ApiSuccess<{ deleted: boolean }>>(
        `/api/workspaces/${tenantId}/teams/${team.id}`,
        { method: "DELETE" },
      ),
    onSuccess: (_res, team) => {
      setDeleteTeamError(null);
      setDeletingTeam(null);
      toast({
        title: "Team deleted",
        description: `Deleted ${team.name}.`,
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["teams", tenantId] });
      void queryClient.invalidateQueries({ queryKey: ["members", tenantId] });
    },
    onError: (err) => {
      const clientErr =
        err instanceof ClientApiError
          ? err
          : new ClientApiError(500, "Failed to delete team.");
      setDeleteTeamError(clientErr);
      toast({
        title: "Failed to delete team",
        description: clientErr.message,
        variant: "error",
      });
    },
  });

  const handleCloseInviteDialog = (open: boolean) => {
    setInviteOpen(open);
    if (!open) {
      setOneTimeInvitePath(null);
      setInviteEmail("");
      setInviteRole("REP");
      setInviteTeamId("");
      setInviteError(null);
      setCopiedInvite(false);
    }
  };

  const handleInviteSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inviteMutation.isPending || !inviteEmail.trim()) {
      return;
    }
    inviteMutation.mutate({
      email: inviteEmail.trim(),
      role: inviteRole,
      teamId: inviteTeamId || null,
    });
  };

  const fullInviteUrl =
    oneTimeInvitePath && typeof window !== "undefined"
      ? `${window.location.origin}${oneTimeInvitePath}`
      : (oneTimeInvitePath ?? "");

  const handleCopyInvite = async () => {
    if (!fullInviteUrl) {
      return;
    }
    try {
      await navigator.clipboard.writeText(fullInviteUrl);
      setCopiedInvite(true);
    } catch {
      setCopiedInvite(false);
    }
  };

  const openCreateTeam = () => {
    setTeamError(null);
    setTeamName("");
    setTeamDescription("");
    setTeamDialogMode({ mode: "create" });
  };

  const openEditTeam = (team: TeamDto) => {
    setTeamError(null);
    setTeamName(team.name);
    setTeamDescription(team.description);
    setTeamDialogMode({ mode: "edit", team });
  };

  const handleTeamSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!teamDialogMode || !teamName.trim() || saveTeamMutation.isPending) {
      return;
    }
    saveTeamMutation.mutate({
      mode: teamDialogMode.mode,
      teamId: teamDialogMode.mode === "edit" ? teamDialogMode.team.id : undefined,
      name: teamName.trim(),
      description: teamDescription.trim(),
    });
  };

  const invitableRoles = isOwner
    ? workspaceRoleValues
    : workspaceRoleValues.filter((r) => r !== "OWNER");

  const teamNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const team of teams) {
      map.set(team.id, team.name);
    }
    return map;
  }, [teams]);

  const initialLoading =
    sessionQuery.isLoading ||
    workspacesQuery.isLoading ||
    (Boolean(tenantId) && membersQuery.isLoading);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-text-primary">
            Members & Teams
          </h1>
          <p className="mt-1 text-xs text-text-secondary">
            Manage workspace teams, member roles, and single-use invitations.
          </p>
        </div>
        {canManage && tenantId ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            data-testid="invite-member-button"
            onClick={() => setInviteOpen(true)}
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Invite member
          </Button>
        ) : null}
      </header>

      {/* Teams section */}
      <section aria-labelledby="teams-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2
              id="teams-heading"
              className="text-sm font-semibold text-text-primary"
            >
              Teams
            </h2>
            <Badge variant="neutral">{teams.length}</Badge>
          </div>
          {canManage && tenantId ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={openCreateTeam}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New team
            </Button>
          ) : null}
        </div>

        {teamsQuery.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="h-20 animate-pulse rounded-xl border border-border-subtle bg-surface" />
            <div className="h-20 animate-pulse rounded-xl border border-border-subtle bg-surface" />
          </div>
        ) : teams.length === 0 ? (
          <div className="rounded-xl border border-border-subtle bg-surface px-5 py-6 text-xs text-text-secondary">
            No teams created yet.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {teams.map((team) => (
              <div
                key={team.id}
                className="aa-card-interactive flex min-w-0 flex-col justify-between gap-2 rounded-xl border border-border-subtle bg-surface p-4"
              >
                <div className="min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="truncate text-sm font-semibold text-text-primary">
                      {team.name}
                    </h3>
                    <Badge variant="neutral" className="shrink-0">
                      {team.memberCount}{" "}
                      {team.memberCount === 1 ? "member" : "members"}
                    </Badge>
                  </div>
                  {team.description ? (
                    <p className="mt-1 line-clamp-2 text-xs text-text-secondary">
                      {team.description}
                    </p>
                  ) : null}
                </div>
                {canManage ? (
                  <div className="flex items-center gap-1 pt-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => openEditTeam(team)}
                      className="h-10 min-w-10 px-2 text-[11px] md:h-7 md:min-w-0"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setDeleteTeamError(null);
                        setDeletingTeam(team);
                      }}
                      className="h-10 min-w-10 px-2 text-[11px] text-danger-text hover:bg-danger-bg hover:text-danger-text md:h-7 md:min-w-0"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      Delete
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Members directory */}
      <section aria-labelledby="members-heading" className="space-y-3">
        <div className="flex items-center gap-2">
          <h2
            id="members-heading"
            className="text-sm font-semibold text-text-primary"
          >
            Members
          </h2>
          <Badge variant="neutral">{members.length}</Badge>
        </div>

        {membersQuery.error ? (
          <div
            role="alert"
            className="aa-banner-enter rounded-xl border border-border-subtle bg-danger-bg p-4 text-xs text-danger-text"
          >
            {membersQuery.error instanceof Error
              ? membersQuery.error.message
              : "Failed to load members."}
          </div>
        ) : (
          <>
            <div className="[&_tbody_tr]:[animation:aa-row-enter_var(--dur-row)_var(--ease-expo-out)_both]">
              <ResponsiveDataView<MemberDto>
                data={pagedMembers}
                columns={memberColumns}
                getRowId={(row) => row.id}
                ariaLabel="Workspace members"
                tableTestId="members-table"
                cardStackTestId="members-card-stack"
                loading={initialLoading}
                selectedId={drawer.id}
                onRowSelect={(row) => drawer.openItem(row.id)}
                emptyState={
                  <p className="text-xs text-text-secondary">
                    No workspace members found.
                  </p>
                }
                renderCard={(member) => (
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-text-primary">
                          {member.name}
                        </div>
                        <div className="truncate text-xs text-text-secondary">
                          {member.email}
                        </div>
                      </div>
                      <Badge variant={statusBadgeVariant(member.status)}>
                        {member.status}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-secondary">
                      <Badge variant={roleBadgeVariant(member.role)}>
                        {member.role}
                      </Badge>
                      <span className="rounded-md bg-muted px-2 py-0.5">
                        {member.teamName ?? "No team"}
                      </span>
                      <span className="ml-auto tabular-nums text-text-muted">
                        {formatDate(member.createdAt)}
                      </span>
                    </div>
                  </div>
                )}
              />
            </div>

            {members.length > 0 ? (
              <PaginationBar
                page={safeMemberPage}
                itemCount={pagedMembers.length}
                pageSize={memberPageSize}
                onPageSizeChange={(nextSize) => {
                  setMemberPageSize(nextSize);
                  setMemberPage(1);
                }}
                canPrevious={safeMemberPage > 1}
                canNext={safeMemberPage < totalMemberPages}
                onFirst={() => setMemberPage(1)}
                onPrevious={() =>
                  setMemberPage((prev) => Math.max(1, prev - 1))
                }
                onNext={() =>
                  setMemberPage((prev) => Math.min(totalMemberPages, prev + 1))
                }
                totalCount={members.length}
                testId="members-pagination-bar"
              />
            ) : null}
          </>
        )}
      </section>

      {/* Invites section (OWNER/ADMIN only) */}
      {canManage ? (
        <section aria-labelledby="invites-heading" className="space-y-3">
          <div className="flex items-center gap-2">
            <h2
              id="invites-heading"
              className="text-sm font-semibold text-text-primary"
            >
              Invitations
            </h2>
            <Badge variant="neutral">{invites.length}</Badge>
          </div>

          {invitesQuery.isLoading ? (
            <div className="h-20 animate-pulse rounded-xl border border-border-subtle bg-surface" />
          ) : invites.length === 0 ? (
            <div className="rounded-xl border border-border-subtle bg-surface px-5 py-6 text-xs text-text-secondary">
              No invitations sent yet.
            </div>
          ) : (
            <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface">
              {invites.map((invite) => {
                const status = getInviteStatus(invite);
                const teamLabel = invite.teamId
                  ? (teamNameById.get(invite.teamId) ?? "Assigned team")
                  : "No team";
                return (
                  <div
                    key={invite.id}
                    className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-semibold text-text-primary">
                          {invite.email}
                        </span>
                        <Badge variant={status.variant}>{status.label}</Badge>
                        <Badge variant="neutral">{invite.role}</Badge>
                      </div>
                      <p className="text-[11px] text-text-muted tabular-nums">
                        {teamLabel} · Expires {formatDate(invite.expiresAt)}
                      </p>
                    </div>
                    {status.isPending ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={revokeInviteMutation.isPending}
                        onClick={() => {
                          setRevokeError(null);
                          setRevokingInvite(invite);
                        }}
                        className="self-start text-danger-text hover:bg-danger-bg hover:text-danger-text sm:self-center"
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* Overlay Detail Drawer (zero table reflow) */}
      <DetailDrawer
        open={Boolean(drawer.id && selectedMember)}
        onOpenChange={(open) => {
          if (!open) {
            drawer.close();
          }
        }}
        title={selectedMember?.name ?? "Member details"}
        description={selectedMember?.email}
        headerBadge={
          selectedMember ? (
            <Badge variant={roleBadgeVariant(selectedMember.role)}>
              {selectedMember.role}
            </Badge>
          ) : null
        }
        testId="member-detail-drawer"
      >
        {selectedMember && tenantId ? (
          <MemberDrawerEditor
            key={`${selectedMember.id}-${selectedMember.role}-${selectedMember.teamId ?? ""}-${selectedMember.status}`}
            tenantId={tenantId}
            member={selectedMember}
            teams={teams}
            actorRole={actorRole}
            actorUserId={actorUserId}
            onMutated={() => {
              void queryClient.invalidateQueries({
                queryKey: ["members", tenantId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["teams", tenantId],
              });
            }}
            onRemoved={() => {
              drawer.close();
              void queryClient.invalidateQueries({
                queryKey: ["members", tenantId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["teams", tenantId],
              });
            }}
          />
        ) : null}
      </DetailDrawer>

      {/* Invite Member Dialog */}
      <Dialog open={inviteOpen} onOpenChange={handleCloseInviteDialog}>
        <DialogContent
          data-testid="invite-dialog"
          className="max-w-md p-4 sm:p-5"
        >
          <DialogTitle>
            {oneTimeInvitePath ? "Invitation created" : "Invite member"}
          </DialogTitle>
          <DialogDescription className="mt-0.5 text-xs">
            {oneTimeInvitePath
              ? "This single-use link is shown only once. Share it securely with the invitee."
              : "Send a single-use invitation link scoped to this workspace."}
          </DialogDescription>

          {oneTimeInvitePath ? (
            <div className="mt-3 space-y-3">
              <div className="rounded-lg border border-border-subtle bg-muted p-3">
                <div className="text-[11px] font-medium text-text-muted">
                  One-time invite link
                </div>
                <div
                  data-testid="one-time-invite-path"
                  className="mt-1 break-all font-mono text-xs text-text-primary select-all"
                >
                  {fullInviteUrl}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-2.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleCopyInvite()}
                >
                  {copiedInvite ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy link
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => handleCloseInviteDialog(false)}
                >
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleInviteSubmit} className="mt-3 space-y-3">
              {inviteError ? (
                <div
                  role="alert"
                  className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
                >
                  <p className="font-medium">{inviteError.message}</p>
                  {inviteError.correlationId ? (
                    <p className="mt-1 font-mono text-[10px] opacity-80 tabular-nums">
                      Ref: {inviteError.correlationId}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="space-y-1">
                <label
                  htmlFor="invite-member-email"
                  className="block text-xs font-medium text-text-primary"
                >
                  Work email
                </label>
                <input
                  id="invite-member-email"
                  type="email"
                  required
                  autoFocus
                  value={inviteEmail}
                  onChange={(event) => setInviteEmail(event.target.value)}
                  placeholder="teammate@company.com"
                  className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                />
              </div>

              <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor="invite-member-role"
                    className="block text-xs font-medium text-text-primary"
                  >
                    Role
                  </label>
                  <select
                    id="invite-member-role"
                    value={inviteRole}
                    onChange={(event) =>
                      setInviteRole(event.target.value as WorkspaceRole)
                    }
                    className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                  >
                    {invitableRoles.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="invite-member-team"
                    className="block text-xs font-medium text-text-primary"
                  >
                    Team (optional)
                  </label>
                  <select
                    id="invite-member-team"
                    value={inviteTeamId}
                    onChange={(event) => setInviteTeamId(event.target.value)}
                    className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-2.5 text-sm text-text-primary focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
                  >
                    <option value="">No team</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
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
                  onClick={() => handleCloseInviteDialog(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={inviteMutation.isPending || !inviteEmail.trim()}
                >
                  {inviteMutation.isPending ? "Creating..." : "Create invite"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Create / Edit Team Dialog */}
      <Dialog
        open={teamDialogMode !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTeamDialogMode(null);
            setTeamError(null);
          }
        }}
      >
        <DialogContent className="max-w-md p-4 sm:p-5">
          <DialogTitle>
            {teamDialogMode?.mode === "edit" ? "Edit team" : "Create team"}
          </DialogTitle>
          <DialogDescription className="mt-0.5 text-xs">
            Organize workspace members into teams for reporting and scoping.
          </DialogDescription>

          <form onSubmit={handleTeamSubmit} className="mt-3 space-y-3">
            {teamError ? (
              <div
                role="alert"
                className="aa-banner-enter rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
              >
                {teamError.message}
              </div>
            ) : null}

            <div className="space-y-1">
              <label
                htmlFor="team-name-input"
                className="block text-xs font-medium text-text-primary"
              >
                Team name
              </label>
              <input
                id="team-name-input"
                type="text"
                required
                autoFocus
                maxLength={80}
                value={teamName}
                onChange={(event) => setTeamName(event.target.value)}
                placeholder="Enterprise Sales"
                className="block h-9 w-full rounded-lg border border-border-subtle bg-canvas px-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:h-8 sm:text-xs"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="team-description-input"
                className="block text-xs font-medium text-text-primary"
              >
                Description
              </label>
              <textarea
                id="team-description-input"
                rows={3}
                maxLength={240}
                value={teamDescription}
                onChange={(event) => setTeamDescription(event.target.value)}
                placeholder="Optional description of this team's scope"
                className="block w-full rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-sm text-text-primary placeholder:text-text-muted focus:border-accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring sm:text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-border-subtle pt-2.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setTeamDialogMode(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={saveTeamMutation.isPending || !teamName.trim()}
              >
                {saveTeamMutation.isPending
                  ? "Saving..."
                  : teamDialogMode?.mode === "edit"
                    ? "Save team"
                    : "Create team"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Team Confirmation Dialog */}
      <Dialog
        open={deletingTeam !== null}
        onOpenChange={(open) => {
          if (!open && !deleteTeamMutation.isPending) {
            setDeletingTeam(null);
            setDeleteTeamError(null);
          }
        }}
      >
        <DialogContent>
          <DialogTitle>Delete team</DialogTitle>
          <DialogDescription className="mt-1">
            Delete <strong>{deletingTeam?.name}</strong>? Members assigned to
            this team will remain in the workspace with no team assigned.
          </DialogDescription>
          {deleteTeamError ? (
            <div
              role="alert"
              className="aa-banner-enter mt-3 rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
            >
              <p className="font-medium">{deleteTeamError.message}</p>
              {deleteTeamError.correlationId ? (
                <p className="mt-1 font-mono text-[10px] opacity-80 tabular-nums">
                  Ref: {deleteTeamError.correlationId}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={deleteTeamMutation.isPending}
              onClick={() => {
                setDeletingTeam(null);
                setDeleteTeamError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={deleteTeamMutation.isPending || !deletingTeam}
              onClick={() => {
                if (deletingTeam) {
                  setDeleteTeamError(null);
                  deleteTeamMutation.mutate(deletingTeam);
                }
              }}
            >
              {deleteTeamMutation.isPending ? "Deleting..." : "Delete team"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Revoke Invitation Confirmation Dialog */}
      <Dialog
        open={revokingInvite !== null}
        onOpenChange={(open) => {
          if (!open && !revokeInviteMutation.isPending) {
            setRevokingInvite(null);
            setRevokeError(null);
          }
        }}
      >
        <DialogContent data-testid="revoke-invite-dialog">
          <DialogTitle>Revoke invitation</DialogTitle>
          <DialogDescription className="mt-1">
            Revoke the pending invitation for{" "}
            <strong>{revokingInvite?.email}</strong>? The single-use invite link
            will stop working immediately.
          </DialogDescription>
          {revokeError ? (
            <div
              role="alert"
              className="aa-banner-enter mt-3 rounded-lg border border-border-subtle bg-danger-bg px-3 py-2 text-xs text-danger-text"
            >
              <p className="font-medium">{revokeError.message}</p>
              {revokeError.correlationId ? (
                <p className="mt-1 font-mono text-[10px] opacity-80 tabular-nums">
                  Ref: {revokeError.correlationId}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={revokeInviteMutation.isPending}
              onClick={() => {
                setRevokingInvite(null);
                setRevokeError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              data-testid="confirm-revoke-invite"
              disabled={revokeInviteMutation.isPending || !revokingInvite}
              onClick={() => {
                if (revokingInvite) {
                  setRevokeError(null);
                  revokeInviteMutation.mutate(revokingInvite);
                }
              }}
            >
              {revokeInviteMutation.isPending
                ? "Revoking..."
                : "Revoke invitation"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
