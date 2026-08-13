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

const escape = 0x1B;
const bell = 0x07;
const carriageReturn = 0x0D;
const lineFeed = 0x0A;
const stringTerminator = 0x9C;
const csi = 0x9B;
const dcs = 0x90;
const osc = 0x9D;
const sos = 0x98;
const pm = 0x9E;
const apc = 0x9F;

function skipCsi(input: string, start: number): number {
  for (let index = start; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code >= 0x40 && code <= 0x7E) return index + 1;
  }
  return input.length;
}

function skipString(input: string, start: number, acceptsBell: boolean): number {
  for (let index = start; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if ((acceptsBell && code === bell) || code === stringTerminator) return index + 1;
    if (code === escape && input.charCodeAt(index + 1) === 0x5C) return index + 2;
  }
  return input.length;
}

function skipEscapeSequence(input: string, start: number): number {
  let index = start;
  while (index < input.length) {
    const code = input.charCodeAt(index);
    if (code < 0x20 || code > 0x2F) break;
    index += 1;
  }
  return index < input.length && input.charCodeAt(index) >= 0x30 && input.charCodeAt(index) <= 0x7E
    ? index + 1
    : start;
}

export function sanitizeTerminalText(value: string): string {
  let sanitized = "";
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === carriageReturn) {
      sanitized += "\n";
      if (value.charCodeAt(index + 1) === lineFeed) index += 1;
      continue;
    }
    if (code === lineFeed) {
      sanitized += "\n";
      continue;
    }
    if (code === escape) {
      const introducer = value.charCodeAt(index + 1);
      if (introducer === 0x5B) {
        index = skipCsi(value, index + 2) - 1;
        continue;
      }
      if (introducer === 0x5D) {
        index = skipString(value, index + 2, true) - 1;
        continue;
      }
      if (introducer === 0x50 || introducer === 0x58 || introducer === 0x5E || introducer === 0x5F) {
        index = skipString(value, index + 2, false) - 1;
        continue;
      }
      index = skipEscapeSequence(value, index + 1) - 1;
      continue;
    }
    if (code === csi) {
      index = skipCsi(value, index + 1) - 1;
      continue;
    }
    if (code === osc) {
      index = skipString(value, index + 1, true) - 1;
      continue;
    }
    if (code === dcs || code === sos || code === pm || code === apc) {
      index = skipString(value, index + 1, false) - 1;
      continue;
    }
    if ((code >= 0 && code <= 0x1F) || (code >= 0x7F && code <= 0x9F)) continue;
    sanitized += String.fromCharCode(code);
  }
  return sanitized.replace(/\p{Cf}/gu, "");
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
