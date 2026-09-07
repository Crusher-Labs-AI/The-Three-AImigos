import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  ProjectConfigSchema,
  RoleIdSchema,
  type ProjectConfig
} from "../config/schema.js";
import { loadProjectConfig } from "../config/store.js";
import type { DashboardObserver } from "../dashboard/contracts.js";
import { createDashboardObserver } from "../dashboard/snapshot-store.js";
import { redactSensitiveText } from "../runtime/redact.js";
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
  focusedRole: RoleIdSchema.optional(),
  timeoutSeconds: z.number().int().min(1).max(86_400).optional()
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
  createObserver?(root: string, request: WorkflowRequest): DashboardObserver;
  executeWorkflow(request: WorkflowRequest, dependencies: WorkflowDependencies): Promise<WorkflowResult>;
}

const defaultStartDependencies = {
  loadConfig: loadProjectConfig,
  createRunId: randomUUID,
  createObserver: createDashboardObserver,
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
const cancel = 0x18;
const substitute = 0x1A;
const stringTerminator = 0x9C;
const csi = 0x9B;
const dcs = 0x90;
const osc = 0x9D;
const sos = 0x98;
const pm = 0x9E;
const apc = 0x9F;
const standaloneEscapeCommands = new Set<number>([
  0x36, 0x37, 0x38, 0x39, // DEC index and cursor commands
  0x3C, 0x3D, 0x3E, // VT/DEC mode and keypad commands
  0x63, // RIS
  0x60, 0x61, 0x62, 0x64, // ECMA-48 DMI, INT, EMI, and CMD
  0x6E, 0x6F, 0x7C, 0x7D, 0x7E // ISO 2022 locking shifts
]);

type TerminalParserState = "ground" | "escape" | "escape-intermediate" | "csi" | "osc" | "string";

function stateForC1Introducer(code: number): TerminalParserState | undefined {
  if (code === csi) return "csi";
  if (code === osc) return "osc";
  if (code === dcs || code === sos || code === pm || code === apc) return "string";
  return undefined;
}

function stateForEscapeIntroducer(code: number): TerminalParserState | undefined {
  if (code === 0x5B) return "csi";
  if (code === 0x5D) return "osc";
  if (code === 0x50 || code === 0x58 || code === 0x5E || code === 0x5F) return "string";
  if (code === 0x5C) return "ground";
  return undefined;
}

function isResidualControl(code: number): boolean {
  return (code >= 0 && code <= 0x1F) || (code >= 0x7F && code <= 0x9F);
}

function isRecognizedSingleByteEscapeCommand(code: number): boolean {
  // ESC @ through ESC _ are the 7-bit representation of C1 controls.
  return (code >= 0x40 && code <= 0x5F) || standaloneEscapeCommands.has(code);
}

export function sanitizeTerminalText(value: string): string {
  let sanitized = "";
  let state: TerminalParserState = "ground";

  // CAN/SUB cancel, while ESC and C1 introducers replace any active sequence.
  // A CSI line break is emitted once and resets parsing to ground.
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);

    if (code === cancel || code === substitute) {
      state = "ground";
      continue;
    }
    if (code === escape) {
      state = "escape";
      continue;
    }
    if (code === stringTerminator) {
      state = "ground";
      continue;
    }
    const c1State = stateForC1Introducer(code);
    if (c1State !== undefined) {
      state = c1State;
      continue;
    }

    const lineBreakIsVisible = state === "ground"
      || state === "escape"
      || state === "escape-intermediate"
      || state === "csi";
    if (lineBreakIsVisible && code === carriageReturn) {
      sanitized += "\n";
      if (value.charCodeAt(index + 1) === lineFeed) index += 1;
      state = "ground";
      continue;
    }
    if (lineBreakIsVisible && code === lineFeed) {
      sanitized += "\n";
      state = "ground";
      continue;
    }

    if (state === "osc") {
      if (code === bell) state = "ground";
      continue;
    }
    if (state === "string") continue;

    if (state === "csi") {
      if (code >= 0x40 && code <= 0x7E) state = "ground";
      continue;
    }

    if (state === "escape") {
      const escapeState = stateForEscapeIntroducer(code);
      if (escapeState !== undefined) {
        state = escapeState;
        continue;
      }
      if (code >= 0x20 && code <= 0x2F) {
        state = "escape-intermediate";
        continue;
      }
      state = "ground";
      if (isRecognizedSingleByteEscapeCommand(code)) continue;
      if (!isResidualControl(code)) sanitized += String.fromCharCode(code);
      continue;
    }

    if (state === "escape-intermediate") {
      if (code >= 0x20 && code <= 0x2F) continue;
      state = "ground";
      if (code < 0x30 || code > 0x7E) {
        if (!isResidualControl(code)) sanitized += String.fromCharCode(code);
      }
      continue;
    }

    if (isResidualControl(code)) continue;
    sanitized += String.fromCharCode(code);
  }
  return sanitized.replace(/\p{Cf}/gu, "");
}

function prepareDisplayValue(value: string): string {
  // Collapse every visual line boundary before redaction so split credentials
  // cannot bypass a single-line credential pattern in terminal output.
  return redactSensitiveText(sanitizeTerminalText(value).replace(/\r\n?|[\n\u2028\u2029]/g, ""));
}

function presentResponseText(value: string): string {
  return prepareDisplayValue(value) || "Unavailable";
}

