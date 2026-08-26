import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import { isOfficialModel } from "../catalog/official-models.js";
import type { ProviderDiagnosticCode } from "./diagnostics.js";
import { parseTokenUsage, type ProviderTokenUsage } from "./token-usage.js";
import type {
  ModelAccess,
  ModelDescriptor,
  ProviderAdapter,
  ProviderAuthentication,
  ProviderContext,
  ProviderInvocation,
  ProviderInvocationResult,
  ProviderProcessRunner,
  ProviderStatus
} from "./types.js";

const detectionTimeoutMs = 15_000;
const verificationTimeoutMs = 120_000;
const verificationPrompt = "Reply with exactly OK.";
const modelIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

interface ModelListing {
  auth: ProviderAuthentication;
  defaultModelId: string;
  models: ModelDescriptor[];
}

interface InstallationInspection {
  status: ProviderStatus;
  listing?: ModelListing;
}

interface ParsedStream {
  output: string;
  observedModelId: string;
  usage: ProviderTokenUsage;
}

type StreamParseResult = { parsed: ParsedStream } | { diagnostics: ProviderDiagnosticCode };
type StreamRecordsResult = { records: Record<string, unknown>[] } | { diagnostics: ProviderDiagnosticCode };
type AssistantStopReason = "tool_use" | "end_turn" | "stop_sequence";
type TerminalStopReason = Exclude<AssistantStopReason, "tool_use">;
type AssistantTextResult = {
  text: string;
  terminal: boolean;
  stopReason: AssistantStopReason;
  clientToolUseIds: string[];
} | { diagnostics: ProviderDiagnosticCode };
type StreamLifecycle = "uninitialized" | "pre-terminal" | "awaiting-result" | "completed";

function versionFrom(value: string): string | undefined {
  return value.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)?.[0];
}

function authFromHeader(value: string): ProviderAuthentication {
  if (value === "You are not authenticated.") return "unauthenticated";
  if (value === "You are using XAI_API_KEY." || value === "You are authenticated via deployment key.") return "authenticated";
  if (/^You are logged in with [\x21-\x7E]+\.$/.test(value)) return "authenticated";
  if (/^Model '[A-Za-z0-9][A-Za-z0-9._-]*' is using its own API key\.$/.test(value)) return "authenticated";
  return "unknown";
}

function parseModelListing(stdout: string): ModelListing | undefined {
  const lines = stdout.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines.length < 6 || lines[1] !== "" || lines[3] !== "" || lines[4] !== "Available models:") return undefined;

  const auth = authFromHeader(lines[0] ?? "");
  if (auth === "unknown") return undefined;
  const defaultMatch = /^Default model: ([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(lines[2] ?? "");
  if (defaultMatch === null) return undefined;
  const defaultModelId = defaultMatch[1] as string;

  const modelIds = new Set<string>();
  const models: ModelDescriptor[] = [];
  let markedDefault: string | undefined;
  for (const line of lines.slice(5)) {
    const entry = /^ {2}([*-]) ([A-Za-z0-9][A-Za-z0-9._-]*)( \(default\))?$/.exec(line);
    if (entry === null) return undefined;
    const marker = entry[1];
    const modelId = entry[2] as string;
    const defaultSuffix = entry[3];
    const isDefault = marker === "*";
    if (isDefault !== (defaultSuffix !== undefined) || modelIds.has(modelId)) return undefined;
    if (isDefault) {
      if (markedDefault !== undefined) return undefined;
      markedDefault = modelId;
    }
    modelIds.add(modelId);
    models.push({
      provider: "xai",
      id: modelId,
      displayName: modelId,
      availability: "known",
      capabilities: isDefault ? ["default"] : []
    });
  }
  if (models.length === 0 || markedDefault !== defaultModelId || !modelIdPattern.test(defaultModelId)) return undefined;
  return { auth, defaultModelId, models };
}

function helpExposesModelsCommand(help: string): boolean {
  const lines = help.split(/\r?\n/);
  const commandsIndex = lines.indexOf("Commands:");
  if (commandsIndex < 0) return false;
  const firstEntry = lines[commandsIndex + 1];
  if (firstEntry === undefined || /^[ \t]*$/.test(firstEntry)) return false;
  const indentation = firstEntry.match(/^([ \t]+)/)?.[1];
  if (indentation === undefined) return false;

  for (const line of lines.slice(commandsIndex + 1)) {
    if (/^[ \t]*$/.test(line) || /^[ \t]+/.exec(line)?.[0] !== indentation) return false;
    const entry = line.slice(indentation.length);
    const separator = /\t| {2,}/.exec(entry);
    if (separator === null) return false;
    const signature = entry.slice(0, separator.index);
    const description = entry.slice(separator.index + separator[0].length);
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(signature) || !/[A-Za-z0-9]/.test(description)) return false;
    if (signature === "models") return true;
  }
  return false;
}

