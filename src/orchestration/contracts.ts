import { z } from "zod";

import {
  ProjectConfigSchema,
  ProviderIdSchema,
  RoleIdSchema
} from "../config/schema.js";
import { recoveryStates } from "../providers/types.js";
import { ProviderDiagnosticCodeSchema } from "../providers/diagnostics.js";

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

const HandoffTextSchema = z.string().trim().min(1).max(2_000);
const HandoffListSchema = z.array(z.string().trim().min(1).max(500)).max(5);
const CoordinatorHandoffEntrySchema = z.object({
  sourceRole: RoleIdSchema,
  result: HandoffTextSchema,
  risks: HandoffListSchema,
  nextAction: HandoffTextSchema,
  verification: HandoffListSchema
}).strict();

export const AuditorCoordinatorHandoffSchema = z.object({
  source: z.literal("auditor"),
  entries: z.tuple([CoordinatorHandoffEntrySchema.extend({ sourceRole: z.literal("auditor") })])
}).strict();

export const FullCouncilCoordinatorHandoffSchema = z.object({
  source: z.literal("full-council"),
  entries: z.array(CoordinatorHandoffEntrySchema).length(3).superRefine((entries, context) => {
    const roles = new Set(entries.map(entry => entry.sourceRole));
    if (roles.size !== 3 || !roles.has("architect") || !roles.has("auditor") || !roles.has("visionary")) {
      context.addIssue({ code: "custom", message: "Full Council handoff requires one entry from each role" });
    }
  })
}).strict();

export const CoordinatorHandoffSchema = z.discriminatedUnion("source", [
  AuditorCoordinatorHandoffSchema,
  FullCouncilCoordinatorHandoffSchema
]);

export const ArchitectRoleRequestSchema = z.object({
  ...roleRequestShape,
  role: z.literal("architect"),
  phase: z.literal("analysis"),
  allowedOperations: z.tuple([z.literal("read")])
}).strict().or(z.object({
  ...roleRequestShape,
  role: z.literal("architect"),
  phase: z.literal("execution"),
  allowedOperations: z.tuple([z.literal("read"), z.literal("write"), z.literal("terminal")]),
  handoff: FullCouncilCoordinatorHandoffSchema.optional()
}).strict()).or(z.object({
  ...roleRequestShape,
  role: z.literal("architect"),
  phase: z.literal("correction"),
  allowedOperations: z.tuple([z.literal("read"), z.literal("write"), z.literal("terminal")]),
  handoff: AuditorCoordinatorHandoffSchema
}).strict());

export const AuditorRoleRequestSchema = z.object({
  ...roleRequestShape,
  role: z.literal("auditor"),
  phase: z.union([z.literal("analysis"), z.literal("review")]),
  allowedOperations: z.tuple([z.literal("read")])
}).strict();

const VisionaryOperationSchema = z.enum(["read", "research", "multimodal"]);
export const VisionaryRoleRequestSchema = z.object({
  ...roleRequestShape,
  role: z.literal("visionary"),
  phase: z.literal("analysis"),
  allowedOperations: z.array(VisionaryOperationSchema).min(1).superRefine((operations, context) => {
    if (!operations.includes("read") || new Set(operations).size !== operations.length) {
      context.addIssue({ code: "custom", message: "Visionary operations must include unique read-only capabilities" });
    }
  })
}).strict();

export const RoleRequestSchema = z.union([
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
  permittedPaths: z.array(z.string().trim().min(1)).min(1),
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

const CouncilPositionSchema = z.discriminatedUnion("role", [
  z.object({
    role: z.literal("architect"),
    result: z.string().min(1),
    evidence: z.array(z.string().min(1))
  }).strict(),
  z.object({
    role: z.literal("auditor"),
    result: z.string().min(1),
    evidence: z.array(z.string().min(1)),
    verdict: AuditorVerdictSchema
  }).strict(),
  z.object({
    role: z.literal("visionary"),
    result: z.string().min(1),
    evidence: z.array(z.string().min(1))
  }).strict()
]);

export const DisagreementSchema = z.object({
  topic: z.string().min(1),
  positions: z.array(CouncilPositionSchema).min(2)
}).strict().superRefine((disagreement, context) => {
  const roles = disagreement.positions.map(position => position.role);
  if (new Set(roles).size !== roles.length) context.addIssue({ code: "custom", path: ["positions"], message: "Council positions require unique roles" });
  if (!roles.includes("auditor")) context.addIssue({ code: "custom", path: ["positions"], message: "Council positions require an Auditor verdict" });
});

export const WorkflowDiagnosticSchema = z.object({
  role: RoleIdSchema,
  provider: ProviderIdSchema,
  model: z.string().min(1),
  phase: WorkflowPhaseSchema,
  state: z.enum(["failed", "timed-out", "malformed-response", "canceled", "unsupported-command-surface", "permission-denied"]),
  code: ProviderDiagnosticCodeSchema
}).strict();

export const WorkflowResultSchema = z.object({
  runId: z.string().min(1),
  profile: z.enum(["focused", "standard", "full-council"]),
  state: WorkflowStateSchema,
  auditRounds: z.number().int().min(0).max(2),
  responses: z.array(RoleResponseSchema),
  disagreements: z.array(DisagreementSchema),
  providerCalls: z.array(ExpectedProviderCallSchema),
  recovery: z.array(z.enum(recoveryStates)),
  diagnostics: z.array(WorkflowDiagnosticSchema).max(100).optional()
}).strict().superRefine((result, context) => {
  if (result.state === "completed" && result.responses.length === 0) {
    context.addIssue({ code: "custom", path: ["responses"], message: "Completed workflows require a normalized response" });
  }
  for (const [index, disagreement] of result.disagreements.entries()) {
    const auditor = disagreement.positions.find(position => position.role === "auditor");
    if (auditor !== undefined && !result.responses.some(response => response.role === "auditor" && response.verdict === auditor.verdict)) {
      context.addIssue({ code: "custom", path: ["disagreements", index, "positions"], message: "Council Auditor verdict must match an Auditor response" });
    }
  }
});

export type CapabilityNeed = z.infer<typeof CapabilityNeedSchema>;
export type ContextManifest = z.infer<typeof ContextManifestSchema>;
export type RoleContext = z.infer<typeof RoleContextSchema>;
export type RoleRequest = z.infer<typeof RoleRequestSchema>;
export type CoordinatorHandoff = z.infer<typeof CoordinatorHandoffSchema>;
export type AuditorRoleResponse = z.infer<typeof AuditorRoleResponseSchema>;
export type RoleResponse = z.infer<typeof RoleResponseSchema>;
export type WorkflowRequest = z.infer<typeof WorkflowRequestSchema>;
export type WorkflowState = z.infer<typeof WorkflowStateSchema>;
export type ExpectedProviderCall = z.infer<typeof ExpectedProviderCallSchema>;
export type Disagreement = z.infer<typeof DisagreementSchema>;
export type WorkflowResult = z.infer<typeof WorkflowResultSchema>;

export interface WorkflowDisclosure {
  readonly type: "whole-repository" | "expected-provider-calls" | "coordination-handoff";
  readonly message: string;
  readonly calls: readonly ExpectedProviderCall[];
  readonly handoff?: CoordinatorHandoff;
}
