import { z } from "zod";
import {
  activityTypeValues,
  type ActivityType,
} from "@/db/schema/enums";

const uuidSchema = z.uuid();

export const createActivitySchema = z
  .strictObject({
    activityType: z.enum(activityTypeValues),
    subject: z.string().trim().min(1, "Subject is required").max(200),
    body: z.string().max(10000).default(""),
    occurredAt: z.iso.datetime({ offset: true }).optional(),
    companyId: uuidSchema.nullable().optional(),
    contactId: uuidSchema.nullable().optional(),
    leadId: uuidSchema.nullable().optional(),
    dealId: uuidSchema.nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .superRefine((value, ctx) => {
    const count =
      (value.companyId ? 1 : 0) +
      (value.contactId ? 1 : 0) +
      (value.leadId ? 1 : 0) +
      (value.dealId ? 1 : 0);
    if (count !== 1) {
      ctx.addIssue({
        code: "custom",
        path: ["companyId"],
        message:
          "Exactly one parent record (companyId, contactId, leadId, or dealId) is required",
      });
    }
  });

export type CreateActivityInput = z.infer<typeof createActivitySchema>;

export const updateActivitySchema = z
  .strictObject({
    activityType: z.enum(activityTypeValues).optional(),
    subject: z.string().trim().min(1, "Subject is required").max(200).optional(),
    body: z.string().max(10000).optional(),
    occurredAt: z.iso.datetime({ offset: true }).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field must be provided",
  });

export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;

export const listActivitiesQuerySchema = z.strictObject({
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  companyId: uuidSchema.optional(),
  contactId: uuidSchema.optional(),
  leadId: uuidSchema.optional(),
  dealId: uuidSchema.optional(),
  activityType: z.enum(activityTypeValues).optional(),
});

export type ListActivitiesQueryInput = z.infer<typeof listActivitiesQuerySchema>;

export type ActivityParentType = "company" | "contact" | "lead" | "deal";

export interface ActivityParentRef {
  type: ActivityParentType;
  id: string;
}

export function resolveActivityParentRef(refs: {
  companyId?: string | null;
  contactId?: string | null;
  leadId?: string | null;
  dealId?: string | null;
}): ActivityParentRef | null {
  if (refs.companyId) return { type: "company", id: refs.companyId };
  if (refs.contactId) return { type: "contact", id: refs.contactId };
  if (refs.leadId) return { type: "lead", id: refs.leadId };
  if (refs.dealId) return { type: "deal", id: refs.dealId };
  return null;
}

export interface ActivityDto {
  id: string;
  activityType: ActivityType;
  subject: string;
  body: string;
  occurredAt: string;
  companyId: string | null;
  contactId: string | null;
  leadId: string | null;
  dealId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  teamId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityPageDto {
  items: ActivityDto[];
  nextCursor: string | null;
}