function helpOptionNames(help: string): Set<string> {
  const lines = help.split(/\r?\n/);
  const optionsIndex = lines.indexOf("Options:");
  const commandsIndex = lines.indexOf("Commands:");
  if (optionsIndex < 0 || commandsIndex <= optionsIndex) return new Set();
  const names = new Set<string>();
  for (const line of lines.slice(optionsIndex + 1, commandsIndex)) {
    const match = /^\s+(?:-[A-Za-z],\s+)?--([a-z][a-z0-9-]*)(?:[ =]|$)/.exec(line);
    if (match !== null) names.add(match[1] as string);
  }
  return names;
}

function helpSupportsInvocation(help: string, request: ProviderInvocation): boolean {
  const names = helpOptionNames(help);
  const required = ["single", "model", "output-format", "no-subagents", "verbatim", "disallowed-tools"];
  if (request.readOnly) required.push("permission-mode", "sandbox", "tools");
  else required.push("always-approve");
  if (request.readOnly && request.role !== "visionary") required.push("disable-web-search");
  return required.every(name => names.has(name));
}

function streamRecords(stdout: string): StreamRecordsResult {
  const lines = stdout.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines.length === 0 || lines.some(line => line === "")) return { diagnostics: "xai-stream-invalid-json" };
  const records: Record<string, unknown>[] = [];
  try {
    for (const line of lines) {
      const value: unknown = JSON.parse(line);
      if (value === null || typeof value !== "object" || Array.isArray(value)) return { diagnostics: "xai-stream-invalid-json" };
      records.push(value as Record<string, unknown>);
    }
  } catch {
    return { diagnostics: "xai-stream-invalid-json" };
  }
  return { records };
}

function isSelectedOrBuildModel(reportedModelId: unknown, selectedModelId: string): boolean {
  return reportedModelId === selectedModelId || reportedModelId === `${selectedModelId}-build`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function hasOwn(record: Record<string, unknown>, property: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, property);
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return isNonNegativeFiniteNumber(value) && Number.isSafeInteger(value);
}

function validMessagesUsage(value: unknown, serverToolUse: "required" | "optional"): value is Record<string, unknown> {
  if (!isPlainRecord(value)) return false;
  if (
    !hasOwn(value, "input_tokens")
    || !isNonNegativeSafeInteger(value.input_tokens)
    || !hasOwn(value, "output_tokens")
    || !isNonNegativeSafeInteger(value.output_tokens)
    || !hasOwn(value, "cache_read_input_tokens")
    || !isNonNegativeSafeInteger(value.cache_read_input_tokens)
    || !hasOwn(value, "cache_creation_input_tokens")
    || !isNonNegativeSafeInteger(value.cache_creation_input_tokens)
  ) return false;
  // Captured Grok Build 1.0.5 output omits server_tool_use from the assistant frame's usage
  // and always carries it on the result frame's usage. Only a truly absent field is an
  // omission; a reachable but non-own value is a hostile shape and never counts as either.
  if (!hasOwn(value, "server_tool_use")) return serverToolUse === "optional" && !("server_tool_use" in value);
  return isPlainRecord(value.server_tool_use)
    && hasOwn(value.server_tool_use, "web_search_requests")
    && isNonNegativeSafeInteger(value.server_tool_use.web_search_requests);
}

