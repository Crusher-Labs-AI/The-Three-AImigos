import { describe, expect, it } from "vitest";

import { createDefaultProviderRegistry, requiredProvidersHealthy } from "../../src/providers/registry.js";
import { createXAIAdapter } from "../../src/providers/xai.js";
import type { ProviderInvocation, ProviderProcessRunner } from "../../src/providers/types.js";
import type { ProcessRequest, ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });
function harness(results: ProcessResult[]) { const requests: ProcessRequest[] = []; const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); }; return { requests, run }; }

const grokHelp = [
  "Grok Build TUI",
  "Usage: grok [OPTIONS] [PROMPT] [COMMAND]",
  "",
  "Options:",
  "  -p, --single <PROMPT>                 Single-turn prompt",
  "  -m, --model <MODEL>                   Model ID to use",
  "      --output-format <OUTPUT_FORMAT>   Output format for headless mode",
  "      --json-schema <SCHEMA>            Constrain the final response",
  "      --always-approve                  Auto-approve tool executions",
  "      --permission-mode <MODE>          Permission mode",
  "      --sandbox <PROFILE>               Sandbox profile",
  "      --tools <TOOLS>                   Built-in tools to allow",
  "      --disallowed-tools <TOOLS>        Tools to deny",
  "      --no-subagents                    Disable subagent spawning",
  "      --disable-web-search              Disable web search and web fetch tools",
  "      --verbatim                        Disable custom instructions and skills",
  "",
  "Commands:",
  "  models  List available models and exit"
].join("\n");

function grokModels(
  authLine = "You are logged in with https://api.x.ai.",
  modelIds = ["grok-4.6", "grok-4.3"],
  defaultModel = "grok-4.6"
): string {
  const entries = modelIds.map(modelId => modelId === defaultModel ? `  * ${modelId} (default)` : `  - ${modelId}`);
  return [authLine, "", `Default model: ${defaultModel}`, "", "Available models:", ...entries, ""].join("\n");
}

const grokMessagesUsage = {
  input_tokens: 10,
  output_tokens: 4,
  cache_read_input_tokens: 2,
  cache_creation_input_tokens: 0,
  server_tool_use: { web_search_requests: 0 }
};

const grokModelUsageRow = {
  inputTokens: 10,
  outputTokens: 4,
  cacheReadInputTokens: 2,
  cacheCreationInputTokens: 0,
  costUSD: 0,
  webSearchRequests: 0
};

function grokStream(modelId = "grok-4.6", output = "answer", structuredOutput?: unknown): string {
  return [
    { type: "system", subtype: "init", session_id: "session", apiKeySource: "oauth", model: modelId, cwd: "C:/repo", permissionMode: "dontAsk", tools: [], slash_commands: [], mcp_servers: [], skills: [], uuid: "init" },
    { type: "assistant", message: { id: "message", type: "message", role: "assistant", model: modelId, content: [{ type: "text", text: output }], stop_reason: "end_turn", stop_sequence: null, usage: grokMessagesUsage }, parent_tool_use_id: null, session_id: "session", uuid: "assistant" },
    { type: "result", subtype: "success", is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: output, stop_reason: "end_turn", total_cost_usd: 0, usage: grokMessagesUsage, modelUsage: { [modelId]: grokModelUsageRow }, ...(structuredOutput === undefined ? {} : { structured_output: structuredOutput }), session_id: "session", uuid: "result" }
  ].map(value => JSON.stringify(value)).join("\n");
}

function grokLiveMixedIdentityStream(output = "answer"): string {
  return [
    { type: "system", subtype: "init", session_id: "session", apiKeySource: "oauth", model: "grok-4.6", cwd: "C:/repo", permissionMode: "dontAsk", tools: [], slash_commands: [], mcp_servers: [], skills: [], uuid: "init" },
    { type: "assistant", message: { id: "message", type: "message", role: "assistant", model: "grok-4.6-build", content: [{ type: "text", text: output }], stop_reason: "end_turn", stop_sequence: null, usage: grokMessagesUsage }, parent_tool_use_id: null, session_id: "session", uuid: "assistant" },
    { type: "result", subtype: "success", is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: output, stop_reason: "end_turn", total_cost_usd: 0, usage: grokMessagesUsage, modelUsage: { "grok-4.6-build": grokModelUsageRow }, session_id: "session", uuid: "result" }
  ].map(value => JSON.stringify(value)).join("\n");
}

function documentedGrokEmptyModelUsageStream(): string {
  return [
    {
      type: "system",
      subtype: "init",
      session_id: "abc123",
      apiKeySource: "user",
      model: "grok-4.6",
      cwd: "C:/repo",
      permissionMode: "dontAsk",
      tools: ["read_file"],
      slash_commands: ["review"],
      mcp_servers: [{ name: "linear", status: "connected" }],
      skills: [],
      uuid: "init-uuid"
    },
    {
      type: "assistant",
      message: {
        id: "msg_0",
        type: "message",
        role: "assistant",
        model: "grok-4.6-build",
        content: [{ type: "text", text: "answer" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: {
          input_tokens: 812,
          output_tokens: 210,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
          server_tool_use: { web_search_requests: 0 }
        }
      },
      parent_tool_use_id: null,
      session_id: "abc123",
      uuid: "assistant-uuid"
    },
    {
      type: "result",
      subtype: "success",
      is_error: false,
      duration_ms: 17,
      duration_api_ms: 11,
      num_turns: 1,
      result: "answer",
      stop_reason: "end_turn",
      total_cost_usd: 0.0127,
      usage: {
        input_tokens: 812,
        output_tokens: 210,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        server_tool_use: { web_search_requests: 0 }
      },
      modelUsage: {},
      session_id: "abc123",
      uuid: "result-uuid"
    }
  ].map(value => JSON.stringify(value)).join("\n");
}

function mutateStream(stdout: string, mutate: (records: Record<string, unknown>[]) => void): string {
  const records = stdout.split("\n").map(line => JSON.parse(line) as Record<string, unknown>);
  mutate(records);
  return records.map(record => JSON.stringify(record)).join("\n");
}

function mutateGrokStream(mutate: (records: Record<string, unknown>[]) => void): string {
  return mutateStream(grokStream(), mutate);
}

function requiredGrokRecord(records: Record<string, unknown>[], index: number): Record<string, unknown> {
  const record = records[index];
  if (record === undefined) throw new Error(`missing Grok stream record ${String(index)}`);
  return record;
}

function isTestRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function grokStreamWithNonterminalFrame(type: "user" | "compact-boundary", model?: string): string {
  return mutateGrokStream(records => {
    if (type === "user") {
      insertUserToolResultFlow(records, false);
      if (model !== undefined) requiredGrokRecord(records, 2).model = model;
    } else {
      const record: Record<string, unknown> = { type: "system", subtype: "compact_boundary" };
      if (model !== undefined) record.model = model;
      records.splice(1, 0, record);
    }
  });
}

function grokStreamWithAssistantToolUse(): Record<string, unknown> {
  return {
    type: "assistant",
    message: {
      id: "tool-message",
      type: "message",
      role: "assistant",
      model: "grok-4.6",
      content: [{ type: "tool_use", id: "tool", name: "read_file", input: {} }],
      stop_reason: "tool_use",
      stop_sequence: null,
      usage: grokMessagesUsage
    },
    parent_tool_use_id: null,
    session_id: "session",
    uuid: "tool-assistant"
  };
}

function grokStreamWithPostTerminalFrame(type: "user" | "compact-boundary" | "assistant-tool-use" | "second-init" | "unknown"): string {
  return mutateGrokStream(records => {
    const frame: Record<string, unknown> = type === "user"
      ? { type: "user", model: "grok-4.6" }
      : type === "compact-boundary"
        ? { type: "system", subtype: "compact_boundary", model: "grok-4.6" }
        : type === "assistant-tool-use"
          ? grokStreamWithAssistantToolUse()
          : type === "second-init"
            ? { type: "system", subtype: "init", model: "grok-4.6" }
            : { type: "progress" };
    records.splice(2, 0, frame);
  });
}

function grokStreamWithPreTerminalAssistantToolUse(): string {
  return mutateGrokStream(records => { insertUserToolResultFlow(records, false); });
}

function insertUserToolResultFlow(records: Record<string, unknown>[], isError: boolean): void {
  records.splice(1, 0, grokStreamWithAssistantToolUse(), {
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "tool", content: isError ? "recoverable failure" : "ok", is_error: isError }]
    },
    parent_tool_use_id: null,
    session_id: "session",
    uuid: "tool-result"
  });
}

function grokStreamWithUserToolResult(isError: boolean): string {
  return mutateGrokStream(records => { insertUserToolResultFlow(records, isError); });
}

function grokStreamWithUserContent(content: unknown[], toolUseIds: readonly string[] = ["tool"]): string {
  return mutateGrokStream(records => {
    insertUserToolResultFlow(records, false);
    const assistantMessage = recordAtPath(requiredGrokRecord(records, 1), ["message"]);
    assistantMessage.content = toolUseIds.map((id, index) => ({ type: "tool_use", id, name: `tool_${String(index)}`, input: {} }));
    const message = requiredGrokRecord(records, 2).message;
    if (message === null || typeof message !== "object" || Array.isArray(message)) throw new Error("missing user message");
    (message as Record<string, unknown>).content = content;
  });
}

function toolResultBlock(isError: boolean, content: unknown = isError ? "recoverable failure" : "ok"): Record<string, unknown> {
  return { type: "tool_result", tool_use_id: "tool", content, is_error: isError };
}

function clientToolAssistant(toolUseIds: readonly string[]): Record<string, unknown> {
  const assistant = grokStreamWithAssistantToolUse();
  const message = recordAtPath(assistant, ["message"]);
  message.content = toolUseIds.map((id, index) => ({ type: "tool_use", id, name: `tool_${String(index)}`, input: {} }));
  return assistant;
}

function clientToolUser(toolUseIds: readonly string[], isErrors: readonly boolean[] = []): Record<string, unknown> {
  return {
    type: "user",
    message: {
      role: "user",
      content: toolUseIds.map((toolUseId, index) => ({
        type: "tool_result",
        tool_use_id: toolUseId,
        content: isErrors[index] === true ? "recoverable failure" : "ok",
        is_error: isErrors[index] === true
      }))
    },
    parent_tool_use_id: null,
    session_id: "session",
    uuid: "tool-results"
  };
}

function grokClientToolLifecycleStream(toolUseIds: readonly string[], toolResultIds?: readonly string[]): string {
  return mutateGrokStream(records => {
    const progress = [clientToolAssistant(toolUseIds)];
    if (toolResultIds !== undefined) progress.push(clientToolUser(toolResultIds));
    records.splice(1, 0, ...progress);
  });
}

function grokStopSequenceStream(resultStopReason: "end_turn" | "stop_sequence" = "end_turn"): string {
  return mutateGrokStream(records => {
    const assistantMessage = recordAtPath(requiredGrokRecord(records, 1), ["message"]);
    assistantMessage.stop_reason = "stop_sequence";
    assistantMessage.stop_sequence = "END";
    requiredGrokRecord(records, 2).stop_reason = resultStopReason;
  });
}

function grokStreamWithAssistantContent(stopReason: "tool_use" | "end_turn", content: unknown[]): string {
  return mutateGrokStream(records => {
    const assistant: Record<string, unknown> = {
      type: "assistant",
      message: {
        id: stopReason === "tool_use" ? "tool-message" : "message",
        type: "message",
        role: "assistant",
        model: "grok-4.6",
        content,
        stop_reason: stopReason,
        stop_sequence: null,
        usage: grokMessagesUsage
      },
      parent_tool_use_id: null,
      session_id: "session",
      uuid: stopReason === "tool_use" ? "tool-assistant" : "assistant"
    };
    if (stopReason === "tool_use") {
      const toolUseIds = content.flatMap(block => isTestRecord(block) && block.type === "tool_use" && typeof block.id === "string" ? [block.id] : []);
      records.splice(1, 0, assistant, ...(toolUseIds.length === 0 ? [] : [clientToolUser(toolUseIds)]));
    }
    else records[1] = assistant;
  });
}

