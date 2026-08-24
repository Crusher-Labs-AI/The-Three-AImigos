import { z } from "zod";

import { ProviderIdSchema, RoleIdSchema } from "../config/schema.js";
import {
  AuditorVerdictSchema,
  WorkflowPhaseSchema,
  WorkflowStateSchema
} from "../orchestration/contracts.js";
import { ProviderDiagnosticCodeSchema } from "../providers/diagnostics.js";
import { ProviderTokenUsageSchema } from "../providers/token-usage.js";
import { recoveryStates } from "../providers/types.js";

const RunIdSchema = z.string().trim().min(1).max(128);
const ModelSchema = z.string().trim().min(1).max(512);
const CountSchema = z.number().int().nonnegative();
const TimestampSchema = z.iso.datetime();
const commonEventShape = {
  runId: RunIdSchema
};
const roleEventShape = {
  ...commonEventShape,
  role: RoleIdSchema,
  provider: ProviderIdSchema,
  model: ModelSchema,
  phase: WorkflowPhaseSchema
};

export const DashboardEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("workflow-started"),
    ...commonEventShape,
    expectedProviderCalls: CountSchema,
    maxAuditRounds: z.number().int().min(0).max(2)
  }).strict(),
  z.object({
    type: z.literal("role-started"),
    ...roleEventShape
  }).strict(),
  z.object({
    type: z.literal("provider-call-started"),
    ...roleEventShape
  }).strict(),
  z.object({
    type: z.literal("provider-call-completed"),
    ...roleEventShape
  }).strict(),
  z.object({
    type: z.literal("provider-call-failed"),
    ...roleEventShape,
    state: z.enum([
      "failed",
      "timed-out",
      "malformed-response",
      "canceled",
      "unsupported-command-surface",
      "permission-denied"
    ]),
    diagnostic: ProviderDiagnosticCodeSchema.optional()
  }).strict(),
  z.object({
    type: z.literal("role-completed"),
    ...roleEventShape,
    changedFileCount: CountSchema,
    usage: ProviderTokenUsageSchema.optional()
  }).strict(),
  z.object({
    type: z.literal("role-failed"),
    ...roleEventShape,
    state: z.enum([
      "failed",
      "timed-out",
      "malformed-response",
      "canceled",
      "unsupported-command-surface",
      "permission-denied"
    ]),
    usage: ProviderTokenUsageSchema.optional(),
    diagnostic: ProviderDiagnosticCodeSchema.optional()
  }).strict(),
  z.object({
    type: z.literal("handoff-recorded"),
    ...commonEventShape,
    source: z.enum(["auditor", "full-council"])
  }).strict(),
  z.object({
    type: z.literal("audit-verdict"),
    ...commonEventShape,
    verdict: AuditorVerdictSchema,
    round: z.number().int().min(0).max(2)
  }).strict(),
  z.object({
    type: z.literal("correction-started"),
    ...commonEventShape,
    round: z.number().int().min(1).max(2)
  }).strict(),
  z.object({
    type: z.literal("workflow-completed"),
    ...commonEventShape,
    state: z.literal("completed"),
    auditRounds: z.number().int().min(0).max(2),
    changedFileCount: CountSchema,
    fallbackCount: CountSchema,
    recovery: z.array(z.enum(recoveryStates)).max(recoveryStates.length)
  }).strict(),
  z.object({
    type: z.literal("workflow-failed"),
    ...commonEventShape,
    state: WorkflowStateSchema.exclude(["completed"]),
    auditRounds: z.number().int().min(0).max(2),
    changedFileCount: CountSchema,
    fallbackCount: CountSchema,
    recovery: z.array(z.enum(recoveryStates)).max(recoveryStates.length)
  }).strict()
]);

export const DashboardActivityCategorySchema = z.enum([
  "workflow",
  "role",
  "provider",
  "handoff",
  "audit"
]);

export const DashboardEventTypeSchema = z.enum([
  "workflow-started",
  "role-started",
  "provider-call-started",
  "provider-call-completed",
  "provider-call-failed",
  "role-completed",
  "role-failed",
  "handoff-recorded",
  "audit-verdict",
  "correction-started",
  "workflow-completed",
  "workflow-failed"
]);

export const DashboardActivitySchema = z.object({
  sequence: z.number().int().positive(),
  at: TimestampSchema,
  type: DashboardEventTypeSchema,
  category: DashboardActivityCategorySchema,
  text: z.string().trim().min(1).max(128),
  role: RoleIdSchema.optional(),
  phase: WorkflowPhaseSchema.optional(),
  state: z.enum([
    "failed",
    "timed-out",
    "malformed-response",
    "canceled",
    "unsupported-command-surface",
    "permission-denied"
  ]).optional(),
  diagnostic: ProviderDiagnosticCodeSchema.optional(),
  verdict: AuditorVerdictSchema.optional()
}).strict();

export const DashboardRoleStateSchema = z.object({
  role: RoleIdSchema,
  provider: ProviderIdSchema,
  model: ModelSchema,
  phase: WorkflowPhaseSchema.nullable(),
  status: z.enum(["pending", "running", "completed", "failed", "skipped"]),
  completedCalls: CountSchema,
  usage: ProviderTokenUsageSchema.optional()
}).strict();

export const DashboardUsageSchema = z.union([
  ProviderTokenUsageSchema,
  z.object({ reporting: z.literal("pending") }).strict()
]);

export const DashboardSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  runId: RunIdSchema,
  objective: z.string().trim().min(1).max(240),
  profile: z.enum(["focused", "standard", "full-council"]),
  state: z.union([z.literal("running"), WorkflowStateSchema]),
  startedAt: TimestampSchema,
  updatedAt: TimestampSchema,
  completedAt: TimestampSchema.optional(),
  roles: z.array(DashboardRoleStateSchema).length(3),
  providerCalls: z.object({
    expected: CountSchema,
    dispatched: CountSchema,
    completed: CountSchema,
    failed: CountSchema
  }).strict().superRefine((calls, context) => {
    if (calls.dispatched > calls.expected) {
      context.addIssue({ code: "custom", path: ["dispatched"], message: "Dispatched calls cannot exceed expected calls" });
    }
    if (calls.completed + calls.failed > calls.dispatched) {
      context.addIssue({ code: "custom", path: ["completed"], message: "Provider outcomes cannot exceed dispatched calls" });
    }
  }),
  auditRounds: z.object({
    current: z.number().int().min(0).max(2),
    maximum: z.number().int().min(0).max(2)
  }).strict(),
  auditorVerdict: AuditorVerdictSchema.nullable(),
  changedFileCount: CountSchema,
  fallbackCount: CountSchema,
  recovery: z.array(z.enum(recoveryStates)).max(recoveryStates.length),
  usage: DashboardUsageSchema,
  activity: z.array(DashboardActivitySchema).max(100)
}).strict();

export type DashboardEvent = z.infer<typeof DashboardEventSchema>;
export type DashboardActivity = z.infer<typeof DashboardActivitySchema>;
export type DashboardRoleState = z.infer<typeof DashboardRoleStateSchema>;
export type DashboardSnapshot = z.infer<typeof DashboardSnapshotSchema>;
export type DashboardObserver = (event: DashboardEvent) => Promise<void>;