function validModelUsageRow(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  const integerFields = [
    "inputTokens",
    "outputTokens",
    "cacheReadInputTokens",
    "cacheCreationInputTokens",
    "webSearchRequests"
  ];
  if (integerFields.some(field => !hasOwn(value, field) || !isNonNegativeSafeInteger(value[field]))) return false;
  if (!hasOwn(value, "costUSD") || !isNonNegativeFiniteNumber(value.costUSD)) return false;
  return !hasOwn(value, "contextWindow")
    || (isNonNegativeSafeInteger(value.contextWindow) && value.contextWindow > 0);
}

function userToolResultIds(record: Record<string, unknown>, sessionId: string): string[] | undefined {
  if (
    !hasOwn(record, "session_id")
    || record.session_id !== sessionId
    || !hasOwn(record, "message")
    || !isPlainRecord(record.message)
  ) return undefined;
  const message = record.message;
  if (
    hasOwn(message, "error")
    || !hasOwn(message, "role")
    || message.role !== "user"
    || !hasOwn(message, "content")
    || !Array.isArray(message.content)
    || message.content.length === 0
  ) return undefined;
  const ids: string[] = [];
  for (const block of message.content) {
    if (
      !isPlainRecord(block)
      || hasOwn(block, "error")
      || !hasOwn(block, "type")
      || block.type !== "tool_result"
      || !hasOwn(block, "tool_use_id")
      || !isNonBlankString(block.tool_use_id)
      || !hasOwn(block, "content")
      || !(typeof block.content === "string" || Array.isArray(block.content))
      || !hasOwn(block, "is_error")
      || typeof block.is_error !== "boolean"
      || ids.includes(block.tool_use_id)
    ) return undefined;
    ids.push(block.tool_use_id);
  }
  return ids;
}

function validWebSearchResultContent(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.every(entry => isPlainRecord(entry)
      && hasOwn(entry, "type")
      && entry.type === "web_search_result"
      && hasOwn(entry, "url")
      && isNonBlankString(entry.url)
      && hasOwn(entry, "title")
      && typeof entry.title === "string");
  }
  return isPlainRecord(value)
    && hasOwn(value, "type")
    && value.type === "web_search_tool_result_error"
    && hasOwn(value, "error_code")
    && value.error_code === "unavailable";
}