function contentWithOwnedError(
  type: "text" | "thinking" | "tool_use" | "server_tool_use" | "web_search_tool_result",
  stopReason: "tool_use" | "end_turn",
  error: unknown
): unknown[] {
  const target = type === "text"
    ? { type, text: stopReason === "end_turn" ? "answer" : "Inspecting.", error }
    : type === "thinking"
      ? { type, thinking: "Inspect first.", signature: "signed", error }
      : type === "tool_use"
        ? { type, id: "call-1", name: "read_file", input: {}, error }
        : type === "server_tool_use"
          ? { type, id: "search-1", name: "web_search", input: { query: "example" }, error }
          : { type, tool_use_id: "search-1", content: [], error };
  const content: unknown[] = type === "web_search_tool_result"
    ? [{ type: "server_tool_use", id: "search-1", name: "web_search", input: { query: "example" } }, target]
    : type === "server_tool_use"
      ? [target, { type: "web_search_tool_result", tool_use_id: "search-1", content: [] }]
      : [target];
  if (stopReason === "tool_use" && type !== "tool_use") {
    content.push({ type: "tool_use", id: "call-valid", name: "read_file", input: {} });
  }
  if (stopReason === "end_turn" && type !== "text") content.push({ type: "text", text: "answer" });
  return content;
}

async function withObjectPrototypeProperty(name: "signature" | "error" | "errors", value: unknown, action: () => Promise<void>): Promise<void> {
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, name);
  Object.defineProperty(Object.prototype, name, { configurable: true, writable: true, value });
  try {
    await action();
  } finally {
    if (previous === undefined) Reflect.deleteProperty(Object.prototype, name);
    else Object.defineProperty(Object.prototype, name, previous);
  }
}

interface OwnedFieldCase {
  name: string;
  stream: () => string;
  lineIndex: number;
  ownerPath: readonly (string | number)[];
  field: string;
  inheritedValue: unknown;
  diagnostics: string;
}

function recordAtPath(value: unknown, path: readonly (string | number)[]): Record<string, unknown> {
  let current = value;
  for (const segment of path) {
    if (typeof segment === "number") {
      if (!Array.isArray(current)) throw new Error(`expected array before index ${String(segment)}`);
      current = current[segment];
    } else {
      if (current === null || typeof current !== "object" || Array.isArray(current)) throw new Error(`expected record before ${segment}`);
      current = (current as Record<string, unknown>)[segment];
    }
  }
  if (current === null || typeof current !== "object" || Array.isArray(current)) throw new Error("expected owned-field record");
  return current as Record<string, unknown>;
}

function withoutOwnedField(testCase: OwnedFieldCase): string {
  const records = testCase.stream().split("\n").map(line => JSON.parse(line) as Record<string, unknown>);
  const record = records[testCase.lineIndex];
  if (record === undefined) throw new Error(`missing stream line ${String(testCase.lineIndex)}`);
  const owner = recordAtPath(record, testCase.ownerPath);
  if (!Reflect.deleteProperty(owner, testCase.field)) throw new Error(`could not delete ${testCase.name}`);
  return records.map(value => JSON.stringify(value)).join("\n");
}

async function withParsedInheritedField(testCase: OwnedFieldCase, stdout: string, action: () => Promise<void>): Promise<void> {
  const parseDescriptor = Object.getOwnPropertyDescriptor(JSON, "parse");
  if (parseDescriptor === undefined || typeof parseDescriptor.value !== "function") throw new Error("missing JSON.parse descriptor");
  const originalParse = parseDescriptor.value as (text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) => unknown;
  let lineIndex = 0;
  Object.defineProperty(JSON, "parse", {
    ...parseDescriptor,
    value: (text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) => {
      const parsed: unknown = originalParse(text, reviver);
      if (lineIndex === testCase.lineIndex) {
        const owner = recordAtPath(parsed, testCase.ownerPath);
        const prototype = Object.create(Reflect.getPrototypeOf(owner)) as Record<string, unknown>;
        Object.defineProperty(prototype, testCase.field, { configurable: true, enumerable: true, writable: true, value: testCase.inheritedValue });
        Object.setPrototypeOf(owner, prototype);
      }
      lineIndex += 1;
      return parsed;
    }
  });
  try {
    await action();
  } finally {
    Object.defineProperty(JSON, "parse", parseDescriptor);
  }
}

function withRawNumericField(stdout: string, lineIndex: number, field: string, rawValue: string): string {
  const lines = stdout.split("\n");
  const line = lines[lineIndex];
  if (line === undefined) throw new Error(`missing stream line ${String(lineIndex)}`);
  const pattern = new RegExp(`"${field}":-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?`);
  if (!pattern.test(line)) throw new Error(`missing numeric field ${field}`);
  lines[lineIndex] = line.replace(pattern, `"${field}":${rawValue}`);
  return lines.join("\n");
}

const assistantUsage = {
  input_tokens: 10,
  output_tokens: 4,
  cache_read_input_tokens: 2,
  cache_creation_input_tokens: 0,
  server_tool_use: { web_search_requests: 0 }
};
const assistantMessage = {
  id: "message",
  type: "message",
  role: "assistant",
  model: "grok-4.6",
  content: [{ type: "text", text: "answer" }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: assistantUsage
};

const assistantOwnedFieldCases: readonly OwnedFieldCase[] = [
  { name: "assistant.type", stream: () => grokStream(), lineIndex: 1, ownerPath: [], field: "type", inheritedValue: "assistant", diagnostics: "xai-stream-invalid-order" },
  { name: "assistant.message", stream: () => grokStream(), lineIndex: 1, ownerPath: [], field: "message", inheritedValue: assistantMessage, diagnostics: "xai-stream-model-mismatch" },
  { name: "assistant.parent_tool_use_id", stream: () => grokStream(), lineIndex: 1, ownerPath: [], field: "parent_tool_use_id", inheritedValue: null, diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.session_id", stream: () => grokStream(), lineIndex: 1, ownerPath: [], field: "session_id", inheritedValue: "session", diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.uuid", stream: () => grokStream(), lineIndex: 1, ownerPath: [], field: "uuid", inheritedValue: "assistant", diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.message.id", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message"], field: "id", inheritedValue: "message", diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.message.type", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message"], field: "type", inheritedValue: "message", diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.message.role", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message"], field: "role", inheritedValue: "assistant", diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.message.model", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message"], field: "model", inheritedValue: "grok-4.6", diagnostics: "xai-stream-model-mismatch" },
  { name: "assistant.message.content", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message"], field: "content", inheritedValue: [{ type: "text", text: "answer" }], diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.message.stop_reason", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message"], field: "stop_reason", inheritedValue: "end_turn", diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.message.stop_sequence", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message"], field: "stop_sequence", inheritedValue: null, diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.message.usage", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message"], field: "usage", inheritedValue: assistantUsage, diagnostics: "xai-stream-terminal-invalid" }
];

