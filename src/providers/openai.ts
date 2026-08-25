import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import { redactSensitiveText } from "../runtime/redact.js";
import { isOfficialModel } from "../catalog/official-models.js";
import type { ProviderDiagnosticCode } from "./diagnostics.js";
import { parseTokenUsage, type ProviderTokenUsage } from "./token-usage.js";
import type {
  ModelAccess,
  ProviderAdapter,
  ProviderAuthentication,
  ProviderContext,
  ProviderInvocation,
  ProviderInvocationResult,
  ProviderProcessRunner,
  ProviderStatus
} from "./types.js";

const detectionTimeoutMs = 5_000;
const verificationTimeoutMs = 120_000;
const verificationPrompt = "Reply with exactly OK.";
const versionFrom = (value: string): string | undefined => value.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)?.[0];

function openAIAuth(value: string): ProviderAuthentication {
  if (/\b(not logged in|unauthenticated)\b/i.test(value)) return "unauthenticated";
  if (/\b(logged in|authenticated)\b/i.test(value)) return "authenticated";
  return "unknown";
}

function processState(result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderInvocationResult["state"] | undefined {
  if (result.canceled) return "canceled";
  if (result.timedOut) return "timed-out";
  if (result.exitCode !== 0) return "failed";
  return undefined;
}

type CodexOutput =
  | { state: "completed"; output: string; observedModelId?: string; usage: ProviderTokenUsage; preamble?: true }
  | { state: "failed"; diagnostics: ProviderDiagnosticCode }
  | { state: "malformed-response"; diagnostics: ProviderDiagnosticCode; output?: string; observedModelId?: string; usage?: ProviderTokenUsage };

function malformedCodexOutput(diagnostics: ProviderDiagnosticCode, observedModelId?: string, usage?: ProviderTokenUsage, output?: string): CodexOutput {
  return {
    state: "malformed-response",
    diagnostics,
    ...(output === undefined ? {} : { output }),
    ...(observedModelId === undefined ? {} : { observedModelId }),
    ...(usage === undefined ? {} : { usage })
  };
}

// A stream-level event type that names a failure or a model substitution is fatal.
const unsafeEventType = (value: unknown): boolean =>
  typeof value === "string" && /(error|fail|rerout|fallback|model[-_. ]?(?:switch|change))/i.test(value);

const substitutionText = /(rerout|fallback|substitut|model[-_. ]?(?:switch|change)|using (?:an? )?(?:another|different) model)/i;
const substitutionSignal = (item: Record<string, unknown>): boolean =>
  (typeof item.type === "string" && substitutionText.test(item.type))
  || (typeof item.message === "string" && substitutionText.test(item.message));

const nonFatalDiagnosticText = [
  /^`\[features\]\.[a-z0-9_.-]+` is deprecated\b/i,
  /^clamping [a-z][a-z0-9_-]* hook timeout to \d+(?:ms|s)\b/i,
  /^Skill descriptions were shortened to fit the skills context budget\b/i
];

const powershellShellSnapshotWarning =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,9}Z\s+WARN codex_core::shell_snapshot: Failed to create shell snapshot for powershell: Shell snapshot not supported yet for PowerShell$/;

const knownNonFatalDiagnostic = (item: Record<string, unknown>): boolean => {
  const message = item.message;
  return typeof message === "string"
    && nonFatalDiagnosticText.some(pattern => pattern.test(message));
};

const unsafeItem = (eventType: string, item: Record<string, unknown>): boolean => {
  if (eventType === "item.completed" && item.type === "error") {
    return !knownNonFatalDiagnostic(item) || substitutionSignal(item);
  }
  return (typeof item.type === "string" && unsafeEventType(item.type)) || substitutionSignal(item);
};

const completedItemTypes = new Set([
  "agent_message",
  "reasoning",
  "command_execution",
  "file_change",
  "mcp_tool_call",
  "collab_tool_call",
  "web_search",
  "todo_list",
  "error"
]);