function textFromAssistant(record: Record<string, unknown>, modelId: string, sessionId: string): AssistantTextResult {
  if (
    !hasOwn(record, "message")
    || !hasOwn(record, "parent_tool_use_id")
    || !(record.parent_tool_use_id === null || isNonBlankString(record.parent_tool_use_id))
    || !hasOwn(record, "session_id")
    || record.session_id !== sessionId
    || !hasOwn(record, "uuid")
    || !isNonBlankString(record.uuid)
  ) return { diagnostics: "xai-stream-terminal-invalid" };
  const message = record.message;
  if (!isPlainRecord(message)) return { diagnostics: "xai-stream-terminal-invalid" };
  const messageRecord = message;
  if (hasOwn(messageRecord, "error")) return { diagnostics: "xai-stream-terminal-invalid" };
  if (!hasOwn(messageRecord, "model") || !isSelectedOrBuildModel(messageRecord.model, modelId)) return { diagnostics: "xai-stream-model-mismatch" };
  if (
    !hasOwn(messageRecord, "id")
    || !isNonBlankString(messageRecord.id)
    || !hasOwn(messageRecord, "type")
    || messageRecord.type !== "message"
    || !hasOwn(messageRecord, "role")
    || messageRecord.role !== "assistant"
    || !hasOwn(messageRecord, "content")
    || !Array.isArray(messageRecord.content)
    || !hasOwn(messageRecord, "stop_reason")
    || (messageRecord.stop_reason !== "tool_use" && messageRecord.stop_reason !== "end_turn" && messageRecord.stop_reason !== "stop_sequence")
    || !hasOwn(messageRecord, "stop_sequence")
    || (messageRecord.stop_reason === "stop_sequence"
      ? !isNonBlankString(messageRecord.stop_sequence)
      : messageRecord.stop_sequence !== null)
    || !hasOwn(messageRecord, "usage")
    || !validMessagesUsage(messageRecord.usage, "optional")
  ) return { diagnostics: "xai-stream-terminal-invalid" };
  if (messageRecord.content.length === 0) return { diagnostics: "xai-stream-terminal-invalid" };
  let text = "";
  let hasTextBlock = false;
  const clientToolUseIds: string[] = [];
  let pendingServerToolUseId: string | undefined;
  for (const block of messageRecord.content) {
    if (!isPlainRecord(block)) return { diagnostics: "xai-stream-terminal-invalid" };
    if (hasOwn(block, "error") || !hasOwn(block, "type")) return { diagnostics: "xai-stream-terminal-invalid" };
    if (pendingServerToolUseId !== undefined && block.type !== "web_search_tool_result") {
      return { diagnostics: "xai-stream-terminal-invalid" };
    }
    switch (block.type) {
      case "text":
        if (!hasOwn(block, "text") || typeof block.text !== "string") return { diagnostics: "xai-stream-terminal-invalid" };
        hasTextBlock = true;
        text += block.text;
        break;
      case "thinking":
        if (
          !hasOwn(block, "thinking")
          || typeof block.thinking !== "string"
          || !hasOwn(block, "signature")
          || !isNonBlankString(block.signature)
        ) {
          return { diagnostics: "xai-stream-terminal-invalid" };
        }
        break;
      case "tool_use":
        if (
          !hasOwn(block, "id")
          || !isNonBlankString(block.id)
          || !hasOwn(block, "name")
          || !isNonBlankString(block.name)
          || !hasOwn(block, "input")
          || !isPlainRecord(block.input)
          || clientToolUseIds.includes(block.id)
        ) {
          return { diagnostics: "xai-stream-terminal-invalid" };
        }
        clientToolUseIds.push(block.id);
        break;
      case "server_tool_use":
        if (
          !hasOwn(block, "id")
          || !isNonBlankString(block.id)
          || !hasOwn(block, "name")
          || block.name !== "web_search"
          || !hasOwn(block, "input")
          || !isPlainRecord(block.input)
          || !hasOwn(block.input, "query")
          || !isNonBlankString(block.input.query)
        ) return { diagnostics: "xai-stream-terminal-invalid" };
        pendingServerToolUseId = block.id;
        break;
      case "web_search_tool_result":
        if (
          pendingServerToolUseId === undefined
          || !hasOwn(block, "tool_use_id")
          || block.tool_use_id !== pendingServerToolUseId
          || !hasOwn(block, "content")
          || !validWebSearchResultContent(block.content)
        ) return { diagnostics: "xai-stream-terminal-invalid" };
        pendingServerToolUseId = undefined;
        break;
      default:
        return { diagnostics: "xai-stream-terminal-invalid" };
    }
  }
  if (pendingServerToolUseId !== undefined) return { diagnostics: "xai-stream-terminal-invalid" };
  if (
    (messageRecord.stop_reason === "end_turn" || messageRecord.stop_reason === "stop_sequence")
    && (clientToolUseIds.length > 0 || !hasTextBlock)
  ) return { diagnostics: "xai-stream-terminal-invalid" };
  if (messageRecord.stop_reason === "tool_use" && clientToolUseIds.length === 0) return { diagnostics: "xai-stream-terminal-invalid" };
  return {
    text,
    terminal: messageRecord.stop_reason !== "tool_use",
    stopReason: messageRecord.stop_reason,
    clientToolUseIds
  };
}

type IdentityFieldExpectation = "required" | "optional" | "forbidden";

