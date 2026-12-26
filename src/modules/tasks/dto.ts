import { z } from "zod";
import {
  taskPriorityValues,
  taskStatusValues,
  type TaskPriority,
  type TaskStatus,
} from "@/db/schema/enums";

const uuidSchema = z.uuid();

function parseOptionalBoolean(value: unknown): unknown {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0") return false;
  }
  return value;
}

function countParentIds(value: {
  companyId?: string | null;
  contactId?: string | null;
  leadId?: string | null;
  dealId?: string | null;
}): number {
  return (
    (value.companyId ? 1 : 0) +
    (value.contactId ? 1 : 0) +
    (value.leadId ? 1 : 0) +
    (value.dealId ? 1 : 0)
  );
}

export const createTaskSchema = z
  .strictObject({
    title: z.string().trim().min(1, "Title is required").max(200),
    description: z.string().max(10000).default(""),
    status: z.enum(taskStatusValues).default("open"),
    priority: z.enum(taskPriorityValues).default("medium"),
    dueAt: z.iso.datetime({ offset: true }).nullable().optional(),
    companyId: uuidSchema.nullable().optional(),
    contactId: uuidSchema.nullable().optional(),
    leadId: uuidSchema.nullable().optional(),
    dealId: uuidSchema.nullable().optional(),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: uuidSchema.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (countParentIds(value) > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["companyId"],
        message:
          "At most one parent record (companyId, contactId, leadId, or dealId) may be linked",
      });
    }
  });

export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = z
  .strictObject({
    title: z.string().trim().min(1, "Title is required").max(200).optional(),
    description: z.string().max(10000).optional(),
    status: z.enum(taskStatusValues).optional(),
    priority: z.enum(taskPriorityValues).optional(),
    dueAt: z.iso.datetime({ offset: true }).nullable().optional(),
    snoozedUntil: z.iso.datetime({ offset: true }).nullable().optional(),
    unsnooze: z.boolean().optional(),
    companyId: uuidSchema.nullable().optional(),
    contactId: uuidSchema.nullable().optional(),
    leadId: uuidSchema.nullable().optional(),
    dealId: uuidSchema.nullable().optional(),
    ownerUserId: z.string().trim().min(1).max(128).nullable().optional(),
    teamId: uuidSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field must be provided",
  });

export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const listTasksQuerySchema = z.strictObject({
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum([...taskStatusValues, "snoozed"] as const).optional(),
  includeSnoozed: z
    .preprocess(parseOptionalBoolean, z.boolean())
    .optional()
    .default(false),
  overdueOnly: z.preprocess(parseOptionalBoolean, z.boolean()).default(false),
  priority: z.enum(taskPriorityValues).optional(),
  assigneeUserId: z.string().trim().min(1).max(128).optional(),
  companyId: uuidSchema.optional(),
  contactId: uuidSchema.optional(),
  leadId: uuidSchema.optional(),
  dealId: uuidSchema.optional(),
});

export type ListTasksQueryInput = z.infer<typeof listTasksQuerySchema>;

export interface TaskDto {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueAt: string | null;
  snoozedUntil: string | null;
  completedAt: string | null;
  completedByUserId: string | null;
  companyId: string | null;
  contactId: string | null;
  leadId: string | null;
  dealId: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  teamId: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskPageDto {
  items: TaskDto[];
  nextCursor: string | null;
}