const itemTypesWithFailureStatus = new Set([
  "command_execution",
  "file_change",
  "mcp_tool_call",
  "collab_tool_call"
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const hasOwn = (record: Record<string, unknown>, property: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, property);

const hasOwnAll = (record: Record<string, unknown>, properties: readonly string[]): boolean =>
  properties.every(property => hasOwn(record, property));

const codexUsageFields = [
  "input_tokens",
  "cached_input_tokens",
  "cache_write_input_tokens",
  "output_tokens",
  "reasoning_output_tokens"
] as const;

const exactCodexCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function parseCodexUsage(event: Record<string, unknown>): ProviderTokenUsage | undefined {
  if (!hasOwn(event, "usage") || !isRecord(event.usage)) return undefined;
  const usage = event.usage;
  // Codex serializes i64 counters. Restrict the JS boundary to safe integers so
  // the normalized accounting cannot silently round an otherwise valid i64.
  if (!codexUsageFields.every(field => hasOwn(usage, field) && exactCodexCount(usage[field]))) return undefined;
  return parseTokenUsage({
    input_tokens: usage.input_tokens,
    cached_input_tokens: usage.cached_input_tokens,
    output_tokens: usage.output_tokens
  });
}

const contradictoryItemFailureEvidence = (item: Record<string, unknown>): boolean =>
  (item.type !== "error" && item.type !== "mcp_tool_call" && hasOwn(item, "error"))
  || (item.status === "failed"
    && hasOwn(item, "status")
    && !itemTypesWithFailureStatus.has(typeof item.type === "string" ? item.type : ""));

const contradictorySuccessEventEvidence = (event: Record<string, unknown>): boolean =>
  hasOwn(event, "error") || (hasOwn(event, "status") && event.status === "failed");

const isOneOf = (value: unknown, options: readonly string[]): boolean =>
  typeof value === "string" && options.includes(value);

const validCommandExitCode = (value: unknown): boolean =>
  value === null
  || (typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= -2_147_483_648
    && value <= 2_147_483_647);

const optionalOwnedString = (record: Record<string, unknown>, property: string): boolean =>
  !hasOwn(record, property) || typeof record[property] === "string";

const validWebSearchAction = (action: unknown): boolean => {
  if (!isRecord(action) || !hasOwn(action, "type")) return false;
  switch (action.type) {
    case "search":
      return optionalOwnedString(action, "query")
        && (!hasOwn(action, "queries")
          || (Array.isArray(action.queries) && action.queries.every(query => typeof query === "string")));
    case "open_page":
      return optionalOwnedString(action, "url");
    case "find_in_page":
      return optionalOwnedString(action, "url") && optionalOwnedString(action, "pattern");
    case "other":
      return true;
    default:
      return false;
  }
};

const validCollabAgentState = (state: unknown): boolean =>
  isRecord(state)
  && hasOwn(state, "status")
  && isOneOf(state.status, ["pending_init", "running", "interrupted", "completed", "errored", "shutdown", "not_found"])
  && hasOwn(state, "message")
  && (state.message === null || typeof state.message === "string");

const validCollabToolCall = (item: Record<string, unknown>): boolean =>
  hasOwnAll(item, ["tool", "sender_thread_id", "receiver_thread_ids", "prompt", "agents_states", "status"])
  && isOneOf(item.tool, ["spawn_agent", "send_input", "wait", "close_agent"])
  && typeof item.sender_thread_id === "string"
  && Array.isArray(item.receiver_thread_ids)
  && item.receiver_thread_ids.every(receiver => typeof receiver === "string")
  && hasOwn(item, "prompt")
  && (item.prompt === null || typeof item.prompt === "string")
  && isRecord(item.agents_states)
  && Object.values(item.agents_states).every(validCollabAgentState)
  && isOneOf(item.status, ["completed", "failed"]);

const validMcpToolCall = (item: Record<string, unknown>): boolean => {
  const validResult = isRecord(item.result)
    && hasOwn(item.result, "content")
    && Array.isArray(item.result.content)
    && hasOwn(item.result, "structured_content");
  const validError = isRecord(item.error)
    && hasOwn(item.error, "message")
    && typeof item.error.message === "string";
  const validCompletedArm = item.status === "completed" && validResult && item.error === null;
  const validFailedResultArm = item.status === "failed" && validResult && item.error === null;
  const validFailedErrorArm = item.status === "failed" && item.result === null && validError;
  return hasOwnAll(item, ["server", "tool", "arguments", "result", "error", "status"])
    && typeof item.server === "string"
    && typeof item.tool === "string"
    && (validCompletedArm || validFailedResultArm || validFailedErrorArm);
};

const validCompletedItem = (item: Record<string, unknown>): boolean => {
  if (!hasOwn(item, "type") || typeof item.type !== "string") return false;
  // beta.16 and retained repository receipts predate the CLI's common item id on agent messages.
  const legacyIdlessAgentMessage = item.type === "agent_message" && !hasOwn(item, "id");
  if (!legacyIdlessAgentMessage && (!hasOwn(item, "id") || typeof item.id !== "string")) return false;
  switch (item.type) {
    case "agent_message":
    case "reasoning":
      return hasOwn(item, "text") && typeof item.text === "string";
    case "command_execution":
      return hasOwnAll(item, ["command", "aggregated_output", "exit_code", "status"])
        && typeof item.command === "string"
        && typeof item.aggregated_output === "string"
        && isOneOf(item.status, ["completed", "failed", "declined"])
        && validCommandExitCode(item.exit_code);
    case "file_change":
      return hasOwnAll(item, ["changes", "status"])
        && Array.isArray(item.changes)
        && item.changes.every(change => isRecord(change)
          && hasOwnAll(change, ["path", "kind"])
          && typeof change.path === "string"
          && isOneOf(change.kind, ["add", "delete", "update"]))
        && isOneOf(item.status, ["completed", "failed"]);
    case "mcp_tool_call":
      return validMcpToolCall(item);
    case "collab_tool_call":
      return validCollabToolCall(item);
    case "web_search":
      return hasOwnAll(item, ["query", "action"])
        && typeof item.query === "string"
        && validWebSearchAction(item.action);
    case "todo_list":
      return hasOwn(item, "items")
        && Array.isArray(item.items)
        && item.items.every(todo => isRecord(todo)
          && hasOwnAll(todo, ["text", "completed"])
          && typeof todo.text === "string"
          && typeof todo.completed === "boolean");
    case "error":
      return hasOwn(item, "message") && typeof item.message === "string";
    default:
      return false;
  }
};

function codexOutput(stdout: string, allowProgressMessages = false): CodexOutput {
  let output: string | undefined;
  let observedModelId: string | undefined;
  let messageCount = 0;
  let turnCompleted = false;
  let turnFailed = false;
  let invalidOrder = false;
  let terminalModelInvalid = false;
  let terminalUsageInvalid = false;
  let preambleSeen = false;
  let eventSeen = false;
  let usage: ProviderTokenUsage | undefined;
  for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
    if (powershellShellSnapshotWarning.test(line)) continue;
    let parsed: unknown;
    // Codex warning texts vary between builds, so leading non-JSON lines are recorded as a
    // preamble instead of enumerated: their content is never interpreted, and the caller may
    // accept a preambled turn only against Codex's owned receipt with a clean process exit.
    // Once the JSONL stream has started, a non-JSON line stays fatal.
    try { parsed = JSON.parse(line); } catch {
      if (!eventSeen) { preambleSeen = true; continue; }
      return malformedCodexOutput("openai-stream-invalid-json");
    }
    eventSeen = true;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return malformedCodexOutput("openai-stream-invalid-event");
    const event = parsed as Record<string, unknown>;
    if (!hasOwn(event, "type") || typeof event.type !== "string" || event.type.trim() === "") return malformedCodexOutput("openai-stream-invalid-event");
    if (turnCompleted || turnFailed) invalidOrder = true;
    if (unsafeEventType(event.type)) turnFailed = true;
    if (event.type === "turn.completed") {
      if (turnCompleted || turnFailed) invalidOrder = true;
      turnCompleted = true;
      if (hasOwn(event, "model")) {
        if (typeof event.model === "string" && event.model.trim() !== "") observedModelId = event.model;
        else terminalModelInvalid = true;
      }
      const parsedUsage = parseCodexUsage(event);
      if (parsedUsage === undefined) terminalUsageInvalid = true;
      else usage = parsedUsage;
      if (contradictorySuccessEventEvidence(event)) turnFailed = true;
    }
    if (event.type === "turn.failed" || event.type === "turn.cancelled" || event.type === "turn.canceled" || event.type === "error") {
      if (turnCompleted || turnFailed) invalidOrder = true;
      turnFailed = true;
    }
    const item = event.item;
    if (event.type === "item.completed") {
      if (!hasOwn(event, "item") || !isRecord(item)) return malformedCodexOutput("openai-stream-invalid-event");
      const itemTypeKnown = typeof item.type === "string" && completedItemTypes.has(item.type);
      if (!validCompletedItem(item)) {
        if (!itemTypeKnown && unsafeItem(event.type, item)) {
          turnFailed = true;
          continue;
        }
        return malformedCodexOutput("openai-stream-invalid-event");
      }
      if (unsafeItem(event.type, item)
        || contradictoryItemFailureEvidence(item)
        || contradictorySuccessEventEvidence(event)) turnFailed = true;
      const itemRecord = item;
      if (itemRecord.type === "agent_message" && typeof itemRecord.text === "string") {
        if (turnCompleted || turnFailed) invalidOrder = true;
        messageCount += 1;
        if (messageCount > 1 && !allowProgressMessages) invalidOrder = true;
        output = itemRecord.text;
      }
    } else if (isRecord(item) && unsafeItem(event.type, item)) {
      turnFailed = true;
    }
  }
  if (preambleSeen && !eventSeen) return malformedCodexOutput("openai-stream-invalid-json");
  if (turnFailed) return { state: "failed", diagnostics: "openai-stream-unsafe" };
  if (invalidOrder || (!allowProgressMessages && messageCount > 1)) return malformedCodexOutput("openai-stream-invalid-order", observedModelId, usage);
  if (output !== undefined && output.trim() === "") return malformedCodexOutput("openai-stream-message-blank", observedModelId, usage);
  if (!turnCompleted) return malformedCodexOutput("openai-stream-terminal-missing", observedModelId, usage, output);
  if (messageCount < 1 || output === undefined) return malformedCodexOutput("openai-stream-message-missing", observedModelId, usage, output);
  if (terminalModelInvalid || terminalUsageInvalid || usage === undefined) return malformedCodexOutput("openai-stream-invalid-event", observedModelId, undefined, output);
  return { state: "completed", output, ...(observedModelId === undefined ? {} : { observedModelId }), usage, ...(preambleSeen ? { preamble: true as const } : {}) };
}

async function readProbeReceipt(path: string | undefined): Promise<string | undefined> {
  if (path === undefined) return undefined;
  // The process-runner redacts stdout before this adapter parses it, so the receipt must pass
  // through the same redaction before any byte-equality comparison: a final message that only
  // mentions redactable text must not read as a receipt mismatch. Redaction is structure-safe
  // for JSON content, and the redacted receipt is also what downstream consumers may retain.
  try { return redactSensitiveText(await readFile(path, "utf8")); } catch { return undefined; }
}

export function createOpenAIAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    const versionResult = await context.runProcess({ command: "codex", args: ["--version"], cwd: context.cwd, timeoutMs: detectionTimeoutMs, ...(context.environment === undefined ? {} : { env: context.environment }) });
    if (versionResult.timedOut || versionResult.canceled) {
      return { provider: "openai", installed: false, auth: "unknown", recovery: ["retry"] };
    }
    if (versionResult.exitCode !== 0) {
      return { provider: "openai", installed: false, auth: "unknown", recovery: ["install-provider"] };
    }
    const authResult = await context.runProcess({ command: "codex", args: ["login", "status"], cwd: context.cwd, timeoutMs: detectionTimeoutMs, ...(context.environment === undefined ? {} : { env: context.environment }) });
    if (authResult.timedOut || authResult.canceled) {
      const version = versionFrom(versionResult.stdout);
      return { provider: "openai", installed: true, auth: "unknown", ...(version === undefined ? {} : { version }), recovery: ["retry"] };
    }
    const parsedAuth = openAIAuth(`${authResult.stdout}\n${authResult.stderr}`);
    const version = versionFrom(versionResult.stdout);
    if (authResult.exitCode !== 0 && parsedAuth !== "unauthenticated") {
      return { provider: "openai", installed: true, auth: "unknown", ...(version === undefined ? {} : { version }), recovery: ["retry"] };
    }
    const auth = parsedAuth;
    return { provider: "openai", installed: true, auth, ...(version === undefined ? {} : { version }), recovery: auth === "authenticated" ? [] : ["authenticate"] };
  }

  async function invoke(request: ProviderInvocation, options: { isolatedProbe?: boolean; outputLastMessagePath?: string } = {}): Promise<ProviderInvocationResult> {
      const base = { provider: "openai" as const, role: request.role, modelId: request.modelId };
      if (request.modelId.trim() === "") return { ...base, state: "failed", recovery: ["choose-model"] };
      const sandbox = request.readOnly ? "read-only" : "workspace-write";
      const isolationArgs = ["--skip-git-repo-check", "--ignore-user-config", "--ignore-rules"];
      const schemaPath = request.outputSchema === undefined
        ? undefined
        : join(tmpdir(), `three-aimigos-codex-schema-${randomUUID()}.json`);
      const ownedReceiptPath = request.outputSchema === undefined
        ? undefined
        : join(tmpdir(), `three-aimigos-codex-response-${randomUUID()}.json`);
      const receiptPath = options.outputLastMessagePath ?? ownedReceiptPath;
      const schemaArgs = schemaPath === undefined ? [] : ["--output-schema", schemaPath];
      const receiptArgs = receiptPath === undefined ? [] : ["--output-last-message", receiptPath];
      try {
        if (schemaPath !== undefined && request.outputSchema !== undefined) {
          await writeFile(schemaPath, request.outputSchema, { encoding: "utf8", flag: "wx" });
        }
        const result = await invokeProcess({ command: "codex", args: ["exec", ...isolationArgs, ...schemaArgs, ...receiptArgs, "--model", request.modelId, "--sandbox", sandbox, "--json", "-"], cwd: request.cwd, input: request.prompt, timeoutMs: request.timeoutMs, ...(request.environment === undefined ? {} : { env: { ...request.environment } }), ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }) });
        const state = processState(result);
        const receipt = await readProbeReceipt(receiptPath);
        const parsed = codexOutput(result.stdout, request.outputSchema !== undefined);
        const completedTimeoutIsAuthoritative = options.isolatedProbe === true
          && state === "timed-out"
          && parsed.state === "completed"
          && parsed.preamble !== true
          && receipt !== undefined
          && parsed.output === receipt;
        if (state === "timed-out" && options.isolatedProbe === true && parsed.state === "completed" && receipt !== undefined && parsed.output !== receipt) {
          return { ...base, state: "malformed-response", diagnostics: "openai-receipt-mismatch", recovery: ["retry"] };
        }
        if (state !== undefined && !completedTimeoutIsAuthoritative) {
          return { ...base, state, recovery: ["retry"] };
        }
        if (receipt !== undefined && "output" in parsed && parsed.output !== receipt) {
          return { ...base, state: "malformed-response", diagnostics: "openai-receipt-mismatch", recovery: ["retry"] };
        }
        // A completed turn behind a stdout preamble is accepted only with full proof: the
        // schema'd path where Codex owns the receipt, a clean process exit, and the receipt
        // byte-equal to the completed turn's final message. Anything less keeps the original
        // rejection, so a preamble can never widen what an unproven stream may claim. A
        // requested receipt that was never written is named distinctly, because with stdout
        // never retained the diagnostic code is the only evidence the next run leaves behind.
        if (parsed.state === "completed" && parsed.preamble === true
          && !(request.outputSchema !== undefined && state === undefined && receipt !== undefined && parsed.output === receipt)) {
          const receiptNeverWritten = receiptPath !== undefined && receipt === undefined && request.outputSchema !== undefined;
          return { ...base, state: "malformed-response", diagnostics: receiptNeverWritten ? "openai-receipt-missing" : "openai-stream-invalid-json", recovery: ["retry"] };
        }
        if (parsed.state !== "completed") return { ...base, state: parsed.state, diagnostics: parsed.diagnostics, recovery: ["retry"] };
        return { ...base, ...(parsed.observedModelId === undefined ? {} : { observedModelId: parsed.observedModelId }), state: "completed", output: parsed.output, usage: parsed.usage, recovery: [] };
      } catch {
        return { ...base, state: "failed", recovery: ["retry"] };
      } finally {
        if (schemaPath !== undefined) {
          try { await rm(schemaPath, { force: true }); } catch { /* best-effort cleanup */ }
        }
        if (ownedReceiptPath !== undefined) {
          try { await rm(ownedReceiptPath, { force: true }); } catch { /* best-effort cleanup */ }
        }
      }
  }

  async function validateModel(modelId: string, options: { allowBillableProbe: boolean; context: ProviderContext }): Promise<ModelAccess> {
    if (modelId.trim() === "") return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const status = await detect(options.context);
    if (!status.installed) return { modelId, availability: "unavailable", recovery: status.recovery };
    if (status.auth !== "authenticated") return { modelId, availability: "unavailable", recovery: status.recovery };
    if (!isOfficialModel("openai", modelId)) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    if (!options.allowBillableProbe) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const outputLastMessagePath = join(options.context.cwd, `.three-aimigos-codex-probe-${randomUUID()}.txt`);
    let probe: ProviderInvocationResult;
    try {
      probe = await invoke({ role: "auditor", modelId, cwd: options.context.cwd, prompt: verificationPrompt, timeoutMs: verificationTimeoutMs, readOnly: true, ...(options.context.environment === undefined ? {} : { environment: options.context.environment }) }, { isolatedProbe: true, outputLastMessagePath });
    } finally {
      try { await rm(outputLastMessagePath, { force: true }); } catch { /* the outer isolated-directory cleanup remains authoritative */ }
    }
    if (probe.state !== "completed") return { modelId, availability: "unavailable", recovery: probe.recovery.length === 0 ? ["retry"] : probe.recovery };
    if (probe.observedModelId !== undefined && probe.observedModelId !== modelId) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    return probe.output === "OK"
      ? { modelId, availability: "verified", recovery: [] }
      : { modelId, availability: "unavailable", recovery: ["retry"] };
  }

  return { id: "openai", displayName: "OpenAI", detect, discoverModels() { return Promise.resolve([]); }, validateModel, invoke };
}

export const openAIAdapter = createOpenAIAdapter();