interface FrameIdentitySchema {
  model: IdentityFieldExpectation;
  messageModel: IdentityFieldExpectation;
  modelUsage: IdentityFieldExpectation;
}

const frameIdentitySchemas: Record<"init" | "assistant" | "result" | "user" | "compact-boundary", FrameIdentitySchema> = {
  init: { model: "required", messageModel: "forbidden", modelUsage: "forbidden" },
  assistant: { model: "forbidden", messageModel: "required", modelUsage: "forbidden" },
  result: { model: "forbidden", messageModel: "forbidden", modelUsage: "required" },
  user: { model: "optional", messageModel: "forbidden", modelUsage: "forbidden" },
  "compact-boundary": { model: "optional", messageModel: "forbidden", modelUsage: "forbidden" }
};

function identityFieldMismatch(present: boolean, value: unknown, expectation: IdentityFieldExpectation, modelId: string): boolean {
  if (!present) return expectation === "required";
  return expectation === "forbidden" || !isSelectedOrBuildModel(value, modelId);
}

function identityModelUsageMismatch(present: boolean, value: unknown, expectation: IdentityFieldExpectation, modelId: string): boolean {
  if (!present) return expectation === "required";
  if (expectation === "forbidden" || value === null || typeof value !== "object" || Array.isArray(value)) return true;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return false;
  return entries.length !== 1 || !isSelectedOrBuildModel(entries[0]?.[0], modelId);
}

function frameIdentityMismatch(record: Record<string, unknown>, modelId: string, schema: FrameIdentitySchema): boolean {
  const message = record.message;
  const messageRecord = hasOwn(record, "message") && message !== null && typeof message === "object" && !Array.isArray(message)
    ? message as Record<string, unknown>
    : undefined;
  return identityFieldMismatch(hasOwn(record, "model"), record.model, schema.model, modelId)
    || identityFieldMismatch(messageRecord !== undefined && hasOwn(messageRecord, "model"), messageRecord?.model, schema.messageModel, modelId)
    || identityModelUsageMismatch(hasOwn(record, "modelUsage"), record.modelUsage, schema.modelUsage, modelId);
}

function validSuccessfulResultEnvelope(record: Record<string, unknown>, sessionId: string, stopReason: TerminalStopReason): boolean {
  return hasOwn(record, "subtype")
    && record.subtype === "success"
    && hasOwn(record, "is_error")
    && record.is_error === false
    && hasOwn(record, "duration_ms")
    && isNonNegativeFiniteNumber(record.duration_ms)
    && hasOwn(record, "duration_api_ms")
    && isNonNegativeFiniteNumber(record.duration_api_ms)
    && hasOwn(record, "num_turns")
    && isNonNegativeSafeInteger(record.num_turns)
    && record.num_turns > 0
    && hasOwn(record, "stop_reason")
    && record.stop_reason === stopReason
    && hasOwn(record, "total_cost_usd")
    && isNonNegativeFiniteNumber(record.total_cost_usd)
    && hasOwn(record, "session_id")
    && record.session_id === sessionId
    && hasOwn(record, "uuid")
    && isNonBlankString(record.uuid);
}

