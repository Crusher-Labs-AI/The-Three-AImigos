import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  ProjectConfigSchema,
  RoleIdSchema,
  type ProjectConfig
} from "../config/schema.js";
import { loadProjectConfig } from "../config/store.js";
import {
  CapabilityNeedSchema,
  WorkflowRequestSchema,
  WorkflowResultSchema,
  type WorkflowDisclosure,
  type WorkflowRequest,
  type WorkflowResult
} from "../orchestration/contracts.js";
import {
  runWorkflow,
  type WorkflowDependencies
} from "../orchestration/orchestrator.js";

export const StartRequestSchema = z.object({
  objective: z.string().trim().min(1),
  acceptanceCriteria: z.array(z.string().trim().min(1)),
  paths: z.array(z.string().trim().min(1)),
  capabilityNeeds: z.array(CapabilityNeedSchema),
  materialDeliverable: z.boolean(),
  wholeRepository: z.boolean(),
  focusedRole: RoleIdSchema.optional()
}).strict().superRefine((request, context) => {
  if (!request.wholeRepository && request.paths.length === 0) {
    context.addIssue({ code: "custom", path: ["paths"], message: "A permitted path or whole-repository request is required" });
  }
});

export type StartRequest = z.infer<typeof StartRequestSchema>;

export interface StartDependencies {
  loadConfig(root: string): Promise<ProjectConfig>;
  registry: WorkflowDependencies["registry"];
  disclose(disclosure: WorkflowDisclosure): void | Promise<void>;
  createRunId(): string;
  executeWorkflow(request: WorkflowRequest, dependencies: WorkflowDependencies): Promise<WorkflowResult>;
}

const defaultStartDependencies = {
  loadConfig: loadProjectConfig,
  createRunId: randomUUID,
  executeWorkflow: runWorkflow
};

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}

const terminalEscape = String.fromCodePoint(0x1B);
const terminalBell = String.fromCodePoint(0x07);
const terminalStringTerminator = String.fromCodePoint(0x9C);
const terminalOsc = String.fromCodePoint(0x9D);
const terminalCsi = String.fromCodePoint(0x9B);
const terminalSequences = [
  new RegExp(`${terminalEscape}\\][^${terminalBell}${terminalEscape}]*(?:${terminalBell}|${terminalEscape}\\\\)?`, "gu"),
  new RegExp(`${terminalOsc}[^${terminalBell}${terminalStringTerminator}]*(?:${terminalBell}|${terminalStringTerminator})?`, "gu"),
  new RegExp(`${terminalEscape}\\[[0-?]*[ -/]*[@-~]`, "gu"),
  new RegExp(`${terminalCsi}[0-?]*[ -/]*[@-~]`, "gu"),
  new RegExp(`${terminalEscape}[PX^_][\\s\\S]*?(?:${terminalEscape}\\\\|${terminalBell}|$)`, "gu"),
  new RegExp(terminalEscape, "gu")
] as const;
const terminalControlCharacters = new RegExp(
  `[${String.fromCodePoint(0)}-${String.fromCodePoint(8)}${String.fromCodePoint(11)}${String.fromCodePoint(12)}${String.fromCodePoint(14)}-${String.fromCodePoint(31)}${String.fromCodePoint(127)}-${String.fromCodePoint(159)}]`,
  "gu"
);

export function sanitizeTerminalText(value: string): string {
  const withoutSequences = terminalSequences.reduce((sanitized, sequence) => sanitized.replace(sequence, ""), value);
  return withoutSequences
    .replace(/\r\n?/gu, "\n")
    .replace(terminalControlCharacters, "")
    .replace(/\p{Cf}/gu, "");
}

function presentResponseText(value: string): string {
  return sanitizeTerminalText(value) || "Unavailable";
}

function presentResponseList(values: readonly string[]): string {
  const rendered = values.map(sanitizeTerminalText).filter(value => value !== "").join("; ");
  return rendered || "None provided";
}

export function presentWorkflowDisclosure(disclosure: WorkflowDisclosure): string {
  if (disclosure.type === "whole-repository") {
    return `Notice: ${disclosure.message}\n`;
  }
  if (disclosure.type === "coordination-handoff") {
    return `Notice: ${disclosure.message}\n`;
  }
  const calls = disclosure.calls.map(call =>
    `- ${call.role}: ${call.provider} / ${call.model} (${call.phase}${call.conditional ? ", conditional" : ""})`
  );
  return `${disclosure.message}\n${calls.join("\n")}\nProvider calls may consume subscription quota or credits.\n`;
}

export function presentWorkflowResult(result: WorkflowResult): string {
  const recovery = result.recovery.length === 0
    ? ""
    : `Recovery: ${result.recovery.join(", ")}\n`;
  const responses = result.responses.flatMap(response => [
    `${response.role === "architect" ? "Architect" : response.role === "auditor" ? "Auditor" : "Visionary"} result: ${presentResponseText(response.result)}`,
    `Evidence: ${presentResponseList(response.evidence)}`,
    `Assumptions: ${presentResponseList(response.assumptions)}`,
    `Risks: ${presentResponseList(response.risks)}`,
    `Next action: ${presentResponseText(response.nextAction)}`,
    `Files: ${presentResponseList(response.files)}`,
    `Verification: ${presentResponseList(response.verification)}`
  ]);
  return `Workflow state: ${result.state}\n${responses.join("\n")}${responses.length === 0 ? "" : "\n"}${recovery}`;
}

export function workflowExitCode(result: WorkflowResult): 0 | 1 | 2 {
  if (result.state === "completed") return 0;
  if (result.state === "invalid-request" || result.state === "permission-denied") return 2;
  return 1;
}

export async function runStart(
  root: string,
  input: unknown,
  dependencies: Omit<StartDependencies, "loadConfig" | "createRunId" | "executeWorkflow"> & Partial<Pick<StartDependencies, "loadConfig" | "createRunId" | "executeWorkflow">>
): Promise<WorkflowResult> {
  const startRequest = deepFreeze(StartRequestSchema.parse(input));
  const loadConfig = dependencies.loadConfig ?? defaultStartDependencies.loadConfig;
  const createRunId = dependencies.createRunId ?? defaultStartDependencies.createRunId;
  const executeWorkflow = dependencies.executeWorkflow ?? defaultStartDependencies.executeWorkflow;
  const config = ProjectConfigSchema.parse(await loadConfig(root));
  const paths = startRequest.wholeRepository ? ["."] : startRequest.paths;
  const roles = ["architect", "auditor", "visionary"] as const;
  const request = deepFreeze(WorkflowRequestSchema.parse({
    runId: createRunId(),
    config,
    objective: startRequest.objective,
    acceptanceCriteria: startRequest.acceptanceCriteria,
    projectRoot: root,
    permittedPaths: paths,
    context: {
      entries: startRequest.wholeRepository
        ? [{ kind: "repository", path: ".", roles: [...roles] }]
        : paths.map(path => ({ kind: "file" as const, path, roles: [...roles] })),
      priorDecisions: []
    },
    capabilityNeeds: startRequest.capabilityNeeds,
    materialDeliverable: startRequest.materialDeliverable,
    ...(startRequest.focusedRole === undefined ? {} : { focusedRole: startRequest.focusedRole }),
    wholeRepository: startRequest.wholeRepository,
    deadlineMs: null,
    retryBudget: 0
  }));
  return WorkflowResultSchema.parse(await executeWorkflow(request, {
    registry: dependencies.registry,
    disclose: dependencies.disclose
  }));
}
