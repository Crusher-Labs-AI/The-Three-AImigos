import { z } from "zod";

import {
  ProjectConfigSchema,
  ProviderIdSchema,
  RoleIdSchema
} from "../config/schema.js";
import { recoveryStates } from "../providers/types.js";

export const CapabilityNeedSchema = z.enum([
  "research",
  "multimodal",
  "long-context",
  "alternatives"
]);

export const ContextEntryKindSchema = z.enum([
  "file",
  "diff",
  "media",
  "repository"
]);

const RoleListSchema = z.array(RoleIdSchema).min(1).superRefine((roles, context) => {
  if (new Set(roles).size !== roles.length) {
    context.addIssue({ code: "custom", message: "Context roles must be unique" });
  }
});

export const ContextManifestSchema = z.object({
  entries: z.array(z.object({
    kind: ContextEntryKindSchema,
    path: z.string().trim().min(1),
    roles: RoleListSchema
  }).strict()),
  priorDecisions: z.array(z.object({
    summary: z.string().trim().min(1),
    roles: RoleListSchema
  }).strict())
}).strict();

export const RoleContextSchema = z.object({
  wholeRepository: z.boolean(),
  entries: z.array(z.object({
    kind: ContextEntryKindSchema,
    path: z.string().min(1)
  }).strict()),
  priorDecisions: z.array(z.string().min(1))
}).strict();

export const AllowedOperationSchema = z.enum([
  "read",
  "write",
  "terminal",
  "research",
  "multimodal"
]);

export const WorkflowPhaseSchema = z.enum([
  "analysis",
  "execution",
  "review",
  "correction"
]);

export const ResponseFieldSchema = z.enum([
  "result",
  "evidence",
  "assumptions",
  "risks",
  "confidence",
  "nextAction",
  "files",
  "verification",
  "verdict"
]);

const roleRequestShape = {
  runId: z.string().min(1),
  objective: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)),
  projectRoot: z.string().min(1),
  permittedPaths: z.array(z.string().min(1)),
  context: RoleContextSchema,
  expectedResponseFields: z.array(ResponseFieldSchema).min(1),
  deadlineMs: z.number().int().positive().nullable(),
  retryBudget: z.number().int().min(0),
  phase: WorkflowPhaseSchema
};

export const ArchitectRoleRequestSchema = z.object({
  ...roleRequestShape,
  role: z.literal("architect"),
  allowedOperations: z.array(AllowedOperationSchema).min(1)
}).strict();

export const AuditorRoleRequestSchema = z.object({
  ...roleRequestShape,
  role: z.literal("auditor"),
  allowedOperations: z.tuple([z.literal("read")])
}).strict();

export const VisionaryRoleRequestSchema = z.object({
  ...roleRequestShape,
  role: z.literal("visionary"),
  allowedOperations: z.array(AllowedOperationSchema).min(1)
}).strict();

export const RoleRequestSchema = z.discriminatedUnion("role", [
  ArchitectRoleRequestSchema,
  AuditorRoleRequestSchema,
  VisionaryRoleRequestSchema
]);

export const AuditorVerdictSchema = z.enum([
  "APPROVED",
  "CHANGES_REQUIRED",
  "BLOCKED"
]);

export const ConfidenceSchema = z.enum(["low", "medium", "high"]);

const roleResponseShape = {
  result: z.string().trim().min(1),
  evidence: z.array(z.string().trim().min(1)),
  assumptions: z.array(z.string().trim().min(1)),
  risks: z.array(z.string().trim().min(1)),
  confidence: ConfidenceSchema,
  nextAction: z.string().trim().min(1),
  files: z.array(z.string().trim().min(1)),
  verification: z.array(z.string().trim().min(1))
};

export const ArchitectRoleResponseSchema = z.object({
  ...roleResponseShape,
  role: z.literal("architect")
}).strict();

export const VisionaryRoleResponseSchema = z.object({
  ...roleResponseShape,
  role: z.literal("visionary")
}).strict();

const ApprovedAuditorResponseSchema = z.object({
  ...roleResponseShape,
  role: z.literal("auditor"),
  verdict: z.literal("APPROVED")
}).strict();

const ChangesRequiredAuditorResponseSchema = z.object({
  ...roleResponseShape,
  role: z.literal("auditor"),
  verdict: z.literal("CHANGES_REQUIRED")
}).strict();

const BlockedAuditorResponseSchema = z.object({
  ...roleResponseShape,
  role: z.literal("auditor"),
  verdict: z.literal("BLOCKED")
}).strict();