function parseGrokStream(stdout: string, modelId: string): StreamParseResult {
  const recordsResult = streamRecords(stdout);
  if ("diagnostics" in recordsResult) return recordsResult;
  const { records } = recordsResult;
  let lifecycle: StreamLifecycle = "uninitialized";
  let sessionId: string | undefined;
  let pendingClientToolUseIds: Set<string> | undefined;
  let terminalAssistantText: string | undefined;
  let terminalStopReason: TerminalStopReason | undefined;
  let resultRecord: Record<string, unknown> | undefined;

  for (const record of records) {
    if (!hasOwn(record, "type") || typeof record.type !== "string" || lifecycle === "completed") return { diagnostics: "xai-stream-invalid-order" };

    if (lifecycle === "awaiting-result") {
      if (record.type !== "result") return { diagnostics: "xai-stream-invalid-order" };
      if (frameIdentityMismatch(record, modelId, frameIdentitySchemas.result)) return { diagnostics: "xai-stream-model-mismatch" };
      if (hasOwn(record, "error") || hasOwn(record, "errors")) return { diagnostics: "xai-stream-terminal-invalid" };
      resultRecord = record;
      lifecycle = "completed";
      continue;
    }

    if (record.type === "system") {
      if (record.subtype === "init") {
        if (lifecycle !== "uninitialized") return { diagnostics: "xai-stream-invalid-order" };
        if (frameIdentityMismatch(record, modelId, frameIdentitySchemas.init)) return { diagnostics: "xai-stream-model-mismatch" };
        if (hasOwn(record, "error")) return { diagnostics: "xai-stream-terminal-invalid" };
        if (!hasOwn(record, "session_id") || !isNonBlankString(record.session_id)) return { diagnostics: "xai-stream-terminal-invalid" };
        sessionId = record.session_id;
        lifecycle = "pre-terminal";
      } else if (record.subtype !== "compact_boundary" || lifecycle !== "pre-terminal") return { diagnostics: "xai-stream-invalid-order" };
      else {
        if (frameIdentityMismatch(record, modelId, frameIdentitySchemas["compact-boundary"])) return { diagnostics: "xai-stream-model-mismatch" };
        if (hasOwn(record, "error")) return { diagnostics: "xai-stream-terminal-invalid" };
      }
      continue;
    }
    if (lifecycle !== "pre-terminal") return { diagnostics: "xai-stream-invalid-order" };
    if (record.type === "assistant") {
      if (frameIdentityMismatch(record, modelId, frameIdentitySchemas.assistant)) return { diagnostics: "xai-stream-model-mismatch" };
      if (hasOwn(record, "error")) return { diagnostics: "xai-stream-terminal-invalid" };
      if (sessionId === undefined || pendingClientToolUseIds !== undefined) return { diagnostics: "xai-stream-terminal-invalid" };
      const assistant = textFromAssistant(record, modelId, sessionId);
      if ("diagnostics" in assistant) return assistant;
      if (assistant.clientToolUseIds.length > 0) pendingClientToolUseIds = new Set(assistant.clientToolUseIds);
      if (assistant.terminal) {
        terminalAssistantText = assistant.text;
        terminalStopReason = assistant.stopReason as TerminalStopReason;
        lifecycle = "awaiting-result";
      }
      continue;
    }
    if (record.type === "user") {
      if (frameIdentityMismatch(record, modelId, frameIdentitySchemas.user)) return { diagnostics: "xai-stream-model-mismatch" };
      const toolResultIds = sessionId === undefined ? undefined : userToolResultIds(record, sessionId);
      if (
        hasOwn(record, "error")
        || toolResultIds === undefined
        || pendingClientToolUseIds === undefined
        || toolResultIds.length !== pendingClientToolUseIds.size
        || toolResultIds.some(id => !pendingClientToolUseIds?.has(id))
      ) {
        return { diagnostics: "xai-stream-terminal-invalid" };
      }
      pendingClientToolUseIds = undefined;
      continue;
    }
    if (record.type === "result") {
      return { diagnostics: "xai-stream-invalid-order" };
    }
    return { diagnostics: "xai-stream-invalid-order" };
  }

  if (
    resultRecord === undefined
    || sessionId === undefined
    || terminalStopReason === undefined
    || !validSuccessfulResultEnvelope(resultRecord, sessionId, terminalStopReason)
  ) return { diagnostics: "xai-stream-terminal-invalid" };
  if (terminalAssistantText === undefined) return { diagnostics: "xai-stream-terminal-invalid" };
  const modelUsage = resultRecord.modelUsage;
  if (modelUsage === null || typeof modelUsage !== "object" || Array.isArray(modelUsage)) return { diagnostics: "xai-stream-model-mismatch" };
  const modelUsageEntries = Object.entries(modelUsage as Record<string, unknown>);
  if (modelUsageEntries.length > 0) {
    if (modelUsageEntries.length !== 1 || !isSelectedOrBuildModel(modelUsageEntries[0]?.[0], modelId)) return { diagnostics: "xai-stream-model-mismatch" };
    const usageDetails = modelUsageEntries[0]?.[1];
    if (!validModelUsageRow(usageDetails)) return { diagnostics: "xai-stream-usage-invalid" };
  }
  if (!hasOwn(resultRecord, "result") || typeof resultRecord.result !== "string" || resultRecord.result.trim() === "" || terminalAssistantText !== resultRecord.result) {
    return { diagnostics: "xai-stream-output-mismatch" };
  }
  if (!hasOwn(resultRecord, "usage") || !validMessagesUsage(resultRecord.usage, "required")) return { diagnostics: "xai-stream-usage-invalid" };
  const usage = parseTokenUsage(resultRecord.usage);
  if (usage === undefined) return { diagnostics: "xai-stream-usage-invalid" };
  return { parsed: { output: resultRecord.result, observedModelId: modelId, usage } };
}

