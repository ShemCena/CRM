import { z } from "zod";
import { CURRENCY_CODE_RE } from "@/lib/money";

const STAGE_COLOR_RE = /^[a-z]{3,16}$/;

export const stageInputSchema = z.strictObject({
  id: z.uuid().optional(),
  name: z.string().trim().min(1, "Stage name is required").max(80),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  probability: z.number().int().min(0).max(100).default(0),
  isWon: z.boolean().default(false),
  isLost: z.boolean().default(false),
  color: z
    .string()
    .trim()
    .toLowerCase()
    .regex(STAGE_COLOR_RE, "Color must be 3-16 lowercase letters")
    .default("slate"),
}).refine((s) => !(s.isWon && s.isLost), {
  message: "A stage cannot be both won and lost",
  path: ["isLost"],
});

export const createPipelineSchema = z.strictObject({
  name: z.string().trim().min(1, "Pipeline name is required").max(120),
  description: z.string().trim().max(400).default(""),
  isDefault: z.boolean().default(false),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(CURRENCY_CODE_RE, "Currency must be a 3-letter ISO 4217 code")
    .optional(),
  stages: z
    .array(stageInputSchema)
    .min(1, "Pipeline must have at least one stage")
    .max(25, "Pipeline may have at most 25 stages")
    .superRefine((stages, ctx) => {
      const seen = new Set<string>();
      for (let i = 0; i < stages.length; i += 1) {
        const key = stages[i]!.name.toLowerCase();
        if (seen.has(key)) {
          ctx.addIssue({
            code: "custom",
            path: [i, "name"],
            message: "Duplicate stage name in pipeline",
          });
        }
        seen.add(key);
      }
    }),
});

export const updatePipelineSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(400).optional(),
    isDefault: z.boolean().optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(CURRENCY_CODE_RE, "Currency must be a 3-letter ISO 4217 code")
      .optional(),
    archived: z.boolean().optional(),
    stages: z
      .array(stageInputSchema)
      .min(1, "Pipeline must have at least one stage")
      .max(25, "Pipeline may have at most 25 stages")
      .superRefine((stages, ctx) => {
        const seenNames = new Set<string>();
        const seenIds = new Set<string>();
        for (let i = 0; i < stages.length; i += 1) {
          const s = stages[i]!;
          const key = s.name.toLowerCase();
          if (seenNames.has(key)) {
            ctx.addIssue({
              code: "custom",
              path: [i, "name"],
              message: "Duplicate stage name in pipeline",
            });
          }
          seenNames.add(key);
          if (s.id) {
            if (seenIds.has(s.id)) {
              ctx.addIssue({
                code: "custom",
                path: [i, "id"],
                message: "Duplicate stage id in payload",
              });
            }
            seenIds.add(s.id);
          }
        }
      })
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field must be provided",
  });

export const listPipelinesQuerySchema = z.strictObject({
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export type StageInput = z.infer<typeof stageInputSchema>;
export type CreatePipelineInput = z.infer<typeof createPipelineSchema>;
export type UpdatePipelineInput = z.infer<typeof updatePipelineSchema>;
export type ListPipelinesQueryInput = z.infer<typeof listPipelinesQuerySchema>;

export interface PipelineStageDto {
  id: string;
  pipelineId: string;
  name: string;
  sortOrder: number;
  probability: number;
  isWon: boolean;
  isLost: boolean;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface PipelineDto {
  id: string;
  name: string;
  description: string;
  isDefault: boolean;
  currency: string;
  archivedAt: string | null;
  stages: PipelineStageDto[];
  createdAt: string;
  updatedAt: string;
}
