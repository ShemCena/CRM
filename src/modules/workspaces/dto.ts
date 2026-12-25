import { z } from "zod";
import {
  membershipStatusValues,
  themePreferenceValues,
  workspaceRoleValues,
  type MembershipStatus,
  type ThemePreference,
  type WorkspaceRole,
} from "@/db/schema";

const hasAtLeastOneField = (value: Record<string, unknown>): boolean =>
  Object.values(value).some((entry) => entry !== undefined);

export const switchWorkspaceSchema = z
  .object({
    tenantId: z.uuid(),
  })
  .strict();

export const updateWorkspaceSettingsSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    defaultCurrency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter uppercase ISO code")
      .optional(),
    repCsvExportEnabled: z.boolean().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, {
    message: "At least one field must be provided",
  });

export const updatePreferencesSchema = z
  .object({
    themePreference: z.enum(themePreferenceValues),
  })
  .strict();

export const createTeamSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(240).optional().default(""),
  })
  .strict();

export const updateTeamSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(240).optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, {
    message: "At least one field must be provided",
  });

export const updateMemberSchema = z
  .object({
    role: z.enum(workspaceRoleValues).optional(),
    teamId: z.uuid().nullable().optional(),
    status: z.enum(membershipStatusValues).optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, {
    message: "At least one field must be provided",
  });

export const createInviteSchema = z
  .object({
    email: z.email().transform((value) => value.trim().toLowerCase()),
    role: z.enum(workspaceRoleValues),
    teamId: z.uuid().nullable().optional(),
  })
  .strict();

export const acceptInviteSchema = z
  .object({
    token: z
      .string()
      .trim()
      .min(32, "Invalid or expired invitation link.")
      .max(128, "Invalid or expired invitation link."),
    name: z.string().trim().min(1).max(100).optional(),
    password: z.string().min(12).max(128).optional(),
  })
  .strict();

export type SwitchWorkspaceInput = z.infer<typeof switchWorkspaceSchema>;
export type UpdateWorkspaceSettingsInput = z.infer<
  typeof updateWorkspaceSettingsSchema
>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;
export type CreateTeamInput = z.infer<typeof createTeamSchema>;
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
export type CreateInviteInput = z.infer<typeof createInviteSchema>;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;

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

export interface SwitchWorkspaceResultDto {
  activeTenantId: string;
  workspace: WorkspaceSummaryDto;
}

export interface UpdatePreferencesResultDto {
  tenantId: string;
  themePreference: ThemePreference;
}

export interface TeamDto {
  id: string;
  name: string;
  description: string;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MemberDto {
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

export interface InviteDto {
  id: string;
  email: string;
  role: WorkspaceRole;
  teamId: string | null;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreateInviteResultDto {
  invite: InviteDto;
  invitePath: string;
}

export interface AcceptInviteResultDto {
  tenantId: string;
  tenantName: string;
  role: WorkspaceRole;
  teamId: string | null;
  requiresSignIn: boolean;
}