function requestOptions(context: ProviderContext, requestTimeoutMs = detectionTimeoutMs) {
  return {
    cwd: context.cwd,
    timeoutMs: requestTimeoutMs,
    ...(context.environment === undefined ? {} : { env: { ...context.environment } })
  };
}

export function createXAIAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function inspectInstallation(context: ProviderContext): Promise<InstallationInspection> {
    const versionResult = await context.runProcess({ command: "grok", args: ["--version"], ...requestOptions(context) });
    if (versionResult.timedOut || versionResult.canceled) {
      return { status: { provider: "xai", installed: false, auth: "unknown", health: "optional-unavailable", recovery: ["retry"] } };
    }
    if (versionResult.exitCode !== 0) {
      return { status: { provider: "xai", installed: false, auth: "unknown", health: "optional-unavailable", recovery: ["install-provider"] } };
    }
    const version = versionFrom(`${versionResult.stdout}\n${versionResult.stderr}`);
    const modelsResult = await context.runProcess({ command: "grok", args: ["models"], ...requestOptions(context) });
    if (modelsResult.timedOut || modelsResult.canceled) {
      return { status: { provider: "xai", installed: true, auth: "unknown", ...(version === undefined ? {} : { version }), health: "optional-unavailable", recovery: ["retry"] } };
    }
    const listing = modelsResult.exitCode === 0 ? parseModelListing(modelsResult.stdout) : undefined;
    if (listing === undefined) {
      const auth = authFromHeader(modelsResult.stdout.split(/\r?\n/, 1)[0] ?? "");
      if (auth === "unauthenticated") {
        return { status: { provider: "xai", installed: true, auth, ...(version === undefined ? {} : { version }), health: "unavailable", recovery: ["authenticate"] } };
      }
      return { status: { provider: "xai", installed: true, auth, ...(version === undefined ? {} : { version }), health: "optional-unavailable", recovery: ["retry"] } };
    }
    const status: ProviderStatus = listing.auth === "authenticated"
      ? { provider: "xai", installed: true, auth: "authenticated", ...(version === undefined ? {} : { version }), health: "healthy", recovery: [] }
      : { provider: "xai", installed: true, auth: "unauthenticated", ...(version === undefined ? {} : { version }), health: "unavailable", recovery: ["authenticate"] };
    return { status, listing };
  }

  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    return (await inspectInstallation(context)).status;
  }

  async function discoverModels(context: ProviderContext): Promise<ModelDescriptor[]> {
    const common = requestOptions(context);
    const help = await context.runProcess({ command: "grok", args: ["--help"], ...common });
    if (help.exitCode !== 0 || help.timedOut || help.canceled || !helpExposesModelsCommand(help.stdout)) return [];
    const result = await context.runProcess({ command: "grok", args: ["models"], ...common });
    if (result.exitCode !== 0 || result.timedOut || result.canceled) return [];
    return parseModelListing(result.stdout)?.models ?? [];
  }

  async function invoke(request: ProviderInvocation): Promise<ProviderInvocationResult> {
    const base = { provider: "xai" as const, role: request.role, modelId: request.modelId };
    const modelId = request.modelId.trim();
    if (!modelIdPattern.test(modelId)) return { ...base, state: "failed", recovery: ["choose-model"] };
    const common = {
      cwd: request.cwd,
      timeoutMs: request.timeoutMs,
      ...(request.environment === undefined ? {} : { env: { ...request.environment } }),
      ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal })
    };
    const help = await invokeProcess({ command: "grok", args: ["--help"], ...common, timeoutMs: Math.min(request.timeoutMs, detectionTimeoutMs) });
    if (help.canceled) return { ...base, state: "canceled", recovery: ["retry"] };
    if (help.timedOut) return { ...base, state: "timed-out", recovery: ["retry"] };
    if (help.exitCode !== 0 || !helpSupportsInvocation(help.stdout, request)) {
      return { ...base, state: "unsupported-command-surface", recovery: ["continue-without-role"] };
    }

    const args = [
      "--no-auto-update",
      "--verbatim",
      "-p", request.prompt,
      "-m", modelId,
      "--output-format", "streaming-messages-json",
      ...(request.readOnly ? ["--permission-mode", "dontAsk"] : ["--always-approve"]),
      "--no-subagents",
      "--no-memory",
      "--disallowed-tools", "search_tool,use_tool",
      ...(request.readOnly && request.role !== "visionary" ? ["--disable-web-search"] : []),
      ...(request.readOnly ? [
        "--sandbox", "read-only",
        "--tools", request.role === "visionary"
          ? "read_file,grep,list_dir,web_search,web_fetch"
          : "read_file,grep,list_dir"
      ] : [])
    ];
    const result = await invokeProcess({ command: "grok", args, ...common });
    if (result.canceled) return { ...base, state: "canceled", recovery: ["retry"] };
    if (result.timedOut) return { ...base, state: "timed-out", recovery: ["retry"] };
    if (result.exitCode !== 0) return { ...base, state: "failed", recovery: ["retry"] };
    const parsed = parseGrokStream(result.stdout, modelId);
    if ("diagnostics" in parsed) return { ...base, state: "malformed-response", diagnostics: parsed.diagnostics, recovery: ["retry"] };
    return { ...base, observedModelId: parsed.parsed.observedModelId, state: "completed", output: parsed.parsed.output, usage: parsed.parsed.usage, recovery: [] };
  }

  async function validateModel(modelId: string, options: { allowBillableProbe: boolean; context: ProviderContext }): Promise<ModelAccess> {
    const normalizedModelId = modelId.trim();
    if (!modelIdPattern.test(normalizedModelId) || !isOfficialModel("xai", modelId)) {
      return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    }
    const inspection = await inspectInstallation(options.context);
    if (!inspection.status.installed) return { modelId, availability: "unavailable", recovery: inspection.status.recovery };
    if (inspection.status.auth !== "authenticated") return { modelId, availability: "unavailable", recovery: inspection.status.recovery };
    if (!inspection.listing?.models.some(model => model.id === modelId)) {
      return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    }
    if (!options.allowBillableProbe) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const probe = await invoke({
      role: "auditor",
      modelId,
      cwd: options.context.cwd,
      prompt: verificationPrompt,
      timeoutMs: verificationTimeoutMs,
      readOnly: true,
      ...(options.context.environment === undefined ? {} : { environment: options.context.environment })
    });
    if (probe.state !== "completed") return { modelId, availability: "unavailable", recovery: probe.recovery.length === 0 ? ["retry"] : probe.recovery };
    if (probe.observedModelId !== modelId) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    return probe.output === "OK"
      ? { modelId, availability: "verified", recovery: [] }
      : { modelId, availability: "unavailable", recovery: ["retry"] };
  }

  return { id: "xai", displayName: "xAI", detect, discoverModels, validateModel, invoke };
}

export const xaiAdapter = createXAIAdapter();