const resultOwnedFieldCases: readonly OwnedFieldCase[] = [
  { name: "result.type", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "type", inheritedValue: "result", diagnostics: "xai-stream-invalid-order" },
  { name: "result.subtype", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "subtype", inheritedValue: "success", diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.is_error", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "is_error", inheritedValue: false, diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.duration_ms", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "duration_ms", inheritedValue: 1, diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.duration_api_ms", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "duration_api_ms", inheritedValue: 1, diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.num_turns", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "num_turns", inheritedValue: 1, diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.result", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "result", inheritedValue: "answer", diagnostics: "xai-stream-output-mismatch" },
  { name: "result.stop_reason", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "stop_reason", inheritedValue: "end_turn", diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.total_cost_usd", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "total_cost_usd", inheritedValue: 0, diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.usage", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "usage", inheritedValue: assistantUsage, diagnostics: "xai-stream-usage-invalid" },
  { name: "result.modelUsage", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "modelUsage", inheritedValue: { "grok-4.6": grokModelUsageRow }, diagnostics: "xai-stream-model-mismatch" },
  { name: "result.session_id", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "session_id", inheritedValue: "session", diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.uuid", stream: () => grokStream(), lineIndex: 2, ownerPath: [], field: "uuid", inheritedValue: "result", diagnostics: "xai-stream-terminal-invalid" }
];

const messagesUsageOwnedFieldCases: readonly OwnedFieldCase[] = [
  { name: "assistant.usage.input_tokens", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message", "usage"], field: "input_tokens", inheritedValue: 10, diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.usage.output_tokens", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message", "usage"], field: "output_tokens", inheritedValue: 4, diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.usage.cache_read_input_tokens", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message", "usage"], field: "cache_read_input_tokens", inheritedValue: 2, diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.usage.cache_creation_input_tokens", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message", "usage"], field: "cache_creation_input_tokens", inheritedValue: 0, diagnostics: "xai-stream-terminal-invalid" },
  { name: "assistant.usage.server_tool_use.web_search_requests", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message", "usage", "server_tool_use"], field: "web_search_requests", inheritedValue: 0, diagnostics: "xai-stream-terminal-invalid" },
  { name: "result.usage.input_tokens", stream: () => grokStream(), lineIndex: 2, ownerPath: ["usage"], field: "input_tokens", inheritedValue: 10, diagnostics: "xai-stream-usage-invalid" },
  { name: "result.usage.output_tokens", stream: () => grokStream(), lineIndex: 2, ownerPath: ["usage"], field: "output_tokens", inheritedValue: 4, diagnostics: "xai-stream-usage-invalid" },
  { name: "result.usage.cache_read_input_tokens", stream: () => grokStream(), lineIndex: 2, ownerPath: ["usage"], field: "cache_read_input_tokens", inheritedValue: 2, diagnostics: "xai-stream-usage-invalid" },
  { name: "result.usage.cache_creation_input_tokens", stream: () => grokStream(), lineIndex: 2, ownerPath: ["usage"], field: "cache_creation_input_tokens", inheritedValue: 0, diagnostics: "xai-stream-usage-invalid" },
  { name: "result.usage.server_tool_use", stream: () => grokStream(), lineIndex: 2, ownerPath: ["usage"], field: "server_tool_use", inheritedValue: { web_search_requests: 0 }, diagnostics: "xai-stream-usage-invalid" },
  { name: "result.usage.server_tool_use.web_search_requests", stream: () => grokStream(), lineIndex: 2, ownerPath: ["usage", "server_tool_use"], field: "web_search_requests", inheritedValue: 0, diagnostics: "xai-stream-usage-invalid" }
];

const modelUsageOwnedFieldCases: readonly OwnedFieldCase[] = [
  { name: "inputTokens", stream: () => grokStream(), lineIndex: 2, ownerPath: ["modelUsage", "grok-4.6"], field: "inputTokens", inheritedValue: 10, diagnostics: "xai-stream-usage-invalid" },
  { name: "outputTokens", stream: () => grokStream(), lineIndex: 2, ownerPath: ["modelUsage", "grok-4.6"], field: "outputTokens", inheritedValue: 4, diagnostics: "xai-stream-usage-invalid" },
  { name: "cacheReadInputTokens", stream: () => grokStream(), lineIndex: 2, ownerPath: ["modelUsage", "grok-4.6"], field: "cacheReadInputTokens", inheritedValue: 2, diagnostics: "xai-stream-usage-invalid" },
  { name: "cacheCreationInputTokens", stream: () => grokStream(), lineIndex: 2, ownerPath: ["modelUsage", "grok-4.6"], field: "cacheCreationInputTokens", inheritedValue: 0, diagnostics: "xai-stream-usage-invalid" },
  { name: "costUSD", stream: () => grokStream(), lineIndex: 2, ownerPath: ["modelUsage", "grok-4.6"], field: "costUSD", inheritedValue: 0, diagnostics: "xai-stream-usage-invalid" },
  { name: "webSearchRequests", stream: () => grokStream(), lineIndex: 2, ownerPath: ["modelUsage", "grok-4.6"], field: "webSearchRequests", inheritedValue: 0, diagnostics: "xai-stream-usage-invalid" }
];

function inlineWebSearchStream(content: unknown): string {
  return grokStreamWithAssistantContent("end_turn", [
    { type: "server_tool_use", id: "search-1", name: "web_search", input: { query: "example" } },
    { type: "web_search_tool_result", tool_use_id: "search-1", content },
    { type: "text", text: "answer" }
  ]);
}

const contentBlockOwnedFieldCases: readonly OwnedFieldCase[] = [
  { name: "text.type", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message", "content", 0], field: "type", inheritedValue: "text", diagnostics: "xai-stream-terminal-invalid" },
  { name: "text.text", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message", "content", 0], field: "text", inheritedValue: "answer", diagnostics: "xai-stream-terminal-invalid" },
  { name: "thinking.type", stream: () => grokStreamWithAssistantContent("end_turn", [{ type: "thinking", thinking: "Conclude.", signature: "signed" }, { type: "text", text: "answer" }]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "type", inheritedValue: "thinking", diagnostics: "xai-stream-terminal-invalid" },
  { name: "thinking.thinking", stream: () => grokStreamWithAssistantContent("end_turn", [{ type: "thinking", thinking: "Conclude.", signature: "signed" }, { type: "text", text: "answer" }]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "thinking", inheritedValue: "Conclude.", diagnostics: "xai-stream-terminal-invalid" },
  { name: "thinking.signature", stream: () => grokStreamWithAssistantContent("end_turn", [{ type: "thinking", thinking: "Conclude.", signature: "signed" }, { type: "text", text: "answer" }]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "signature", inheritedValue: "signed", diagnostics: "xai-stream-terminal-invalid" },
  { name: "tool_use.type", stream: () => grokStreamWithAssistantContent("tool_use", [{ type: "tool_use", id: "call-1", name: "read_file", input: {} }]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "type", inheritedValue: "tool_use", diagnostics: "xai-stream-terminal-invalid" },
  { name: "tool_use.id", stream: () => grokStreamWithAssistantContent("tool_use", [{ type: "tool_use", id: "call-1", name: "read_file", input: {} }]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "id", inheritedValue: "call-1", diagnostics: "xai-stream-terminal-invalid" },
  { name: "tool_use.name", stream: () => grokStreamWithAssistantContent("tool_use", [{ type: "tool_use", id: "call-1", name: "read_file", input: {} }]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "name", inheritedValue: "read_file", diagnostics: "xai-stream-terminal-invalid" },
  { name: "tool_use.input", stream: () => grokStreamWithAssistantContent("tool_use", [{ type: "tool_use", id: "call-1", name: "read_file", input: {} }]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "input", inheritedValue: {}, diagnostics: "xai-stream-terminal-invalid" },
  { name: "server_tool_use.type", stream: () => inlineWebSearchStream([]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "type", inheritedValue: "server_tool_use", diagnostics: "xai-stream-terminal-invalid" },
  { name: "server_tool_use.id", stream: () => inlineWebSearchStream([]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "id", inheritedValue: "search-1", diagnostics: "xai-stream-terminal-invalid" },
  { name: "server_tool_use.name", stream: () => inlineWebSearchStream([]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "name", inheritedValue: "web_search", diagnostics: "xai-stream-terminal-invalid" },
  { name: "server_tool_use.input", stream: () => inlineWebSearchStream([]), lineIndex: 1, ownerPath: ["message", "content", 0], field: "input", inheritedValue: { query: "example" }, diagnostics: "xai-stream-terminal-invalid" },
  { name: "server_tool_use.input.query", stream: () => inlineWebSearchStream([]), lineIndex: 1, ownerPath: ["message", "content", 0, "input"], field: "query", inheritedValue: "example", diagnostics: "xai-stream-terminal-invalid" },
  { name: "web_search_tool_result.type", stream: () => inlineWebSearchStream([]), lineIndex: 1, ownerPath: ["message", "content", 1], field: "type", inheritedValue: "web_search_tool_result", diagnostics: "xai-stream-terminal-invalid" },
  { name: "web_search_tool_result.tool_use_id", stream: () => inlineWebSearchStream([]), lineIndex: 1, ownerPath: ["message", "content", 1], field: "tool_use_id", inheritedValue: "search-1", diagnostics: "xai-stream-terminal-invalid" },
  { name: "web_search_tool_result.content", stream: () => inlineWebSearchStream([]), lineIndex: 1, ownerPath: ["message", "content", 1], field: "content", inheritedValue: [], diagnostics: "xai-stream-terminal-invalid" },
  { name: "web_search_result.type", stream: () => inlineWebSearchStream([{ type: "web_search_result", url: "https://example.test", title: "Example" }]), lineIndex: 1, ownerPath: ["message", "content", 1, "content", 0], field: "type", inheritedValue: "web_search_result", diagnostics: "xai-stream-terminal-invalid" },
  { name: "web_search_result.url", stream: () => inlineWebSearchStream([{ type: "web_search_result", url: "https://example.test", title: "Example" }]), lineIndex: 1, ownerPath: ["message", "content", 1, "content", 0], field: "url", inheritedValue: "https://example.test", diagnostics: "xai-stream-terminal-invalid" },
  { name: "web_search_result.title", stream: () => inlineWebSearchStream([{ type: "web_search_result", url: "https://example.test", title: "Example" }]), lineIndex: 1, ownerPath: ["message", "content", 1, "content", 0], field: "title", inheritedValue: "Example", diagnostics: "xai-stream-terminal-invalid" },
  { name: "web_search_tool_result_error.type", stream: () => inlineWebSearchStream({ type: "web_search_tool_result_error", error_code: "unavailable" }), lineIndex: 1, ownerPath: ["message", "content", 1, "content"], field: "type", inheritedValue: "web_search_tool_result_error", diagnostics: "xai-stream-terminal-invalid" },
  { name: "web_search_tool_result_error.error_code", stream: () => inlineWebSearchStream({ type: "web_search_tool_result_error", error_code: "unavailable" }), lineIndex: 1, ownerPath: ["message", "content", 1, "content"], field: "error_code", inheritedValue: "unavailable", diagnostics: "xai-stream-terminal-invalid" }
];

describe("xAI adapter and default registry", () => {
  it("reports missing xAI as optional-unavailable", async () => {
    const h = harness([{ ...ok(), exitCode: 1 }]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({ installed: false, health: "optional-unavailable" });
  });

  it("does not include optional xAI in required-provider health", async () => {
    const healthy = await requiredProvidersHealthy({ anthropic: true, openai: true, google: true, xai: false });
    expect(healthy).toBe(true);
  });

  it("lists models from the official Grok Build command output", async () => {
    const h = harness([ok(grokHelp), ok(grokModels())]);
    const models = await createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run });
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["models"]]);
    expect(models).toEqual([
      { provider: "xai", id: "grok-4.6", displayName: "grok-4.6", availability: "known", capabilities: ["default"] },
      { provider: "xai", id: "grok-4.3", displayName: "grok-4.3", availability: "known", capabilities: [] }
    ]);
  });

  it("detects an installed and authenticated Grok Build CLI", async () => {
    const h = harness([ok("grok 0.1.150"), ok(grokModels())]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual({
      provider: "xai",
      installed: true,
      auth: "authenticated",
      version: "0.1.150",
      health: "healthy",
      recovery: []
    });
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["models"]]);
  });

  it("reports the official unauthenticated state with authentication recovery", async () => {
    const h = harness([ok("grok 0.1.150"), ok(grokModels("You are not authenticated."))]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({
      installed: true,
      auth: "unauthenticated",
      health: "unavailable",
      recovery: ["authenticate"]
    });
  });

  it.each([
    "Authenticated.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n",
    "You are logged in with https://api.x.ai.\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n",
    "You are logged in with https://api.x.ai.\n\nDefault model: grok-4.6\n\nAvailable models:\n  - grok-4.6\n",
    "You are logged in with https://api.x.ai.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\nextra\n",
    "You are logged in with https://api.x.ai.\n\nDefault model: --help\n\nAvailable models:\n  * --help (default)\n"
  ])("rejects malformed or spoofed Grok model output", async output => {
    const h = harness([ok(grokHelp), ok(output)]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
  });

  it.each([
    "Examples:\n  models of leadership",
    "Usage: grok\n  models  List models",
    "Commands:\n  models of leadership",
    "Commands:\n  chat  Start chat\nExamples:\n  models  List models",
    "Commands:\n  chat  Start chat\n    models  List models",
    "Commands:\n  chat  Start chat\nExamples\n  models  List models",
    "Commands:\n  chat  Start chat\n\n  models  List models",
    "Commands:\n  models [options]  List models",
    "Commands:\n  grok models  List models",
    "Commands:\n  models list  List models"
  ])("does not run grok models without a structural command entry", async help => {
    const h = harness([ok(help)]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    expect(h.requests.map(request => request.args)).toEqual([["--help"]]);
  });

  it.each([
    ["rejects a blank line after Commands", "Commands:\n\n  models  List models"],
    ["rejects prose after Commands", "Commands:\n  Available commands follow\n  models  List models"],
    ["rejects a non-ASCII separator", "Commands:\n  models\u00a0  List models"],
    ["rejects a zero-width-only description", "Commands:\n  models  \u200b\u200c\u200d\ufeff"],
    ["rejects a malformed preceding entry", "Commands:\n  chat [options]  Start chat\n  models  List models"],
    ["rejects a Unicode-whitespace-only description", "Commands:\n  models  \u00a0\u2003\u200b"],
    ["rejects a case-insensitive heading match", "COMMANDS:\n  models  List models"],
    ["does not recover from a malformed first Commands section", "Commands:\n  chat [options]  Start chat\nCommands:\n  models  List models"]
  ])("%s", async (_name, help) => {
    const h = harness([ok(help)]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    expect(h.requests.map(request => request.args)).toEqual([["--help"]]);
  });

  it("accepts models after a valid same-indent command entry", async () => {
    const h = harness([ok("Commands:\n  chat  Start chat\n  models  List models"), ok(grokModels())]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toHaveLength(2);
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["models"]]);
  });

  it("accepts only an exact models signature with a nonblank description", async () => {
    const h = harness([ok("Commands:\n\tmodels\tList models"), ok(grokModels())]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toHaveLength(2);
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["models"]]);
  });

  it("does not run grok models when help does not expose it", async () => {
    const h = harness([ok("Usage: grok [prompt]")]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    expect(h.requests.map(request => request.args)).toEqual([["--help"]]);
  });

  it.each([{ ...ok(), timedOut: true }, { ...ok(), canceled: true }])("does not continue model discovery when help is interrupted", async processResult => {
    const h = harness([processResult]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    expect(h.requests).toHaveLength(1);
  });

  it.each([{ ...ok(), exitCode: 1, timedOut: true }, { ...ok(), exitCode: 1, canceled: true }])("prescribes retry when xAI detection is interrupted", async processResult => {
    const h = harness([processResult]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({ auth: "unknown", recovery: ["retry"] });
  });

  it("rejects blank xAI models before any process call", async () => {
    const h = harness([]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: " ", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false })).resolves.toMatchObject({ state: "failed", recovery: ["choose-model"] });
    expect(h.requests).toEqual([]);
  });

  it("rejects option-shaped xAI models before any process call", async () => {
    const h = harness([]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "--help", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false })).resolves.toMatchObject({ state: "failed", recovery: ["choose-model"] });
    expect(h.requests).toEqual([]);
  });

  it.each(["", "   ", "--help", " -x "])("rejects invalid xAI model validation before any process call", async modelId => {
    const h = harness([]);
    await expect(createXAIAdapter(h.run).validateModel(modelId, { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId, availability: "unavailable", recovery: ["choose-model"] });
    expect(h.requests).toEqual([]);
  });

  it("verifies a documented xAI model with an authenticated billable probe", async () => {
    const h = harness([
      ok("grok 0.1.150"),
      ok(grokModels()),
      ok(grokHelp),
      ok(grokStream("grok-4.6", "OK"))
    ]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "verified", recovery: [] });
    expect(h.requests.map(request => request.args)).toEqual([
      ["--version"],
      ["models"],
      ["--help"],
      ["--no-auto-update", "--verbatim", "-p", "Reply with exactly OK.", "-m", "grok-4.6", "--output-format", "streaming-messages-json", "--permission-mode", "dontAsk", "--no-subagents", "--no-memory", "--disallowed-tools", "search_tool,use_tool", "--disable-web-search", "--sandbox", "read-only", "--tools", "read_file,grep,list_dir"]
    ]);
  });

  it("does not bill or verify a Grok model when authentication is missing", async () => {
    const h = harness([ok("grok 0.1.150"), ok(grokModels("You are not authenticated."))]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "unavailable", recovery: ["authenticate"] });
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["models"]]);
  });

  it("requires installation when a selected Grok model has no CLI", async () => {
    const h = harness([{ ...ok(), exitCode: 1 }]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "unavailable", recovery: ["install-provider"] });
  });

  it("reports an ordinary missing Grok CLI as installable", async () => {
    const h = harness([{ ...ok(), exitCode: 1 }]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run }))
      .resolves.toEqual({ provider: "xai", installed: false, auth: "unknown", health: "optional-unavailable", recovery: ["install-provider"] });
    expect(h.requests.map(request => request.args)).toEqual([["--version"]]);
  });

  it.each([
    [{ ...ok(), timedOut: true }, "timed-out"],
    [{ ...ok(), canceled: true }, "canceled"]
  ] as const)("normalizes interrupted xAI help as retryable", async (processResult, state) => {
    const h = harness([processResult]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false })).resolves.toMatchObject({ state, recovery: ["retry"] });
    expect(h.requests).toHaveLength(1);
  });

  it("fails closed unless installed help exposes explicit model invocation", async () => {
    const h = harness([ok("Usage: grok")]);
    const result = await createXAIAdapter(h.run).invoke({ role: "architect", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(h.requests[0]?.args).toEqual(["--help"]);
    expect(result).toMatchObject({ state: "unsupported-command-surface", recovery: ["continue-without-role"] });
  });

  it("runs read-only requests with the Grok sandbox and a read-tool allowlist", async () => {
    const h = harness([ok(grokHelp), ok(grokStream())]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(h.requests[1]).toMatchObject({
      args: ["--no-auto-update", "--verbatim", "-p", "think", "-m", "grok-4.6", "--output-format", "streaming-messages-json", "--permission-mode", "dontAsk", "--no-subagents", "--no-memory", "--disallowed-tools", "search_tool,use_tool", "--sandbox", "read-only", "--tools", "read_file,grep,list_dir,web_search,web_fetch"]
    });
    expect(h.requests[1]).not.toHaveProperty("input");
    expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it("keeps Grok on the streaming contract when a workflow schema is present", async () => {
    const finalOutput = '{"role":"visionary","result":"meaningful"}';
    const h = harness([ok(grokHelp), ok(grokStream("grok-4.6", finalOutput))]);
    const outputSchema = '{"type":"object","required":["role"]}';
    const invocation = {
      role: "visionary",
      modelId: "grok-4.6",
      cwd: "C:/repo",
      prompt: "think",
      timeoutMs: 50,
      readOnly: true,
      outputSchema
    } as ProviderInvocation & { outputSchema: string };

    const result = await createXAIAdapter(h.run).invoke(invocation);

    expect(h.requests[1]?.args).toEqual([
      "--no-auto-update", "--verbatim", "-p", "think", "-m", "grok-4.6",
      "--output-format", "streaming-messages-json",
      "--permission-mode", "dontAsk", "--no-subagents", "--no-memory",
      "--disallowed-tools", "search_tool,use_tool",
      "--sandbox", "read-only", "--tools", "read_file,grep,list_dir,web_search,web_fetch"
    ]);
    expect(result).toMatchObject({ state: "completed", output: finalOutput });
  });

  it("returns Grok terminal text for downstream workflow-schema validation", async () => {
    const h = harness([ok(grokHelp), ok(grokStream("grok-4.6", "Unvalidated prose"))]);
    const invocation = {
      role: "visionary",
      modelId: "grok-4.6",
      cwd: "C:/repo",
      prompt: "think",
      timeoutMs: 50,
      readOnly: true,
      outputSchema: '{"type":"object"}'
    } as ProviderInvocation & { outputSchema: string };

    await expect(createXAIAdapter(h.run).invoke(invocation)).resolves.toMatchObject({
      state: "completed",
      output: "Unvalidated prose"
    });
  });

  it("uses Grok's explicit headless model surface for write-capable requests", async () => {
    const h = harness([ok(grokHelp), ok(grokStream())]);
    const result = await createXAIAdapter(h.run).invoke({ role: "architect", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false });
    expect(h.requests.map(request => request.args)).toEqual([
      ["--help"],
      ["--no-auto-update", "--verbatim", "-p", "think", "-m", "grok-4.6", "--output-format", "streaming-messages-json", "--always-approve", "--no-subagents", "--no-memory", "--disallowed-tools", "search_tool,use_tool"]
    ]);
    expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it("maps structured xAI usage without retaining provider metadata", async () => {
    const stream = grokStream().replace('"cache_creation_input_tokens":0', '"cache_creation_input_tokens":0,"api_key":"must-not-leak"');
    const h = harness([ok(grokHelp), ok(stream)]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(result).toMatchObject({ state: "completed", usage: { inputTokens: 10, cachedInputTokens: 2, outputTokens: 4, reporting: "exact" } });
    expect(JSON.stringify(result)).not.toMatch(/api_key|must-not-leak|session|uuid/);
  });

  it("does not report an inherited total_tokens alias from xAI terminal usage", async () => {
    const stdout = grokStream();
    const testCase: OwnedFieldCase = {
      name: "result.usage.total_tokens",
      stream: () => stdout,
      lineIndex: 2,
      ownerPath: ["usage"],
      field: "total_tokens",
      inheritedValue: 14,
      diagnostics: "xai-stream-usage-invalid"
    };
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

      expect(result).toMatchObject({ state: "completed", usage: { inputTokens: 10, cachedInputTokens: 2, outputTokens: 4, reporting: "exact" } });
      expect(result.usage).not.toHaveProperty("totalTokens");
    });
  });

  it("omits usage from failed xAI invocations", async () => {
    const h = harness([ok(grokHelp), { ...ok(), exitCode: 1 }]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(result).not.toHaveProperty("usage");
  });

  it("preserves completed xAI response whitespace", async () => {
    const h = harness([ok(grokHelp), ok(grokStream("grok-4.6", "  answer\n"))]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(result).toMatchObject({ state: "completed", output: "  answer\n", observedModelId: "grok-4.6" });
  });

  it("accepts the live selected-alias and build-identity stream", async () => {
    const h = harness([ok(grokHelp), ok(grokLiveMixedIdentityStream())]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it("accepts Grok 1.0.5's documented complete result with an empty modelUsage breakdown", async () => {
    const h = harness([ok(grokHelp), ok(documentedGrokEmptyModelUsageStream())]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({
        state: "completed",
        output: "answer",
        observedModelId: "grok-4.6",
        usage: { inputTokens: 812, cachedInputTokens: 0, outputTokens: 210, reporting: "exact" }
      });
  });

  it.each(assistantOwnedFieldCases)("rejects a missing required $name field", async testCase => {
    const h = harness([ok(grokHelp), ok(withoutOwnedField(testCase))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: testCase.diagnostics });
  });

  it.each(assistantOwnedFieldCases)("rejects an inherited required $name field", async testCase => {
    const stdout = withoutOwnedField(testCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: testCase.diagnostics });
    });
  });

  it.each(resultOwnedFieldCases)("rejects a missing required $name field", async testCase => {
    const h = harness([ok(grokHelp), ok(withoutOwnedField(testCase))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: testCase.diagnostics });
  });

  it.each(resultOwnedFieldCases)("rejects an inherited required $name field", async testCase => {
    const stdout = withoutOwnedField(testCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: testCase.diagnostics });
    });
  });

  it.each(messagesUsageOwnedFieldCases)("rejects a missing required $name field", async testCase => {
    const h = harness([ok(grokHelp), ok(withoutOwnedField(testCase))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: testCase.diagnostics });
  });

  it.each(messagesUsageOwnedFieldCases)("rejects an inherited required $name field", async testCase => {
    const stdout = withoutOwnedField(testCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: testCase.diagnostics });
    });
  });

  // Captured Grok Build 1.0.5 output omits server_tool_use from the assistant frame's usage,
  // so absence completes; a value reachable only through the prototype is still a hostile
  // shape, not an omission, and stays rejected.
  const assistantServerToolUseCase: OwnedFieldCase =
    { name: "assistant.usage.server_tool_use", stream: () => grokStream(), lineIndex: 1, ownerPath: ["message", "usage"], field: "server_tool_use", inheritedValue: { web_search_requests: 0 }, diagnostics: "xai-stream-terminal-invalid" };

  it("completes when the assistant frame's usage omits server_tool_use", async () => {
    const h = harness([ok(grokHelp), ok(withoutOwnedField(assistantServerToolUseCase))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it("rejects an inherited assistant.usage.server_tool_use field", async () => {
    const stdout = withoutOwnedField(assistantServerToolUseCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(assistantServerToolUseCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    });
  });

  it.each([
    ["assistant.input_tokens", 1, ["message", "usage"], "input_tokens", "xai-stream-terminal-invalid"],
    ["assistant.output_tokens", 1, ["message", "usage"], "output_tokens", "xai-stream-terminal-invalid"],
    ["assistant.cache_read_input_tokens", 1, ["message", "usage"], "cache_read_input_tokens", "xai-stream-terminal-invalid"],
    ["assistant.cache_creation_input_tokens", 1, ["message", "usage"], "cache_creation_input_tokens", "xai-stream-terminal-invalid"],
    ["assistant.web_search_requests", 1, ["message", "usage", "server_tool_use"], "web_search_requests", "xai-stream-terminal-invalid"],
    ["result.input_tokens", 2, ["usage"], "input_tokens", "xai-stream-usage-invalid"],
    ["result.output_tokens", 2, ["usage"], "output_tokens", "xai-stream-usage-invalid"],
    ["result.cache_read_input_tokens", 2, ["usage"], "cache_read_input_tokens", "xai-stream-usage-invalid"],
    ["result.cache_creation_input_tokens", 2, ["usage"], "cache_creation_input_tokens", "xai-stream-usage-invalid"],
    ["result.web_search_requests", 2, ["usage", "server_tool_use"], "web_search_requests", "xai-stream-usage-invalid"]
  ] as const)("rejects every invalid safe-integer domain for %s", async (_name, lineIndex, ownerPath, field, diagnostics) => {
    for (const value of ["7", -1, 1.5, Number.MAX_SAFE_INTEGER + 1] as const) {
      const stdout = mutateGrokStream(records => { recordAtPath(requiredGrokRecord(records, lineIndex), ownerPath)[field] = value; });
      const h = harness([ok(grokHelp), ok(stdout)]);

      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics });
    }
  });

  it.each([
    ["assistant.input_tokens", 1, "input_tokens", "xai-stream-terminal-invalid"],
    ["assistant.output_tokens", 1, "output_tokens", "xai-stream-terminal-invalid"],
    ["assistant.cache_read_input_tokens", 1, "cache_read_input_tokens", "xai-stream-terminal-invalid"],
    ["assistant.cache_creation_input_tokens", 1, "cache_creation_input_tokens", "xai-stream-terminal-invalid"],
    ["assistant.web_search_requests", 1, "web_search_requests", "xai-stream-terminal-invalid"],
    ["result.input_tokens", 2, "input_tokens", "xai-stream-usage-invalid"],
    ["result.output_tokens", 2, "output_tokens", "xai-stream-usage-invalid"],
    ["result.cache_read_input_tokens", 2, "cache_read_input_tokens", "xai-stream-usage-invalid"],
    ["result.cache_creation_input_tokens", 2, "cache_creation_input_tokens", "xai-stream-usage-invalid"],
    ["result.web_search_requests", 2, "web_search_requests", "xai-stream-usage-invalid"]
  ] as const)("rejects nonfinite %s", async (_name, lineIndex, field, diagnostics) => {
    const h = harness([ok(grokHelp), ok(withRawNumericField(grokStream(), lineIndex, field, "1e309"))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics });
  });

  it.each([
    ["assistant", 1, ["message", "usage"] as const, "xai-stream-terminal-invalid"],
    ["result", 2, ["usage"] as const, "xai-stream-usage-invalid"]
  ] as const)("rejects primitive %s server_tool_use usage", async (_name, lineIndex, ownerPath, diagnostics) => {
    for (const value of [null, [], 7] as const) {
      const stdout = mutateGrokStream(records => { recordAtPath(requiredGrokRecord(records, lineIndex), ownerPath).server_tool_use = value; });
      const h = harness([ok(grokHelp), ok(stdout)]);

      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics });
    }
  });

  it("keeps unknown xAI usage metadata opaque at both documented levels", async () => {
    const marker = "opaque-usage-marker";
    const stdout = mutateGrokStream(records => {
      for (const [lineIndex, path] of [[1, ["message", "usage"]], [2, ["usage"]]] as const) {
        const usage = recordAtPath(requiredGrokRecord(records, lineIndex), path);
        usage.future_usage = { marker };
        recordAtPath(usage, ["server_tool_use"]).future_server_counter = marker;
      }
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "completed", output: "answer" });
    expect(JSON.stringify(result)).not.toContain(marker);
  });

  it.each(contentBlockOwnedFieldCases)("rejects a missing required $name field", async testCase => {
    const h = harness([ok(grokHelp), ok(withoutOwnedField(testCase))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: testCase.diagnostics });
  });

  it.each(contentBlockOwnedFieldCases)("rejects an inherited required $name field", async testCase => {
    const stdout = withoutOwnedField(testCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: testCase.diagnostics });
    });
  });

  it.each([
    ["assistant.parent_tool_use_id", [], "parent_tool_use_id", 7],
    ["assistant.session_id", [], "session_id", " "],
    ["assistant.uuid", [], "uuid", ""],
    ["assistant.message.id", ["message"], "id", " "],
    ["assistant.message.type", ["message"], "type", "future-message"],
    ["assistant.message.role", ["message"], "role", "user"],
    ["assistant.message.stop_sequence", ["message"], "stop_sequence", "unexpected"],
    ["assistant.message.usage", ["message"], "usage", []]
  ] as const)("rejects a structurally invalid required %s field", async (_name, ownerPath, field, value) => {
    const stdout = mutateGrokStream(records => { recordAtPath(requiredGrokRecord(records, 1), ownerPath)[field] = value; });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it("accepts a matching documented stop_sequence assistant and result pair", async () => {
    const h = harness([ok(grokHelp), ok(grokStopSequenceStream("stop_sequence"))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it.each([
    ["missing", (stdout: string, testCase: OwnedFieldCase) => withoutOwnedField(testCase)],
    ["non-string", (stdout: string) => mutateStream(stdout, records => { recordAtPath(requiredGrokRecord(records, 1), ["message"]).stop_sequence = 7; })],
    ["empty", (stdout: string) => mutateStream(stdout, records => { recordAtPath(requiredGrokRecord(records, 1), ["message"]).stop_sequence = ""; })],
    ["blank", (stdout: string) => mutateStream(stdout, records => { recordAtPath(requiredGrokRecord(records, 1), ["message"]).stop_sequence = " "; })]
  ] as const)("rejects a %s stop_sequence value for the stop_sequence discriminator", async (_case, mutate) => {
    const testCase: OwnedFieldCase = {
      name: "assistant.message.stop_sequence",
      stream: () => grokStopSequenceStream("stop_sequence"),
      lineIndex: 1,
      ownerPath: ["message"],
      field: "stop_sequence",
      inheritedValue: "END",
      diagnostics: "xai-stream-terminal-invalid"
    };
    const stdout = mutate(grokStopSequenceStream("stop_sequence"), testCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it("rejects an inherited stop_sequence value for the stop_sequence discriminator", async () => {
    const testCase: OwnedFieldCase = {
      name: "assistant.message.stop_sequence",
      stream: () => grokStopSequenceStream("stop_sequence"),
      lineIndex: 1,
      ownerPath: ["message"],
      field: "stop_sequence",
      inheritedValue: "END",
      diagnostics: "xai-stream-terminal-invalid"
    };
    const stdout = withoutOwnedField(testCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    });
  });

  it.each([
    ["stop_sequence assistant with end_turn result", grokStopSequenceStream("end_turn")],
    ["end_turn assistant with stop_sequence result", mutateGrokStream(records => { requiredGrokRecord(records, 2).stop_reason = "stop_sequence"; })],
    ["unsupported result reason", mutateGrokStream(records => { requiredGrokRecord(records, 2).stop_reason = "refusal"; })]
  ] as const)("rejects mismatched or unsupported terminal reasons: %s", async (_case, stdout) => {
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it.each([
    ["duration_ms", -1],
    ["duration_api_ms", -1],
    ["num_turns", 0],
    ["num_turns", -1],
    ["num_turns", 1.5],
    ["num_turns", Number.MAX_SAFE_INTEGER + 1],
    ["total_cost_usd", -0.01],
    ["session_id", " "],
    ["uuid", ""]
  ] as const)("rejects an invalid successful-result %s value", async (field, value) => {
    const stdout = mutateGrokStream(records => { requiredGrokRecord(records, 2)[field] = value; });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it("rejects a nonfinite successful-result num_turns", async () => {
    const h = harness([ok(grokHelp), ok(withRawNumericField(grokStream(), 2, "num_turns", "1e309"))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it.each([
    ["primitive", 7, "xai-stream-model-mismatch"],
    ["array", [], "xai-stream-model-mismatch"],
    ["selected primitive detail", { "grok-4.6": 7 }, "xai-stream-usage-invalid"],
    ["selected array detail", { "grok-4.6": [] }, "xai-stream-usage-invalid"],
    ["selected plus substitute", { "grok-4.6": {}, "grok-4.3": {} }, "xai-stream-model-mismatch"],
    ["unknown identity arm", { future: {} }, "xai-stream-model-mismatch"]
  ] as const)("rejects a %s modelUsage shape", async (_case, modelUsage, diagnostics) => {
    const stdout = mutateGrokStream(records => { requiredGrokRecord(records, 2).modelUsage = modelUsage; });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics });
  });

  it("accepts the complete Grok 1.0.5 modelUsage row and ignores unknown extras", async () => {
    const marker = "opaque-model-usage-marker";
    const stdout = mutateGrokStream(records => {
      requiredGrokRecord(records, 2).modelUsage = {
        "grok-4.6": {
          inputTokens: 10,
          outputTokens: 4,
          cacheReadInputTokens: 2,
          cacheCreationInputTokens: 0,
          costUSD: 0.001,
          webSearchRequests: 0,
          contextWindow: 131_072,
          futureUsage: { marker }
        }
      };
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "completed", output: "answer" });
    expect(JSON.stringify(result)).not.toContain(marker);
  });

  it("accepts the exact compiled streaming-messages modelUsage row without modelCalls", async () => {
    const stdout = mutateGrokStream(records => {
      requiredGrokRecord(records, 2).modelUsage = {
        "grok-4.6": {
          inputTokens: 10,
          outputTokens: 4,
          cacheReadInputTokens: 2,
          cacheCreationInputTokens: 0,
          webSearchRequests: 0,
          costUSD: 0.001,
          contextWindow: 131_072
        }
      };
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it("ignores inherited modelCalls outside the compiled streaming-messages row schema", async () => {
    const stdout = mutateGrokStream(records => {
      Reflect.deleteProperty(recordAtPath(requiredGrokRecord(records, 2), ["modelUsage", "grok-4.6"]), "modelCalls");
    });
    const testCase: OwnedFieldCase = {
      name: "modelCalls",
      stream: () => stdout,
      lineIndex: 2,
      ownerPath: ["modelUsage", "grok-4.6"],
      field: "modelCalls",
      inheritedValue: { future: "opaque" },
      diagnostics: "xai-stream-usage-invalid"
    };
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "completed", output: "answer" });
    });
  });

  it("keeps an owned unknown modelCalls value opaque when a future stream adds it", async () => {
    const marker = "opaque-model-calls-marker";
    const stdout = mutateGrokStream(records => {
      recordAtPath(requiredGrokRecord(records, 2), ["modelUsage", "grok-4.6"]).modelCalls = { marker };
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "completed", output: "answer" });
    expect(JSON.stringify(result)).not.toContain(marker);
  });

  it.each(modelUsageOwnedFieldCases)("rejects a selected modelUsage row missing $name", async testCase => {
    const h = harness([ok(grokHelp), ok(withoutOwnedField(testCase))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-usage-invalid" });
  });

  it.each(modelUsageOwnedFieldCases)("rejects a selected modelUsage row inheriting $name", async testCase => {
    const stdout = withoutOwnedField(testCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-usage-invalid" });
    });
  });

  it.each(["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "webSearchRequests"] as const)(
    "rejects every invalid safe-integer domain for modelUsage.%s",
    async field => {
      for (const value of ["7", -1, 1.5, Number.MAX_SAFE_INTEGER + 1] as const) {
        const stdout = mutateGrokStream(records => { recordAtPath(requiredGrokRecord(records, 2), ["modelUsage", "grok-4.6"])[field] = value; });
        const h = harness([ok(grokHelp), ok(stdout)]);

        await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
          .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-usage-invalid" });
      }
    }
  );

  it.each(["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "webSearchRequests", "costUSD"] as const)(
    "rejects nonfinite modelUsage.%s",
    async field => {
      const h = harness([ok(grokHelp), ok(withRawNumericField(grokStream(), 2, field, "1e309"))]);

      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-usage-invalid" });
    }
  );

  it.each(["cost as a string", "negative cost"] as const)("rejects %s in a selected modelUsage row", async testCase => {
    const stdout = mutateGrokStream(records => {
      recordAtPath(requiredGrokRecord(records, 2), ["modelUsage", "grok-4.6"]).costUSD = testCase === "cost as a string" ? "0" : -0.01;
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-usage-invalid" });
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "131072"] as const)("rejects invalid optional modelUsage.contextWindow %s", async contextWindow => {
    const stdout = mutateGrokStream(records => { recordAtPath(requiredGrokRecord(records, 2), ["modelUsage", "grok-4.6"]).contextWindow = contextWindow; });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-usage-invalid" });
  });

  it("rejects nonfinite optional modelUsage.contextWindow", async () => {
    const stdout = mutateGrokStream(records => { recordAtPath(requiredGrokRecord(records, 2), ["modelUsage", "grok-4.6"]).contextWindow = 1; });
    const h = harness([ok(grokHelp), ok(withRawNumericField(stdout, 2, "contextWindow", "1e309"))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-usage-invalid" });
  });

  it("ignores inherited optional modelUsage.contextWindow as an omitted producer field", async () => {
    const testCase: OwnedFieldCase = {
      name: "contextWindow",
      stream: () => grokStream(),
      lineIndex: 2,
      ownerPath: ["modelUsage", "grok-4.6"],
      field: "contextWindow",
      inheritedValue: 131_072,
      diagnostics: "xai-stream-usage-invalid"
    };
    const stdout = grokStream();
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "completed", output: "answer" });
    });
  });

  it.each([
    ["missing initialization identity", (records: Record<string, unknown>[]) => { Reflect.deleteProperty(requiredGrokRecord(records, 0), "model"); }],
    ["substituted initialization identity", (records: Record<string, unknown>[]) => { requiredGrokRecord(records, 0).model = "grok-4.3"; }],
    ["missing terminal assistant identity", (records: Record<string, unknown>[]) => { Reflect.deleteProperty(recordAtPath(requiredGrokRecord(records, 1), ["message"]), "model"); }],
    ["substituted terminal assistant identity", (records: Record<string, unknown>[]) => { recordAtPath(requiredGrokRecord(records, 1), ["message"]).model = "grok-4.3"; }]
  ] as const)("does not let empty modelUsage replace %s", async (_case, breakPriorIdentity) => {
    const stdout = mutateGrokStream(records => {
      requiredGrokRecord(records, 2).modelUsage = {};
      breakPriorIdentity(records);
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it.each([
    { name: "init.session_id", stream: () => grokStream(), lineIndex: 0, ownerPath: [] as const, field: "session_id", inheritedValue: "session", diagnostics: "xai-stream-terminal-invalid" },
    { name: "user.session_id", stream: () => grokStreamWithUserToolResult(false), lineIndex: 2, ownerPath: [] as const, field: "session_id", inheritedValue: "session", diagnostics: "xai-stream-terminal-invalid" }
  ] satisfies readonly OwnedFieldCase[])("rejects a missing session-correlation field on $name", async testCase => {
    const h = harness([ok(grokHelp), ok(withoutOwnedField(testCase))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it.each([
    { name: "init.session_id", stream: () => grokStream(), lineIndex: 0, ownerPath: [] as const, field: "session_id", inheritedValue: "session", diagnostics: "xai-stream-terminal-invalid" },
    { name: "user.session_id", stream: () => grokStreamWithUserToolResult(false), lineIndex: 2, ownerPath: [] as const, field: "session_id", inheritedValue: "session", diagnostics: "xai-stream-terminal-invalid" }
  ] satisfies readonly OwnedFieldCase[])("rejects an inherited session-correlation field on $name", async testCase => {
    const stdout = withoutOwnedField(testCase);
    const h = harness([ok(grokHelp), ok(stdout)]);

    await withParsedInheritedField(testCase, stdout, async () => {
      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    });
  });

  it.each([
    ["assistant", (records: Record<string, unknown>[]) => { requiredGrokRecord(records, 1).session_id = "session-b"; }],
    ["user", (records: Record<string, unknown>[]) => {
      insertUserToolResultFlow(records, false);
      requiredGrokRecord(records, 2).session_id = "session-b";
    }],
    ["result", (records: Record<string, unknown>[]) => { requiredGrokRecord(records, 2).session_id = "session-b"; }]
  ] as const)("rejects a %s session_id that disagrees with init", async (_frame, mutate) => {
    const stdout = mutateGrokStream(records => {
      requiredGrokRecord(records, 2).modelUsage = {};
      mutate(records);
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it.each(["", " ", 7] as const)("rejects invalid init session_id %s", async sessionId => {
    const stdout = mutateGrokStream(records => { requiredGrokRecord(records, 0).session_id = sessionId; });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it("accepts distinct non-correlating line UUIDs within one correlated session", async () => {
    const stdout = mutateGrokStream(records => {
      insertUserToolResultFlow(records, false);
      requiredGrokRecord(records, 0).uuid = "fresh-init";
      requiredGrokRecord(records, 1).uuid = "fresh-assistant-tool";
      requiredGrokRecord(records, 2).uuid = "fresh-user";
      requiredGrokRecord(records, 3).uuid = "fresh-assistant-terminal";
      requiredGrokRecord(records, 4).uuid = "fresh-result";
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each(["user", "compact-boundary", "assistant-tool-use", "second-init", "unknown"] as const)("rejects an identity-valid post-terminal %s frame", async type => {
    const h = harness([ok(grokHelp), ok(grokStreamWithPostTerminalFrame(type))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-invalid-order" });
  });

  it.each(["user", "compact-boundary", "assistant-tool-use"] as const)("preserves a valid pre-terminal %s frame", async type => {
    const stdout = type === "assistant-tool-use"
      ? grokStreamWithPreTerminalAssistantToolUse()
      : grokStreamWithNonterminalFrame(type, "grok-4.6");
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it.each([
    ["missing settlement", grokClientToolLifecycleStream(["call-a"])],
    ["mismatched settlement", grokClientToolLifecycleStream(["call-a"], ["call-b"])],
    ["duplicate settlement", grokClientToolLifecycleStream(["call-a"], ["call-a", "call-a"])],
    ["partial parallel settlement", grokClientToolLifecycleStream(["call-a", "call-b"], ["call-a"])],
    ["extra parallel settlement", grokClientToolLifecycleStream(["call-a"], ["call-a", "call-b"])],
    ["duplicate assistant tool id", grokClientToolLifecycleStream(["call-a", "call-a"], ["call-a"])]
  ] as const)("rejects a client tool lifecycle with %s", async (_case, stdout) => {
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it("rejects an orphan grouped user tool_result frame", async () => {
    const stdout = mutateGrokStream(records => { records.splice(1, 0, clientToolUser(["call-a"])); });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it("rejects another assistant response before the pending tool set is settled", async () => {
    const stdout = mutateGrokStream(records => { records.splice(1, 0, clientToolAssistant(["call-a"]), clientToolAssistant(["call-b"])); });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it("accepts one exact order-independent grouped settlement for parallel client tools", async () => {
    const stdout = mutateGrokStream(records => {
      records.splice(1, 0, clientToolAssistant(["call-a", "call-b"]), clientToolUser(["call-b", "call-a"], [true, false]));
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it("rejects a terminal error block even when its text matches the successful result", async () => {
    const sensitiveError = "provider-denied-secret";
    const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent("end_turn", [
      { type: "error", message: sensitiveError },
      { type: "text", text: "answer" }
    ]))]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    expect(JSON.stringify(result)).not.toContain(sensitiveError);
  });

  it.each([
    ["error", { type: "error", message: "denied" }],
    ["unknown", { type: "future_block", value: "opaque" }],
    ["primitive", "not-an-object"],
    ["malformed text", { type: "text", text: 7 }],
    ["thinking without text", { type: "thinking", signature: "sig" }],
    ["malformed thinking", { type: "thinking", thinking: 7, signature: "sig" }],
    ["thinking with a malformed signature", { type: "thinking", thinking: "inspect", signature: 7 }],
    ["tool use without an id", { type: "tool_use", name: "read_file", input: {} }],
    ["tool use without a name", { type: "tool_use", id: "call", input: {} }],
    ["tool use with malformed input", { type: "tool_use", id: "call", name: "read_file", input: [] }],
    ["orphaned server tool result", { type: "web_search_tool_result", tool_use_id: "search", content: [] }]
  ] as const)("rejects a %s content block under every supported assistant stop reason", async (_name, invalidBlock) => {
    for (const stopReason of ["tool_use", "end_turn"] as const) {
      const content = stopReason === "tool_use"
        ? [invalidBlock, { type: "tool_use", id: "call-valid", name: "read_file", input: {} }]
        : [invalidBlock, { type: "text", text: "answer" }];
      const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent(stopReason, content))]);

      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    }
  });

  it.each([
    ["text, thinking, and tool use", [
      { type: "text", text: "I will inspect the file." },
      { type: "thinking", thinking: "Choose the smallest read.", signature: "signed" },
      { type: "tool_use", id: "call-1", name: "read_file", input: { path: "src/main.ts" } }
    ]],
    ["thinking and tool use without text", [
      { type: "thinking", thinking: "Inspect first.", signature: "signed" },
      { type: "tool_use", id: "call-2", name: "read_file", input: {} }
    ]]
  ] as const)("preserves documented pre-terminal %s blocks", async (_name, content) => {
    const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent("tool_use", [...content]))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  for (const stopReason of ["tool_use", "end_turn"] as const) {
    it.each([
      ["missing", {}],
      ["null", { signature: null }],
      ["non-string", { signature: 7 }],
      ["empty", { signature: "" }]
    ] as const)(`rejects a %s thinking signature under ${stopReason}`, async (_case, signatureFields) => {
      const thinking = { type: "thinking", thinking: "Inspect first.", ...signatureFields };
      const content = stopReason === "tool_use"
        ? [thinking, { type: "tool_use", id: "call", name: "read_file", input: {} }]
        : [thinking, { type: "text", text: "answer" }];
      const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent(stopReason, content))]);

      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    });
  }

  for (const blockType of ["text", "thinking", "tool_use", "server_tool_use", "web_search_tool_result"] as const) {
    it.each(["tool_use", "end_turn"] as const)(`rejects an owned block-level error on ${blockType} under %s`, async stopReason => {
      const sensitiveError = `secret-${blockType}-${stopReason}`;
      const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent(
        stopReason,
        contentWithOwnedError(blockType, stopReason, { message: sensitiveError })
      ))]);

      const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
      expect(JSON.stringify(result)).not.toContain(sensitiveError);
    });
  }

  it("preserves model-identity diagnostic causality when an assistant block also owns error evidence", async () => {
    const sensitiveError = "identity-error-secret";
    const stdout = grokStreamWithAssistantContent("end_turn", [{ type: "text", text: "answer", error: { message: sensitiveError } }])
      .replace('"model":"grok-4.6","content"', '"model":"grok-4.3","content"');
    const h = harness([ok(grokHelp), ok(stdout)]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
    expect(JSON.stringify(result)).not.toContain(sensitiveError);
  });

  const owningErrorLocations: readonly [string, (records: Record<string, unknown>[], error: unknown) => void][] = [
    ["initialization", (records, error) => { requiredGrokRecord(records, 0).error = error; }],
    ["assistant frame", (records, error) => { requiredGrokRecord(records, 1).error = error; }],
    ["assistant message", (records, error) => {
      const message = requiredGrokRecord(records, 1).message;
      if (message === null || typeof message !== "object" || Array.isArray(message)) throw new Error("missing assistant message");
      (message as Record<string, unknown>).error = error;
    }],
    ["result", (records, error) => { requiredGrokRecord(records, 2).error = error; }]
  ];

  for (const [location, addError] of owningErrorLocations) {
    it.each([
      ["null", null],
      ["structured", { message: `secret-${location}` }]
    ] as const)(`rejects an owned %s error on the ${location}`, async (_case, error) => {
      const stdout = mutateGrokStream(records => { addError(records, error); });
      const h = harness([ok(grokHelp), ok(stdout)]);

      const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
      expect(JSON.stringify(result)).not.toContain(`secret-${location}`);
    });
  }

  it.each([
    ["empty", []],
    ["populated", ["result-errors-secret"]],
    ["malformed", null]
  ] as const)("rejects an owned %s errors field on a claimed successful result", async (_case, errors) => {
    const stdout = mutateGrokStream(records => { requiredGrokRecord(records, 2).errors = errors; });
    const h = harness([ok(grokHelp), ok(stdout)]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    expect(JSON.stringify(result)).not.toContain("result-errors-secret");
  });

  it.each(["error", "errors"] as const)("ignores an inherited ambient %s field on otherwise valid owning surfaces", async field => {
    const ambientSecret = `ambient-${field}-secret`;
    const inheritedValue = field === "error" ? { message: ambientSecret } : [ambientSecret];
    await withObjectPrototypeProperty(field, inheritedValue, async () => {
      const h = harness([ok(grokHelp), ok(grokStream())]);

      const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

      expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
      expect(JSON.stringify(result)).not.toContain(ambientSecret);
    });
  });

  for (const [location, addError] of owningErrorLocations) {
    it(`preserves model-identity diagnostic causality when the ${location} also owns error evidence`, async () => {
      const sensitiveError = `identity-${location}-secret`;
      const stdout = mutateGrokStream(records => {
        addError(records, { message: sensitiveError });
        if (location === "initialization") requiredGrokRecord(records, 0).model = "grok-4.3";
        else if (location === "assistant frame") requiredGrokRecord(records, 1).model = "grok-4.3";
        else if (location === "assistant message") {
          const message = requiredGrokRecord(records, 1).message as Record<string, unknown>;
          message.model = "grok-4.3";
        } else requiredGrokRecord(records, 2).modelUsage = { "grok-4.3": { inputTokens: 10, outputTokens: 4 } };
      });
      const h = harness([ok(grokHelp), ok(stdout)]);

      const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
      expect(JSON.stringify(result)).not.toContain(sensitiveError);
    });
  }

  const remainingOwningErrorLocations: readonly [string, (records: Record<string, unknown>[], error: unknown) => void][] = [
    ["user frame", (records, error) => {
      insertUserToolResultFlow(records, false);
      requiredGrokRecord(records, 2).error = error;
    }],
    ["nested user message", (records, error) => {
      insertUserToolResultFlow(records, false);
      const message = requiredGrokRecord(records, 2).message;
      if (message === null || typeof message !== "object" || Array.isArray(message)) throw new Error("missing user message");
      (message as Record<string, unknown>).error = error;
    }],
    ["compact boundary", (records, error) => {
      records.splice(1, 0, { type: "system", subtype: "compact_boundary", error });
    }]
  ];

  it.each(remainingOwningErrorLocations)("rejects an owned error on the %s", async (location, addError) => {
    const sensitiveError = `${location}-secret`;
    const stdout = mutateGrokStream(records => { addError(records, { message: sensitiveError }); });
    const h = harness([ok(grokHelp), ok(stdout)]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    expect(JSON.stringify(result)).not.toContain(sensitiveError);
    expect(JSON.stringify(result)).not.toContain("answer");
  });

  it("ignores an inherited ambient error across user, tool-result, and compact-boundary owning surfaces", async () => {
    const ambientSecret = "ambient-progress-frame-secret";
    await withObjectPrototypeProperty("error", { message: ambientSecret }, async () => {
      const stdout = mutateGrokStream(records => {
        insertUserToolResultFlow(records, false);
        records.splice(3, 0, { type: "system", subtype: "compact_boundary" });
      });
      const h = harness([ok(grokHelp), ok(stdout)]);

      const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

      expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
      expect(JSON.stringify(result)).not.toContain(ambientSecret);
    });
  });

  it.each([false, true])("preserves a documented user tool_result with is_error:%s as recoverable progress", async isError => {
    const h = harness([ok(grokHelp), ok(grokStreamWithUserToolResult(isError))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it.each([0, 1])("rejects an owned error on every documented user tool_result block at index %s", async blockIndex => {
    const sensitiveError = `tool-result-${String(blockIndex)}-secret`;
    const blocks = [toolResultBlock(false), { ...toolResultBlock(true), tool_use_id: "tool-2" }];
    const target = blocks[blockIndex];
    if (target === undefined) throw new Error("missing tool-result block");
    target.error = { message: sensitiveError };
    const h = harness([ok(grokHelp), ok(grokStreamWithUserContent(blocks, ["tool", "tool-2"]))]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    expect(JSON.stringify(result)).not.toContain(sensitiveError);
    expect(JSON.stringify(result)).not.toContain("answer");
  });

  it("preserves model-identity diagnostic causality over user tool_result error evidence", async () => {
    const sensitiveError = "tool-result-identity-secret";
    const stdout = mutateGrokStream(records => {
      insertUserToolResultFlow(records, false);
      const user = requiredGrokRecord(records, 2);
      user.model = "grok-4.3";
      const message = user.message as Record<string, unknown>;
      const content = message.content as Record<string, unknown>[];
      const block = content[0];
      if (block === undefined) throw new Error("missing tool-result block");
      block.error = { message: sensitiveError };
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
    expect(JSON.stringify(result)).not.toContain(sensitiveError);
  });

  it("preserves array-valued tool output without recursively treating domain error data as frame evidence", async () => {
    const domainError = "nested-tool-domain-error";
    const h = harness([ok(grokHelp), ok(grokStreamWithUserContent([
      toolResultBlock(false, [{ type: "text", text: "tool output", error: { message: domainError } }])
    ]))]);

    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

    expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
    expect(JSON.stringify(result)).not.toContain(domainError);
  });

  it("preserves multiple exact tool_result blocks with mixed recoverable status", async () => {
    const h = harness([ok(grokHelp), ok(grokStreamWithUserContent([
      toolResultBlock(false),
      { ...toolResultBlock(true, [{ type: "text", text: "recoverable failure" }]), tool_use_id: "tool-2" }
    ], ["tool", "tool-2"]))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it.each([
    ["primitive block", ["not-a-block"]],
    ["unknown block type", [{ ...toolResultBlock(false), type: "text" }]],
    ["blank tool id", [{ ...toolResultBlock(false), tool_use_id: " " }]],
    ["invalid content", [toolResultBlock(false, 7)]],
    ["invalid error status", [{ ...toolResultBlock(false), is_error: "false" }]]
  ] as const)("rejects malformed documented user content: %s", async (_case, content) => {
    const h = harness([ok(grokHelp), ok(grokStreamWithUserContent([...content]))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it.each([
    ["wrong role", (message: Record<string, unknown>) => { message.role = "assistant"; }],
    ["non-array content", (message: Record<string, unknown>) => { message.content = "tool output"; }],
    ["empty content", (message: Record<string, unknown>) => { message.content = []; }]
  ] as const)("rejects a malformed documented user message: %s", async (_case, mutateMessage) => {
    const stdout = mutateGrokStream(records => {
      insertUserToolResultFlow(records, false);
      const message = requiredGrokRecord(records, 2).message;
      if (message === null || typeof message !== "object" || Array.isArray(message)) throw new Error("missing user message");
      mutateMessage(message as Record<string, unknown>);
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  for (const [location, addError] of remainingOwningErrorLocations) {
    it(`preserves model-identity diagnostic causality when the ${location} also owns error evidence`, async () => {
      const sensitiveError = `identity-${location}-secret`;
      const stdout = mutateGrokStream(records => {
        addError(records, { message: sensitiveError });
        if (location === "user frame") requiredGrokRecord(records, 2).model = "grok-4.3";
        else if (location === "nested user message") {
          const message = requiredGrokRecord(records, 2).message as Record<string, unknown>;
          message.model = "grok-4.3";
        } else requiredGrokRecord(records, 1).model = "grok-4.3";
      });
      const h = harness([ok(grokHelp), ok(stdout)]);

      const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
      expect(JSON.stringify(result)).not.toContain(sensitiveError);
    });
  }

  it("does not accept an inherited nonblank thinking signature", async () => {
    await withObjectPrototypeProperty("signature", "ambient-signature", async () => {
      const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent("end_turn", [
        { type: "thinking", thinking: "Inspect first." },
        { type: "text", text: "answer" }
      ]))]);

      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
    });
  });

  it("ignores an inherited ambient error on an otherwise valid block", async () => {
    const ambientSecret = "ambient-error-secret";
    await withObjectPrototypeProperty("error", { message: ambientSecret }, async () => {
      const h = harness([ok(grokHelp), ok(grokStream())]);

      const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });

      expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
      expect(JSON.stringify(result)).not.toContain(ambientSecret);
    });
  });

  it("preserves documented terminal thinking followed by ordinary text", async () => {
    const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent("end_turn", [
      { type: "thinking", thinking: "Conclude.", signature: "signed" },
      { type: "text", text: "answer" }
    ]))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it.each([
    ["successful", [
      { type: "web_search_result", url: "https://example.test", title: "Example" }
    ]],
    ["failed", { type: "web_search_tool_result_error", error_code: "unavailable" }]
  ] as const)("preserves a documented %s inline server web-search pair", async (_name, searchContent) => {
    const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent("end_turn", [
      { type: "server_tool_use", id: "search-1", name: "web_search", input: { query: "example" } },
      { type: "web_search_tool_result", tool_use_id: "search-1", content: searchContent },
      { type: "text", text: "answer" }
    ]))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it.each([
    ["tool use under end_turn", "end_turn", [{ type: "tool_use", id: "call", name: "read_file", input: {} }, { type: "text", text: "answer" }]],
    ["text without tool use under tool_use", "tool_use", [{ type: "text", text: "I need a tool." }]],
    ["thinking without tool use under tool_use", "tool_use", [{ type: "thinking", thinking: "I need a tool." }]],
    ["thinking without final text under end_turn", "end_turn", [{ type: "thinking", thinking: "I reached a conclusion." }]],
    ["unpaired server tool use", "end_turn", [{ type: "server_tool_use", id: "search", name: "web_search", input: { query: "example" } }, { type: "text", text: "answer" }]],
    ["mismatched server tool result", "end_turn", [
      { type: "server_tool_use", id: "search-1", name: "web_search", input: { query: "example" } },
      { type: "web_search_tool_result", tool_use_id: "search-2", content: [] },
      { type: "text", text: "answer" }
    ]],
    ["empty terminal content", "end_turn", []]
  ] as const)("rejects inconsistent assistant content: %s", async (_name, stopReason, content) => {
    const h = harness([ok(grokHelp), ok(grokStreamWithAssistantContent(stopReason, [...content]))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-terminal-invalid" });
  });

  it.each([
    ["init message.model", (records: Record<string, unknown>[]) => {
      requiredGrokRecord(records, 0).message = { model: "grok-4.3" };
    }],
    ["assistant top-level model", (records: Record<string, unknown>[]) => {
      requiredGrokRecord(records, 1).model = "grok-4.3";
    }],
    ["result message.model", (records: Record<string, unknown>[]) => {
      requiredGrokRecord(records, 2).message = { model: "grok-4.3" };
    }]
  ])("rejects contradictory unexpected %s", async (_location, mutate) => {
    const h = harness([ok(grokHelp), ok(mutateGrokStream(mutate))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it.each(["grok-4.6", "grok-4.6-build"])("accepts a stream reporting the exact selected or build identity %s", async reportedModelId => {
    const h = harness([ok(grokHelp), ok(grokStream(reportedModelId))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it.each(["grok-4.3", "grok-4.6-build-extra"])("rejects substituted xAI identity %s", async reportedModelId => {
    const h = harness([ok(grokHelp), ok(grokStream(reportedModelId))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it.each(["grok-4.3", "grok-4.6-build-extra"])("rejects a substituted terminal assistant identity %s after selected initialization", async reportedModelId => {
    const stdout = mutateGrokStream(records => {
      const message = records[1]?.message;
      if (message !== null && typeof message === "object" && !Array.isArray(message)) (message as Record<string, unknown>).model = reportedModelId;
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it.each(["grok-4.3", "grok-4.6-build-extra"])("rejects a substituted result model usage identity %s after selected frames", async reportedModelId => {
    const stdout = mutateGrokStream(records => {
      const result = records[2];
      if (result !== undefined) result.modelUsage = { [reportedModelId]: { inputTokens: 10, outputTokens: 4 } };
    });
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it.each([
    ["initialization", (records: Record<string, unknown>[]) => delete records[0]?.model],
    ["terminal assistant", (records: Record<string, unknown>[]) => {
      const message = records[1]?.message;
      if (message !== null && typeof message === "object" && !Array.isArray(message)) delete (message as Record<string, unknown>).model;
    }],
    ["result model usage", (records: Record<string, unknown>[]) => delete records[2]?.modelUsage]
  ])("rejects a missing %s identity", async (_frame, mutate) => {
    const h = harness([ok(grokHelp), ok(mutateGrokStream(mutate))]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it.each([
    ["invalid JSON", "not-json", "xai-stream-invalid-json"],
    ["invalid order", mutateGrokStream(records => records.reverse()), "xai-stream-invalid-order"],
    ["invalid terminal", mutateGrokStream(records => {
      const message = records[1]?.message;
      if (message !== null && typeof message === "object" && !Array.isArray(message)) (message as Record<string, unknown>).stop_reason = "refusal";
    }), "xai-stream-terminal-invalid"],
    ["output mismatch", mutateGrokStream(records => { const result = records[2]; if (result !== undefined) result.result = "different"; }), "xai-stream-output-mismatch"],
    ["invalid usage", mutateGrokStream(records => { const result = records[2]; if (result !== undefined) result.usage = {}; }), "xai-stream-usage-invalid"]
  ])("returns the narrow diagnostic for %s", async (_name, stdout, diagnostics) => {
    const h = harness([ok(grokHelp), ok(stdout)]);

    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics });
  });

  it("fails closed when Grok reports a different model", async () => {
    const h = harness([ok(grokHelp), ok(grokStream("grok-4.3"))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response" });
});

  it("fails closed when a documented user frame reports a substitute model", async () => {
    const h = harness([ok(grokHelp), ok(mutateGrokStream(records => {
      records.splice(1, 0, { type: "user", model: "grok-4.3" });
    }))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it("fails closed when a documented compact-boundary frame reports a substitute model", async () => {
    const h = harness([ok(grokHelp), ok(mutateGrokStream(records => {
      records.splice(1, 0, { type: "system", subtype: "compact_boundary", model: "grok-4.3" });
    }))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it.each([
    ["user", "selected", "grok-4.6", { state: "completed" }],
    ["user", "exact build", "grok-4.6-build", { state: "completed" }],
    ["user", "substitute", "grok-4.3", { state: "malformed-response", diagnostics: "xai-stream-model-mismatch" }],
    ["user", "build extra", "grok-4.6-build-extra", { state: "malformed-response", diagnostics: "xai-stream-model-mismatch" }],
    ["user", "identity-free", undefined, { state: "completed" }],
    ["compact-boundary", "selected", "grok-4.6", { state: "completed" }],
    ["compact-boundary", "exact build", "grok-4.6-build", { state: "completed" }],
    ["compact-boundary", "substitute", "grok-4.3", { state: "malformed-response", diagnostics: "xai-stream-model-mismatch" }],
    ["compact-boundary", "build extra", "grok-4.6-build-extra", { state: "malformed-response", diagnostics: "xai-stream-model-mismatch" }],
    ["compact-boundary", "identity-free", undefined, { state: "completed" }]
  ] as const)("validates the documented %s frame identity for %s", async (type, _case, model, expected) => {
    const h = harness([ok(grokHelp), ok(grokStreamWithNonterminalFrame(type, model))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject(expected);
  });

  it.each(["user", "compact-boundary"] as const)("rejects result-only modelUsage on a %s frame", async type => {
    const h = harness([ok(grokHelp), ok(mutateGrokStream(records => {
      records.splice(1, 0, type === "user"
        ? { type: "user", modelUsage: { "grok-4.6": {} } }
        : { type: "system", subtype: "compact_boundary", modelUsage: { "grok-4.6": {} } });
    }))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  it.each(["user", "compact-boundary"] as const)("rejects assistant-only message.model on a %s frame", async type => {
    const h = harness([ok(grokHelp), ok(mutateGrokStream(records => {
      records.splice(1, 0, type === "user"
        ? { type: "user", message: { model: "grok-4.6" } }
        : { type: "system", subtype: "compact_boundary", message: { model: "grok-4.6" } });
    }))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
  });

  const unexpectedIdentityLocations: readonly [string, (records: Record<string, unknown>[], value: string) => void][] = [
    ["init message.model", (records, value) => { requiredGrokRecord(records, 0).message = { model: value }; }],
    ["init modelUsage", (records, value) => { requiredGrokRecord(records, 0).modelUsage = { [value]: {} }; }],
    ["assistant top-level model", (records, value) => { requiredGrokRecord(records, 1).model = value; }],
    ["assistant modelUsage", (records, value) => { requiredGrokRecord(records, 1).modelUsage = { [value]: {} }; }],
    ["result top-level model", (records, value) => { requiredGrokRecord(records, 2).model = value; }],
    ["result message.model", (records, value) => { requiredGrokRecord(records, 2).message = { model: value }; }],
    ["user message.model", (records, value) => { records.splice(1, 0, { type: "user", message: { model: value } }); }],
    ["user modelUsage", (records, value) => { records.splice(1, 0, { type: "user", modelUsage: { [value]: {} } }); }],
    ["compact-boundary message.model", (records, value) => { records.splice(1, 0, { type: "system", subtype: "compact_boundary", message: { model: value } }); }],
    ["compact-boundary modelUsage", (records, value) => { records.splice(1, 0, { type: "system", subtype: "compact_boundary", modelUsage: { [value]: {} } }); }]
  ];

  for (const [location, mutate] of unexpectedIdentityLocations) {
    it.each([
      ["selected", "grok-4.6"],
      ["exact build", "grok-4.6-build"],
      ["substitute", "grok-4.3"],
      ["build extra", "grok-4.6-build-extra"]
    ])(`rejects every unexpected xAI identity location: ${location} (%s)`, async (_case, value) => {
      const h = harness([ok(grokHelp), ok(mutateGrokStream(records => { mutate(records, value); }))]);

      await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "xai-stream-model-mismatch" });
    });
  }

  it("fails closed on duplicate terminal assistant frames", async () => {
    const [init, assistant, result] = grokStream().split("\n");
    const h = harness([ok(grokHelp), ok([init, assistant, assistant, result].join("\n"))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", recovery: ["retry"] });
  });

  it.each([
    "not-json",
    JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "answer", stop_reason: "end_turn" }),
    `${grokStream()}\n${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "duplicate", stop_reason: "end_turn" })}`,
    grokStream().replace('"subtype":"success","is_error":false', '"subtype":"error_during_execution","is_error":true'),
    grokStream().replace('"stop_reason":"end_turn"', '"stop_reason":"refusal"')
  ])("fails closed on malformed or unsuccessful Grok streams", async stdout => {
    const h = harness([ok(grokHelp), ok(stdout)]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", recovery: ["retry"] });
  });

  it("builds the complete default registry and still rejects duplicates", () => {
    const registry = createDefaultProviderRegistry();
    expect(registry.all().map(adapter => adapter.id)).toEqual(["anthropic", "openai", "google-gemini", "xai"]);
    expect(() => createDefaultProviderRegistry([createXAIAdapter(), createXAIAdapter()])).toThrow(/duplicate/i);
});

  it.each([{ ...ok(), exitCode: 1, timedOut: true }, { ...ok(), exitCode: 1, canceled: true }])("preserves interrupted Grok version recovery during model validation", async versionResult => {
    const h = harness([versionResult]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "unavailable", recovery: ["retry"] });
  });

  // Captured verbatim from a live Grok Build 1.0.5 probe on Windows (grok-4.6, OAuth sign-in),
  // with only the init record's plugin-derived lists shortened. The details that differ from the
  // synthetic fixtures and must keep parsing: a `thinking` content block with a `signature`
  // field ahead of the text block, a `server_tool_use` object inside the result usage, and a
  // `modelUsage` map keyed "grok-4.6-build" rather than the requested model id.
  const capturedGrok105Stream = [
    '{"type":"system","subtype":"init","session_id":"01a01f65-15f1-77e2-a815-10db46c3c54c","apiKeySource":"oauth","model":"grok-4.6","cwd":"C:\\\\Users\\\\user\\\\AppData\\\\Local\\\\Temp\\\\aimigos-xai-probe-f6TbEE","permissionMode":"dontAsk","tools":["read_file","list_dir","grep"],"slash_commands":["compact","always-approve"],"mcp_servers":[{"name":"lean-ctx","status":"connected"}],"skills":["greybeard"],"uuid":"2e40c502-5fa2-47bc-a6f7-57a483d9f6fc"}',
    '{"type":"assistant","message":{"id":"msg_0","type":"message","role":"assistant","model":"grok-4.6","content":[{"type":"thinking","thinking":"The user wants me to reply with exactly \\"OK\\". This is a simple instruction - I should just respond with \\"OK\\" and nothing else.","signature":"1CEbNBgb1hvmPVUNIrtL2YqdEmgKyaoO5FKEq1xZdNxkAVXrJqCCoKSNkvWpeWRk7ivRxz5g3I10Rj5xzgwUGjrFmWN/eRMaWWsVCSVcj7xW0L2qfPblYbDr9HDp+VihO8QLQT2rQUk/rYBQ2UgHzuEZQN/hhMA5v8FX+J7FiakERJSvUNULMe8O1CVYZGqzfXZvC0KQqmcDyA"},{"type":"text","text":"OK"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":8659,"output_tokens":30,"cache_read_input_tokens":1152,"cache_creation_input_tokens":0}},"parent_tool_use_id":null,"session_id":"01a01f65-15f1-77e2-a815-10db46c3c54c","uuid":"8cc928aa-2981-4c07-a824-91ee9dbc778e"}',
    '{"type":"result","subtype":"success","is_error":false,"duration_ms":4231,"duration_api_ms":1579,"num_turns":1,"result":"OK","stop_reason":"end_turn","total_cost_usd":0.00307258,"usage":{"input_tokens":8659,"output_tokens":30,"cache_read_input_tokens":1152,"cache_creation_input_tokens":0,"server_tool_use":{"web_search_requests":0}},"modelUsage":{"grok-4.6-build":{"inputTokens":8659,"outputTokens":30,"cacheReadInputTokens":1152,"cacheCreationInputTokens":0,"webSearchRequests":0,"costUSD":0.00307258}},"session_id":"01a01f65-15f1-77e2-a815-10db46c3c54c","uuid":"1cdfe1ed-7992-4afc-b2a0-8fa0b0cb5dad"}',
    ''
  ].join("\n");

  it("completes a real captured Grok Build 1.0.5 probe stream", async () => {
    const h = harness([ok(grokHelp), ok(capturedGrok105Stream)]);
    await expect(createXAIAdapter(h.run).invoke({ role: "auditor", modelId: "grok-4.6", cwd: "C:/repo", prompt: "Reply with exactly OK.", timeoutMs: 120_000, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "OK", observedModelId: "grok-4.6" });
  });

  it("verifies grok-4.6 end to end from real captured listing and stream", async () => {
    const realListing = "You are logged in with grok.com.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-4.5\n";
    const h = harness([ok("grok 1.0.5 (5115b46bc9) [stable]"), ok(realListing), ok(grokHelp), ok(capturedGrok105Stream)]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "verified", recovery: [] });
  });
});