function presentResponseList(values: readonly string[], separator = "; "): string {
  const rendered = values.map(prepareDisplayValue).filter(value => value !== "").join(separator);
  return rendered || "None provided";
}

function presentRole(role: string): string {
  if (role === "architect") return presentResponseText("Architect");
  if (role === "auditor") return presentResponseText("Auditor");
  if (role === "visionary") return presentResponseText("Visionary");
  return presentResponseText(role);
}

export function presentWorkflowDisclosure(disclosure: WorkflowDisclosure): string {
  if (disclosure.type === "whole-repository") {
    return `Notice: ${presentResponseText(disclosure.message)}\n`;
  }
  if (disclosure.type === "coordination-handoff") {
    return `Notice: ${presentResponseText(disclosure.message)}\n`;
  }
  const calls = disclosure.calls.map(call =>
    `- ${presentResponseText(call.role)}: ${presentResponseText(call.provider)} / ${presentResponseText(call.model)} (${presentResponseText(call.phase)}${call.conditional ? ", conditional" : ""})`
  );
  return `${presentResponseText(disclosure.message)}\n${calls.join("\n")}\nProvider calls may consume subscription quota or credits.\n`;
}

export function presentWorkflowResult(result: WorkflowResult): string {
  const diagnosticAdvice: Partial<Record<NonNullable<WorkflowResult["diagnostics"]>[number]["code"], string>> = {
    "gemini-exit-untrusted-workspace": "Gemini has not trusted this project. Open Gemini in this project and review its workspace trust prompt before retrying.",
    "gemini-exit-quota": "Quota exhausted. Restore quota or use three-aimigos configure to choose an available model before retrying.",
    "gemini-exit-auth": "Gemini authentication failed. Sign in to Gemini before retrying.",
    "gemini-exit-model-unavailable": "The selected model is unavailable. Use three-aimigos configure to choose an available model.",
    "gemini-exit-usage": "Gemini rejected the command arguments. Check CLI compatibility before retrying.",
    "gemini-exit-unavailable": "Gemini reported a service outage. Retry after the service recovers.",
    "gemini-exit-network": "Gemini could not reach the service. Check the connection before retrying."
  };
  const diagnostics = (result.diagnostics ?? []).map(item => {
    const advice = diagnosticAdvice[item.code];
    return `- ${presentRole(item.role)}: ${presentResponseText(item.provider)} / ${presentResponseText(item.model)} (${presentResponseText(item.phase)}): ${presentResponseText(item.code)}${advice === undefined ? "" : `\n  ${advice}`}`;
  });
  const failures = diagnostics.length === 0 ? "" : `Provider failures:\n${diagnostics.join("\n")}\n`;
  const recovery = result.recovery.length === 0
    ? ""
    : `Recovery: ${presentResponseList(result.recovery, ", ")}\n`;
  const providerCalls = result.providerCalls.length === 0
    ? ""
    : `Provider calls:\n${result.providerCalls.map(call =>
      `- ${presentRole(call.role)}: ${presentResponseText(call.provider)} / ${presentResponseText(call.model)} (${presentResponseText(call.phase)})`
    ).join("\n")}\n`;
  const responses = result.responses.flatMap(response => [
    `${presentRole(response.role)} result: ${presentResponseText(response.result)}`,
    ...(response.role === "auditor" ? [`Auditor verdict: ${presentResponseText(response.verdict)}`] : []),
    `Confidence: ${presentResponseText(response.confidence)}`,
    `Evidence: ${presentResponseList(response.evidence)}`,
    `Assumptions: ${presentResponseList(response.assumptions)}`,
    `Risks: ${presentResponseList(response.risks)}`,
    `Next action: ${presentResponseText(response.nextAction)}`,
    `Files: ${presentResponseList(response.files)}`,
    `Verification: ${presentResponseList(response.verification)}`
  ]);
  const hasExplicitDisagreement = result.disagreements.some(disagreement =>
    disagreement.positions.some(position => position.role === "auditor" && position.verdict !== "APPROVED")
  );
  const councilPerspectives = result.disagreements.length === 0
    ? ""
    : `${hasExplicitDisagreement ? "Disagreements" : "Council perspectives"}:\n${result.disagreements.flatMap(disagreement => [
      `Topic: ${presentResponseText(disagreement.topic)}`,
      ...disagreement.positions.map(position =>
        `- ${presentRole(position.role)}: ${presentResponseText(position.result)} | Evidence: ${presentResponseList(position.evidence)}${position.role === "auditor" ? ` | Verdict: ${presentResponseText(position.verdict)}` : ""}`
      )
    ]).join("\n")}\n`;
  return `Workflow state: ${presentResponseText(result.state)}\nProfile: ${presentResponseText(result.profile)}\n${providerCalls}${failures}${responses.join("\n")}${responses.length === 0 ? "" : "\n"}${councilPerspectives}${recovery}`;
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
  const createObserver = dependencies.createObserver ?? defaultStartDependencies.createObserver;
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
    deadlineMs: (startRequest.timeoutSeconds ?? 300) * 1_000,
    retryBudget: 0
  }));
  let onEvent: DashboardObserver | undefined;
  if (config.retention !== "none") {
    try {
      onEvent = createObserver(root, request);
    } catch {
      // Dashboard setup is optional and must not block a workflow.
    }
  }
  return WorkflowResultSchema.parse(await executeWorkflow(request, {
    registry: dependencies.registry,
    disclose: dependencies.disclose,
    ...(onEvent === undefined ? {} : { onEvent })
  }));
}
