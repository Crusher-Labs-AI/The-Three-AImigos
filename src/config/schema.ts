import { z } from "zod";

export const ProviderIdSchema = z.enum([
  "anthropic",
  "openai",
  "google-antigravity",
  "google-gemini",
  "xai"
]);

export const RoleIdSchema = z.enum(["architect", "auditor", "visionary"]);

export const RoleAssignmentSchema = z.object({
  provider: ProviderIdSchema,
  model: z.string().min(1),
  availability: z.enum(["verified", "known"])
});

export const ProjectConfigSchema = z.object({
  schemaVersion: z.literal(1),
  profile: z.enum(["focused", "standard", "full-council"]),
  roles: z.object({
    architect: RoleAssignmentSchema,
    auditor: RoleAssignmentSchema,
    visionary: RoleAssignmentSchema
  }),
  requireCrossProviderAuditor: z.boolean().default(true),
  maxAuditRounds: z.number().int().min(0).max(2).default(2),
  retention: z.enum(["none", "summary", "full"]).default("summary"),
  allowFullCouncil: z.boolean().default(true)
}).superRefine((config, context) => {
  if (
    config.requireCrossProviderAuditor
    && config.roles.architect.provider === config.roles.auditor.provider
  ) {
    context.addIssue({
      code: "custom",
      path: ["roles", "auditor"],
      message: "Auditor must use a different provider"
    });
  }
});

const MachineProviderStateSchema = z.object({
  executablePath: z.string().min(1).optional(),
  version: z.string().min(1).optional(),
  authentication: z.enum(["verified", "unverified", "unknown"]),
  models: z.array(z.object({
    id: z.string().min(1),
    availability: z.enum(["verified", "known"]),
    checkedAt: z.string().datetime()
  })).default([])
});

export const MachineStateSchema = z.object({
  schemaVersion: z.literal(1),
  providers: z.partialRecord(ProviderIdSchema, MachineProviderStateSchema),
  lastDoctorRun: z.string().datetime().optional(),
  compatibilityNotes: z.array(z.string()).default([])
});

export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;
export type MachineState = z.infer<typeof MachineStateSchema>;