export const AuditorRoleResponseSchema = z.discriminatedUnion("verdict", [
  ApprovedAuditorResponseSchema,
  ChangesRequiredAuditorResponseSchema,
  BlockedAuditorResponseSchema
]);

const AuditorResponseByRoleSchema = z.object({
  ...roleResponseShape,
  role: z.literal("auditor"),
  verdict: AuditorVerdictSchema
}).strict();

export const RoleResponseSchema = z.discriminatedUnion("role", [
  ArchitectRoleResponseSchema,
  AuditorResponseByRoleSchema,
  VisionaryRoleResponseSchema
]);

export const WorkflowRequestSchema = z.object({
  runId: z.string().trim().min(1),
  config: ProjectConfigSchema,
  objective: z.string().trim().min(1),
  acceptanceCriteria: z.array(z.string().trim().min(1)),
  projectRoot: z.string().trim().min(1),
  permittedPaths: z.array(z.string().trim().min(1)),
  context: ContextManifestSchema,
  capabilityNeeds: z.array(CapabilityNeedSchema),
  materialDeliverable: z.boolean(),
  focusedRole: RoleIdSchema.optional(),
  wholeRepository: z.boolean(),
  deadlineMs: z.number().int().positive().nullable(),
  retryBudget: z.number().int().min(0)
}).strict().superRefine((request, context) => {
  if (new Set(request.capabilityNeeds).size !== request.capabilityNeeds.length) {
    context.addIssue({ code: "custom", path: ["capabilityNeeds"], message: "Capability needs must be unique" });
  }
  if (request.config.profile === "focused" && request.focusedRole === undefined) {
    context.addIssue({ code: "custom", path: ["focusedRole"], message: "Focused workflow requires a role" });
  }
  if (request.config.profile !== "focused" && request.focusedRole !== undefined) {
    context.addIssue({ code: "custom", path: ["focusedRole"], message: "Focused role is only valid for Focused workflow" });
  }
});

export const WorkflowStateSchema = z.enum([
  "completed",
  "user-decision-required",
  "blocked",
  "malformed-response",
  "failed",
  "timed-out",
  "canceled",
  "unsupported-command-surface",
  "permission-denied",
  "invalid-request"
]);

export const ExpectedProviderCallSchema = z.object({
  role: RoleIdSchema,
  provider: ProviderIdSchema,
  model: z.string().min(1),
  availability: z.enum(["verified", "known"]),
  phase: WorkflowPhaseSchema,
  readOnly: z.boolean(),
  conditional: z.boolean()
}).strict();

export const DisagreementSchema = z.object({
  topic: z.string().min(1),
  positions: z.array(z.object({
    role: RoleIdSchema,
    result: z.string().min(1),
    evidence: z.array(z.string().min(1)),
    verdict: AuditorVerdictSchema.optional()
  }).strict()).min(2)
}).strict();

export const WorkflowResultSchema = z.object({
  runId: z.string().min(1),
  profile: z.enum(["focused", "standard", "full-council"]),
  state: WorkflowStateSchema,
  auditRounds: z.number().int().min(0).max(2),
  responses: z.array(RoleResponseSchema),
  disagreements: z.array(DisagreementSchema),
  providerCalls: z.array(ExpectedProviderCallSchema),
  recovery: z.array(z.enum(recoveryStates))
}).strict();

export type CapabilityNeed = z.infer<typeof CapabilityNeedSchema>;
export type ContextManifest = z.infer<typeof ContextManifestSchema>;
export type RoleContext = z.infer<typeof RoleContextSchema>;
export type RoleRequest = z.infer<typeof RoleRequestSchema>;
export type AuditorRoleResponse = z.infer<typeof AuditorRoleResponseSchema>;
export type RoleResponse = z.infer<typeof RoleResponseSchema>;
export type WorkflowRequest = z.infer<typeof WorkflowRequestSchema>;
export type WorkflowState = z.infer<typeof WorkflowStateSchema>;
export type ExpectedProviderCall = z.infer<typeof ExpectedProviderCallSchema>;
export type Disagreement = z.infer<typeof DisagreementSchema>;
export type WorkflowResult = z.infer<typeof WorkflowResultSchema>;

export interface WorkflowDisclosure {
  readonly type: "whole-repository" | "expected-provider-calls";
  readonly message: string;
  readonly calls: readonly ExpectedProviderCall[];
}
