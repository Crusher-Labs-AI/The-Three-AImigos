import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createOpenAIAdapter } from "../../src/providers/openai.js";
import { redactSensitiveText } from "../../src/runtime/redact.js";
import type { ProviderInvocation, ProviderProcessRunner } from "../../src/providers/types.js";
import { createProcessRunner, type ProcessRequest, type ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });
const codexUsage = {
  input_tokens: 10,
  cached_input_tokens: 2,
  cache_write_input_tokens: 1,
  output_tokens: 4,
  reasoning_output_tokens: 3
} as const;
const validTurnCompleted = JSON.stringify({ type: "turn.completed", usage: codexUsage });
const recognizedCompletedItems = [
  ["agent message", { id: "item_agent", type: "agent_message", text: "progress" }],
  ["reasoning", { id: "item_reasoning", type: "reasoning", text: "summary" }],
  ["command", { id: "item_command", type: "command_execution", command: "pwd", aggregated_output: "C:/repo", exit_code: 0, status: "completed" }],
  ["file change", { id: "item_file", type: "file_change", changes: [{ path: "README.md", kind: "update" }], status: "completed" }],
  ["MCP call", { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: { content: [], structured_content: null }, error: null, status: "completed" }],
  ["collaboration call", { id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: { thread_1: { status: "completed", message: "done" } }, status: "completed" }],
  ["web search", { id: "item_search", type: "web_search", query: "query", action: { type: "other" } }],
  ["todo list", { id: "item_todo", type: "todo_list", items: [{ text: "inspect", completed: true }] }],
  ["non-fatal diagnostic", { id: "item_error", type: "error", message: "Skill descriptions were shortened to fit the skills context budget" }]
] as const;

const wireClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function harness(results: ProcessResult[]) {
  const requests: ProcessRequest[] = [];
  const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); };
  return { adapter: createOpenAIAdapter(run), requests, run };
}

async function withTempDirectory<T>(action: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), "three-aimigos-openai-test-"));
  try {
    return await action(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

describe("OpenAI adapter", () => {
  it("exposes safe diagnostics for malformed JSONL and receipt mismatches", async () => withTempDirectory(async cwd => {
    const malformed = await harness([ok("{broken-openai-stream")]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd, prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(malformed).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-json" });

    const receiptFixture = "receipt-fixture-must-not-leak";
    const streamFixture = "stream-fixture-must-not-leak";
    const run: ProviderProcessRunner = async request => {
      const receiptIndex = request.args.indexOf("--output-last-message");
      const receiptPath = request.args[receiptIndex + 1];
      if (receiptIndex >= 0 && receiptPath !== undefined) await writeFile(receiptPath, receiptFixture, "utf8");
      return ok(`${JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: streamFixture } })}\n{"type":"turn.completed"}`);
    };
    const mismatch = await createOpenAIAdapter(run).invoke({
      role: "auditor", modelId: "gpt-explicit", cwd, prompt: "audit", timeoutMs: 100, readOnly: true, outputSchema: '{"type":"string"}'
    });
    expect(mismatch).toMatchObject({ state: "malformed-response", diagnostics: "openai-receipt-mismatch" });
    expect(JSON.stringify(mismatch)).not.toMatch(/receipt-fixture-must-not-leak|stream-fixture-must-not-leak/);
  }));

  it("accepts Codex JSONL after the observed PowerShell shell-snapshot warning", async () => {
    const stdout = [
      "2026-08-24T23:31:03.786793Z  WARN codex_core::shell_snapshot: Failed to create shell snapshot for powershell: Shell snapshot not supported yet for PowerShell",
      '{"type":"thread.started","thread_id":"thread_1"}',
      '{"type":"turn.started"}',
      '{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"answer"}}',
      validTurnCompleted
    ].join("\n");

    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });

    expect(result).toMatchObject({ state: "completed", output: "answer" });
    expect(result).not.toHaveProperty("diagnostics");
  });

  it.each([
    ["invalid JSON", "{sensitive-invalid-json", "malformed-response", "openai-stream-invalid-json"],
    ["invalid event shape", "[]", "malformed-response", "openai-stream-invalid-event"],
    ["invalid ordering", '{"type":"turn.completed"}\n{"type":"thread.updated"}', "malformed-response", "openai-stream-invalid-order"],
    ["unsafe event", '{"type":"error","message":"sensitive-unsafe-event"}', "failed", "openai-stream-unsafe"],
    ["unsafe item", '{"type":"item.completed","item":{"id":"item_error","type":"error","message":"sensitive-unsafe-item"}}', "failed", "openai-stream-unsafe"],
    ["missing terminal", '{"type":"item.completed","item":{"type":"agent_message","text":"partial"}}', "malformed-response", "openai-stream-terminal-missing"],
    ["missing message", '{"type":"turn.completed"}', "malformed-response", "openai-stream-message-missing"],
    ["blank message", '{"type":"item.completed","item":{"type":"agent_message","text":"  "}}\n{"type":"turn.completed"}', "malformed-response", "openai-stream-message-blank"]
  ] as const)("returns the narrowest diagnostic for %s without serializing stream text", async (_label, stdout, state, diagnostics) => {
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state, diagnostics });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-invalid-json|sensitive-unsafe-event|sensitive-unsafe-item|partial/);
  });

  it("keeps a successful OpenAI result diagnostic-free", async () => {
    const result = await harness([ok(`{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n${validTurnCompleted}`)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "completed", output: "answer" });
    expect(result).not.toHaveProperty("diagnostics");
  });

  it.each([
    ["missing usage", undefined],
    ["null usage", null],
    ["primitive usage", "tokens"],
    ["array usage", []],
    ["empty usage", {}],
    ["partial usage", { input_tokens: 10, cached_input_tokens: 2, cache_write_input_tokens: 1, output_tokens: 4 }]
  ])("rejects turn.completed with %s instead of estimating provider accounting", async (_label, usage) => {
    const terminal: Record<string, unknown> = { type: "turn.completed" };
    if (usage !== undefined) terminal.usage = usage;
    const stdout = [
      '{"type":"item.completed","item":{"type":"agent_message","text":"sensitive-answer"}}',
      JSON.stringify(terminal)
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain("sensitive-answer");
  });

  it.each([
    "input_tokens",
    "cached_input_tokens",
    "cache_write_input_tokens",
    "output_tokens",
    "reasoning_output_tokens"
  ] as const)("rejects turn.completed when required usage counter %s is missing", async field => {
    const usage: Record<string, number> = { ...codexUsage };
    Reflect.deleteProperty(usage, field);
    const stdout = [
      '{"type":"item.completed","item":{"type":"agent_message","text":"sensitive-answer"}}',
      JSON.stringify({ type: "turn.completed", usage })
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain("sensitive-answer");
  });

  it.each([
    ["negative", -1],
    ["non-finite", "1e400"],
    ["non-integer", 0.5],
    ["unsafe integer", Number.MAX_SAFE_INTEGER + 1]
  ] as const)("rejects %s values for every required turn.completed usage counter", async (_label, invalid) => {
    for (const field of Object.keys(codexUsage)) {
      const usage: Record<string, number> = { ...codexUsage, [field]: typeof invalid === "string" ? 0 : invalid };
      const serializedUsage = JSON.stringify(usage);
      const encodedUsage = typeof invalid === "string"
        ? serializedUsage.replace(`"${field}":0`, `"${field}":${invalid}`)
        : serializedUsage;
      const stdout = [
        '{"type":"item.completed","item":{"type":"agent_message","text":"sensitive-answer"}}',
        `{"type":"turn.completed","usage":${encodedUsage}}`
      ].join("\n");
      const result = await harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      });
      expect(result, field).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
      expect(JSON.stringify(result), field).not.toContain("sensitive-answer");
    }
  });

  it("rejects inherited terminal usage and inherited required counters, then restores prototype descriptors", async () => {
    const properties = ["usage", ...Object.keys(codexUsage)];
    for (const property of properties) {
      const previous = Object.getOwnPropertyDescriptor(Object.prototype, property);
      const inheritedValue = property === "usage" ? codexUsage : codexUsage[property as keyof typeof codexUsage];
      Object.defineProperty(Object.prototype, property, { configurable: true, value: inheritedValue, writable: true });
      try {
        const usage = property === "usage"
          ? undefined
          : Object.fromEntries(Object.entries(codexUsage).filter(([field]) => field !== property));
        const terminal = usage === undefined ? { type: "turn.completed" } : { type: "turn.completed", usage };
        const stdout = [
          '{"type":"item.completed","item":{"type":"agent_message","text":"sensitive-answer"}}',
          JSON.stringify(terminal)
        ].join("\n");
        const result = await harness([ok(stdout)]).adapter.invoke({
          role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
        });
        expect(result, property).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
        expect(JSON.stringify(result), property).not.toContain("sensitive-answer");
      } finally {
        if (previous === undefined) Reflect.deleteProperty(Object.prototype, property);
        else Object.defineProperty(Object.prototype, property, previous);
      }
      expect(Object.getOwnPropertyDescriptor(Object.prototype, property)).toEqual(previous);
    }
  });

  it("maps a complete v0.148 usage record exactly without retaining validation-only counters or metadata", async () => {
    const stdout = [
      '{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}',
      JSON.stringify({ type: "turn.completed", usage: { ...codexUsage, metadata: "must-not-leak" } })
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({
      state: "completed",
      usage: { inputTokens: 10, cachedInputTokens: 2, outputTokens: 4, reporting: "exact" }
    });
    expect(result.usage).not.toHaveProperty("cacheWriteInputTokens");
    expect(result.usage).not.toHaveProperty("reasoningOutputTokens");
    expect(JSON.stringify(result)).not.toMatch(/metadata|must-not-leak/);
  });

  it("ignores an inherited terminal model during invocation and restores its descriptor", async () => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, "model");
    Object.defineProperty(Object.prototype, "model", { configurable: true, value: "gpt-substitute", writable: true });
    try {
      const stdout = `{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n${validTurnCompleted}`;
      const result = await harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      });
      expect(result).toMatchObject({ state: "completed", output: "answer" });
      expect(result).not.toHaveProperty("observedModelId");
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, "model");
      else Object.defineProperty(Object.prototype, "model", previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, "model")).toEqual(previous);
  });

  it("does not let an inherited terminal model reject model validation and restores its descriptor", async () => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, "model");
    Object.defineProperty(Object.prototype, "model", { configurable: true, value: "gpt-substitute", writable: true });
    try {
      const completedTurn = `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`;
      const h = harness([ok("codex-cli 0.148.0"), ok("Logged in using ChatGPT"), ok(completedTurn)]);
      await expect(h.adapter.validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
        .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "verified", recovery: [] });
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, "model");
      else Object.defineProperty(Object.prototype, "model", previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, "model")).toEqual(previous);
  });

  it.each([
    ["blank", ""],
    ["whitespace", "  "],
    ["null", null],
    ["numeric", 424242],
    ["array", ["sensitive-model-payload"]],
    ["object", { id: "sensitive-model-payload" }]
  ])("rejects an own %s terminal model without retaining identity or answer payloads", async (_label, model) => {
    const stdout = [
      '{"type":"item.completed","item":{"type":"agent_message","text":"sensitive-answer"}}',
      JSON.stringify({ type: "turn.completed", model, usage: codexUsage })
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(result).not.toHaveProperty("observedModelId");
    expect(JSON.stringify(result)).not.toMatch(/sensitive-answer|sensitive-model-payload|424242/);
  });

  it.each(recognizedCompletedItems.slice(1))("rejects an inherited common id on a non-legacy %s item", async (_label, fixture) => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, "id");
    Object.defineProperty(Object.prototype, "id", { configurable: true, value: fixture.id, writable: true });
    try {
      const item = wireClone(fixture) as Record<string, unknown>;
      Reflect.deleteProperty(item, "id");
      const stdout = [
        JSON.stringify({ type: "item.completed", item }),
        '{"type":"item.completed","item":{"id":"item_final","type":"agent_message","text":"sensitive-answer"}}',
        validTurnCompleted
      ].join("\n");
      const result = await harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      });
      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
      expect(JSON.stringify(result)).not.toContain("sensitive-answer");
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, "id");
      else Object.defineProperty(Object.prototype, "id", previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, "id")).toEqual(previous);
  });

  it("preserves only the intentional id-less agent-message exception when an id is inherited", async () => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, "id");
    Object.defineProperty(Object.prototype, "id", { configurable: true, value: "inherited-id", writable: true });
    try {
      const stdout = `{"type":"item.completed","item":{"type":"agent_message","text":"legacy answer"}}\n${validTurnCompleted}`;
      await expect(harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      })).resolves.toMatchObject({ state: "completed", output: "legacy answer" });
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, "id");
      else Object.defineProperty(Object.prototype, "id", previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, "id")).toEqual(previous);
  });

  it.each(recognizedCompletedItems)("rejects an inherited type discriminator on a %s item", async (_label, fixture) => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, "type");
    Object.defineProperty(Object.prototype, "type", { configurable: true, value: fixture.type, writable: true });
    try {
      const item = wireClone(fixture) as Record<string, unknown>;
      Reflect.deleteProperty(item, "type");
      const stdout = [
        JSON.stringify({ type: "item.completed", item }),
        '{"type":"item.completed","item":{"id":"item_final","type":"agent_message","text":"sensitive-answer"}}',
        validTurnCompleted
      ].join("\n");
      const result = await harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      });
      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
      expect(JSON.stringify(result)).not.toContain("sensitive-answer");
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, "type");
      else Object.defineProperty(Object.prototype, "type", previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, "type")).toEqual(previous);
  });

  it.each([
    ["agent text", "text", "sensitive-inherited-text", () => ({ id: "item_agent", type: "agent_message" })],
    ["reasoning text", "text", "sensitive-inherited-text", () => ({ id: "item_reasoning", type: "reasoning" })],
    ["command command", "command", "pwd", () => ({ id: "item_command", type: "command_execution", aggregated_output: "C:/repo", exit_code: 0, status: "completed" })],
    ["command output", "aggregated_output", "C:/repo", () => ({ id: "item_command", type: "command_execution", command: "pwd", exit_code: 0, status: "completed" })],
    ["command exit code", "exit_code", 0, () => ({ id: "item_command", type: "command_execution", command: "pwd", aggregated_output: "C:/repo", status: "completed" })],
    ["command status", "status", "completed", () => ({ id: "item_command", type: "command_execution", command: "pwd", aggregated_output: "C:/repo", exit_code: 0 })],
    ["file changes", "changes", [{ path: "README.md", kind: "update" }], () => ({ id: "item_file", type: "file_change", status: "completed" })],
    ["file status", "status", "completed", () => ({ id: "item_file", type: "file_change", changes: [{ path: "README.md", kind: "update" }] })],
    ["file path", "path", "README.md", () => ({ id: "item_file", type: "file_change", changes: [{ kind: "update" }], status: "completed" })],
    ["file kind", "kind", "update", () => ({ id: "item_file", type: "file_change", changes: [{ path: "README.md" }], status: "completed" })],
    ["MCP server", "server", "repo", () => ({ id: "item_mcp", type: "mcp_tool_call", tool: "read", arguments: {}, result: { content: [], structured_content: null }, error: null, status: "completed" })],
    ["MCP tool", "tool", "read", () => ({ id: "item_mcp", type: "mcp_tool_call", server: "repo", arguments: {}, result: { content: [], structured_content: null }, error: null, status: "completed" })],
    ["MCP arguments", "arguments", {}, () => ({ id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", result: { content: [], structured_content: null }, error: null, status: "completed" })],
    ["MCP result", "result", { content: [], structured_content: null }, () => ({ id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, error: null, status: "completed" })],
    ["MCP error", "error", null, () => ({ id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: { content: [], structured_content: null }, status: "completed" })],
    ["MCP status", "status", "completed", () => ({ id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: { content: [], structured_content: null }, error: null })],
    ["MCP result content", "content", [], () => ({ id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: { structured_content: null }, error: null, status: "completed" })],
    ["MCP structured content", "structured_content", null, () => ({ id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: { content: [] }, error: null, status: "completed" })],
    ["MCP transport message", "message", "sensitive-inherited-message", () => ({ id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: null, error: {}, status: "failed" })],
    ["collaboration tool", "tool", "wait", () => ({ id: "item_collab", type: "collab_tool_call", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: {}, status: "completed" })],
    ["collaboration sender", "sender_thread_id", "thread_0", () => ({ id: "item_collab", type: "collab_tool_call", tool: "wait", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: {}, status: "completed" })],
    ["collaboration receivers", "receiver_thread_ids", ["thread_1"], () => ({ id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", prompt: null, agents_states: {}, status: "completed" })],
    ["collaboration prompt", "prompt", null, () => ({ id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], agents_states: {}, status: "completed" })],
    ["collaboration states", "agents_states", {}, () => ({ id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, status: "completed" })],
    ["collaboration status", "status", "completed", () => ({ id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: {} })],
    ["collaboration agent status", "status", "completed", () => ({ id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: { thread_1: { message: "done" } }, status: "completed" })],
    ["collaboration agent message", "message", "done", () => ({ id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: { thread_1: { status: "completed" } }, status: "completed" })],
    ["web query", "query", "query", () => ({ id: "item_search", type: "web_search", action: { type: "other" } })],
    ["web action", "action", { type: "other" }, () => ({ id: "item_search", type: "web_search", query: "query" })],
    ["web action type", "type", "other", () => ({ id: "item_search", type: "web_search", query: "query", action: {} })],
    ["todo items", "items", [{ text: "inspect", completed: true }], () => ({ id: "item_todo", type: "todo_list" })],
    ["todo text", "text", "inspect", () => ({ id: "item_todo", type: "todo_list", items: [{ completed: true }] })],
    ["todo completed", "completed", true, () => ({ id: "item_todo", type: "todo_list", items: [{ text: "inspect" }] })],
    ["diagnostic message", "message", "Skill descriptions were shortened to fit the skills context budget", () => ({ id: "item_error", type: "error" })]
  ] as const)("rejects inherited required %s", async (_label, property, inheritedValue, makeItem) => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, property);
    Object.defineProperty(Object.prototype, property, { configurable: true, value: inheritedValue, writable: true });
    try {
      const stdout = [
        JSON.stringify({ type: "item.completed", item: makeItem() }),
        '{"type":"item.completed","item":{"id":"item_final","type":"agent_message","text":"sensitive-answer"}}',
        validTurnCompleted
      ].join("\n");
      const result = await harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      });
      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
      expect(JSON.stringify(result)).not.toMatch(/sensitive-inherited|sensitive-answer/);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, property);
      else Object.defineProperty(Object.prototype, property, previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, property)).toEqual(previous);
  });

  it.each([
    ["query", { type: "search" }, 42],
    ["queries", { type: "search" }, ["query", 42]],
    ["url", { type: "open_page" }, 42],
    ["pattern", { type: "find_in_page", url: "https://example.com" }, 42]
  ] as const)("ignores inherited optional web-action %s while restoring its descriptor", async (property, action, inheritedValue) => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, property);
    Object.defineProperty(Object.prototype, property, { configurable: true, value: inheritedValue, writable: true });
    try {
      const stdout = [
        JSON.stringify({ type: "item.completed", item: { id: "item_search", type: "web_search", query: "query", action } }),
        '{"type":"item.completed","item":{"id":"item_final","type":"agent_message","text":"answer"}}',
        validTurnCompleted
      ].join("\n");
      await expect(harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      })).resolves.toMatchObject({ state: "completed", output: "answer" });
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, property);
      else Object.defineProperty(Object.prototype, property, previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, property)).toEqual(previous);
  });

  it.each([
    ["event type", "type", "item.completed", { item: { id: "item_agent", type: "agent_message", text: "answer" } }],
    ["completed item", "item", { id: "item_agent", type: "agent_message", text: "answer" }, { type: "item.completed" }]
  ] as const)("rejects an inherited required %s envelope field", async (_label, property, inheritedValue, event) => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, property);
    Object.defineProperty(Object.prototype, property, { configurable: true, value: inheritedValue, writable: true });
    try {
      const stdout = [JSON.stringify(event), validTurnCompleted].join("\n");
      const result = await harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      });
      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
      expect(JSON.stringify(result)).not.toContain("answer");
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, property);
      else Object.defineProperty(Object.prototype, property, previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, property)).toEqual(previous);
  });

  it.each([
    ["an agent message with an own error", { agent: { error: { message: "sensitive-agent-error" } }, turn: {} }],
    ["an agent message with an own failed status", { agent: { status: "failed" }, turn: {} }],
    ["a completed turn with an own error", { agent: {}, turn: { error: { message: "sensitive-turn-error" } } }],
    ["a completed turn with an own failed status", { agent: {}, turn: { status: "failed" } }]
  ])("rejects %s as contradictory success evidence without retaining payloads", async (_label, additions) => {
    const stdout = [
      JSON.stringify({
        type: "item.completed",
        item: { id: "item_message", type: "agent_message", text: "sensitive-answer", ...additions.agent }
      }),
      JSON.stringify({ type: "turn.completed", usage: {}, ...additions.turn })
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "failed", diagnostics: "openai-stream-unsafe", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-agent-error|sensitive-turn-error|sensitive-answer/);
  });

  it.each([
    ["an own error", { error: { message: "sensitive-event-error" } }],
    ["an own failed status", { status: "failed" }]
  ])("rejects item.completed with %s without retaining the event or answer payload", async (_label, additions) => {
    const stdout = [
      JSON.stringify({
        type: "item.completed",
        item: { id: "item_message", type: "agent_message", text: "sensitive-answer" },
        ...additions
      }),
      '{"type":"turn.completed","usage":{}}'
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "failed", diagnostics: "openai-stream-unsafe", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-event-error|sensitive-answer/);
  });

  it.each([
    ["a malformed agent item", { id: "item_message", type: "agent_message", error: { message: "nested-secret" } }],
    ["an incoherent MCP arm", { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: null, error: { message: "nested-secret" }, status: "completed" }]
  ])("preserves invalid nested-shape precedence over an unsafe item.completed envelope for %s", async (_label, item) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item, error: { message: "event-secret" } }),
      '{"type":"item.completed","item":{"id":"item_valid","type":"agent_message","text":"sensitive-answer"}}',
      '{"type":"turn.completed","usage":{}}'
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/nested-secret|event-secret|sensitive-answer/);
  });

  it.each([
    ["reasoning", { id: "item_reasoning", type: "reasoning", text: "summary", error: null }],
    ["successful command", { id: "item_command", type: "command_execution", command: "pwd", aggregated_output: "C:/repo", exit_code: 0, status: "completed", error: null }],
    ["successful file change", { id: "item_file", type: "file_change", changes: [{ path: "README.md", kind: "update" }], status: "completed", error: null }],
    ["successful collaboration call", { id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: {}, status: "completed", error: null }],
    ["web search", { id: "item_search", type: "web_search", query: "query", action: { type: "other" }, error: null }],
    ["todo list", { id: "item_todo", type: "todo_list", items: [{ text: "inspect", completed: true }], error: null }]
  ])("rejects an own error field on a recognized %s success item", async (_label, item) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      '{"type":"turn.completed","usage":{}}'
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "failed", diagnostics: "openai-stream-unsafe", recovery: ["retry"] });
  });

  it.each([
    ["reasoning", { id: "item_reasoning", type: "reasoning", text: "summary", status: "failed" }],
    ["web search", { id: "item_search", type: "web_search", query: "query", action: { type: "other" }, status: "failed" }],
    ["todo list", { id: "item_todo", type: "todo_list", items: [{ text: "inspect", completed: true }], status: "failed" }]
  ])("rejects an impossible own failed status on a recognized %s item", async (_label, item) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      '{"type":"turn.completed","usage":{}}'
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "failed", diagnostics: "openai-stream-unsafe", recovery: ["retry"] });
  });

  it.each([
    ["error", { message: "inherited-error-must-not-control-the-wire" }],
    ["status", "failed"]
  ] as const)("ignores inherited %s evidence on recognized success records", async (property, value) => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, property);
    Object.defineProperty(Object.prototype, property, { configurable: true, value, writable: true });
    try {
      const stdout = `{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n${validTurnCompleted}`;
      await expect(harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      })).resolves.toMatchObject({ state: "completed", output: "answer" });
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, property);
      else Object.defineProperty(Object.prototype, property, previous);
    }
  });

  it("preserves harmless own metadata on agent-message and completed-turn success records", async () => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item: { id: "item_message", type: "agent_message", text: "answer", status: "completed", metadata: { sequence: 1 } }, status: "completed", metadata: { sequence: 2 } }),
      JSON.stringify({ type: "turn.completed", usage: codexUsage, status: "completed", metadata: { sequence: 3 } })
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it("preserves documented failed terminal states on command, file, MCP, and collaboration progress items", async () => {
    const completedItems = [
      { id: "item_command", type: "command_execution", command: "missing", aggregated_output: "", exit_code: 1, status: "failed" },
      { id: "item_file", type: "file_change", changes: [{ path: "README.md", kind: "update" }], status: "failed" },
      { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: null, error: { message: "unavailable" }, status: "failed" },
      { id: "item_collab", type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: {}, status: "failed" },
      { id: "item_message", type: "agent_message", text: "answer" }
    ];
    const stdout = [
      ...completedItems.map(item => JSON.stringify({ type: "item.completed", item })),
      validTurnCompleted
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it("preserves invalid-shape precedence when a recognized item also owns failure evidence", async () => {
    const stdout = [
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","error":{"message":"sensitive-error"}}}',
      '{"type":"item.completed","item":{"id":"item_valid","type":"agent_message","text":"sensitive-answer"}}',
      '{"type":"turn.completed","usage":{}}'
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-error|sensitive-answer/);
  });

  it("preserves unsafe precedence over ordering and observed-model evidence", async () => {
    const stdout = [
      '{"type":"item.completed","item":{"id":"item_first","type":"agent_message","text":"first","error":{"message":"sensitive-error"}}}',
      '{"type":"item.completed","item":{"id":"item_second","type":"agent_message","text":"sensitive-answer"}}',
      '{"type":"turn.completed","model":"gpt-substitute","usage":{}}'
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "failed", diagnostics: "openai-stream-unsafe", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-error|sensitive-answer|gpt-substitute/);
  });

  it.each([
    ["a missing item", '{"type":"item.completed"}'],
    ["a null item", '{"type":"item.completed","item":null}'],
    ["a primitive item", '{"type":"item.completed","item":"sensitive-primitive-item"}'],
    ["an array item", '{"type":"item.completed","item":[{"type":"agent_message","text":"sensitive-array-item"}]}'],
    ["an unknown item", '{"type":"item.completed","item":{"id":"item_bad","type":"future_item","text":"sensitive-unknown-item"}}'],
    ["an agent message without text", '{"type":"item.completed","item":{"id":"item_bad","type":"agent_message"}}'],
    ["an agent message with a null wire id", '{"type":"item.completed","item":{"id":null,"type":"agent_message","text":"sensitive-null-id"}}'],
    ["reasoning without text", '{"type":"item.completed","item":{"id":"item_bad","type":"reasoning"}}'],
    ["a command without terminal status", '{"type":"item.completed","item":{"id":"item_bad","type":"command_execution","command":"pwd","aggregated_output":"C:/repo"}}'],
    ["a command without its direct-wire exit code field", '{"type":"item.completed","item":{"id":"item_bad","type":"command_execution","command":"pwd","aggregated_output":"C:/repo","status":"completed"}}'],
    ["a file change with an invalid change", '{"type":"item.completed","item":{"id":"item_bad","type":"file_change","changes":[{"path":"README.md","kind":"replace"}],"status":"completed"}}'],
    ["an MCP call without arguments", '{"type":"item.completed","item":{"id":"item_bad","type":"mcp_tool_call","server":"repo","tool":"read","status":"completed"}}'],
    ["an MCP call without its direct-wire result field", '{"type":"item.completed","item":{"id":"item_bad","type":"mcp_tool_call","server":"repo","tool":"read","arguments":{},"error":null,"status":"completed"}}'],
    ["an MCP call without its direct-wire error field", '{"type":"item.completed","item":{"id":"item_bad","type":"mcp_tool_call","server":"repo","tool":"read","arguments":{},"result":{"content":[],"structured_content":null},"status":"completed"}}'],
    ["a web search without a query", '{"type":"item.completed","item":{"id":"item_bad","type":"web_search","action":{"type":"other"}}}'],
    ["a todo list with an invalid entry", '{"type":"item.completed","item":{"id":"item_bad","type":"todo_list","items":[{"text":"inspect","completed":"yes"}]}}'],
    ["an error item without a message", '{"type":"item.completed","item":{"id":"item_bad","type":"error"}}']
  ])("rejects %s even when a valid message and completed turn follow", async (_label, malformedItem) => {
    const stdout = [
      malformedItem,
      '{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}',
      validTurnCompleted
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-primitive-item|sensitive-array-item|sensitive-unknown-item|sensitive-null-id|answer/);
  });

  it("accepts documented completed progress item shapes before the agent message", async () => {
    const completedItems = [
      { id: "item_reasoning", type: "reasoning", text: "summary" },
      { id: "item_command", type: "command_execution", command: "pwd", aggregated_output: "C:/repo", exit_code: 0, status: "completed" },
      { id: "item_file", type: "file_change", changes: [{ path: "README.md", kind: "update" }], status: "completed" },
      { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: { content: [], structured_content: null }, error: null, status: "completed" },
      { id: "item_search", type: "web_search", query: "documented query", action: { type: "search", query: "documented query" } },
      { id: "item_todo", type: "todo_list", items: [{ text: "inspect", completed: true }] },
      { id: "item_message", type: "agent_message", text: "answer" }
    ];
    const stdout = [
      ...completedItems.map(item => JSON.stringify({ type: "item.completed", item })),
      validTurnCompleted
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each([
    ["reasoning", { type: "reasoning", text: "summary" }],
    ["command execution", { type: "command_execution", command: "pwd", aggregated_output: "C:/repo", exit_code: 0, status: "completed" }],
    ["file change", { type: "file_change", changes: [{ path: "README.md", kind: "update" }], status: "completed" }],
    ["MCP call", { type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: { content: [], structured_content: null }, error: null, status: "completed" }],
    ["collaboration call", { type: "collab_tool_call", tool: "wait", sender_thread_id: "thread_0", receiver_thread_ids: ["thread_1"], prompt: null, agents_states: {}, status: "completed" }],
    ["web search", { type: "web_search", query: "query", action: { type: "other" } }],
    ["todo list", { type: "todo_list", items: [{ text: "inspect", completed: true }] }],
    ["error", { type: "error", message: "Skill descriptions were shortened to fit the skills context budget" }]
  ])("rejects a %s item without its required wire id", async (_label, item) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      '{"type":"turn.completed"}'
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/answer|summary|documented query|thread_1/);
  });

  it("retains the repository's legacy id-less agent-message compatibility only", async () => {
    const stdout = `{"type":"item.completed","item":{"type":"agent_message","text":"legacy answer"}}\n${validTurnCompleted}`;
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "legacy answer" });
  });

  it.each([
    ["minimum", -2_147_483_648],
    ["maximum", 2_147_483_647]
  ] as const)("accepts the inclusive signed-i32 %s command exit code", async (_label, exit_code) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item: { id: "item_command", type: "command_execution", command: "probe", aggregated_output: "", exit_code, status: "failed" } }),
      '{"type":"item.completed","item":{"id":"item_final","type":"agent_message","text":"answer"}}',
      validTurnCompleted
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each([
    ["below signed-i32", -2_147_483_649],
    ["above signed-i32", 2_147_483_648],
    ["unsafe integer", Number.MAX_SAFE_INTEGER],
    ["fractional", 0.5],
    ["non-finite", "1e400"]
  ] as const)("rejects a %s command exit code without retaining progress or answer payloads", async (_label, exitCode) => {
    const command = { id: "item_command", type: "command_execution", command: "sensitive-command", aggregated_output: "sensitive-output", exit_code: typeof exitCode === "string" ? 0 : exitCode, status: "failed" };
    const serializedCommand = JSON.stringify(command);
    const encodedCommand = typeof exitCode === "string"
      ? serializedCommand.replace('"exit_code":0', `"exit_code":${exitCode}`)
      : serializedCommand;
    const stdout = [
      `{"type":"item.completed","item":${encodedCommand}}`,
      '{"type":"item.completed","item":{"id":"item_final","type":"agent_message","text":"sensitive-answer"}}',
      validTurnCompleted
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-command|sensitive-output|sensitive-answer/);
  });

  it.each([
    ["a command with a null exit code", { id: "item_command", type: "command_execution", command: "missing executable", aggregated_output: "", exit_code: null, status: "failed" }],
    ["a failed MCP call", { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, result: null, error: { message: "unavailable" }, status: "failed" }]
  ])("accepts the direct-wire optional encoding for %s", async (_label, item) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      validTurnCompleted
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each([
    ["a completed result", { result: { content: [], structured_content: null }, error: null, status: "completed" }],
    ["a failed MCP-level result", { result: { content: [{ type: "text", text: "tool error" }], structured_content: null }, error: null, status: "failed" }],
    ["a failed transport", { result: null, error: { message: "unavailable" }, status: "failed" }]
  ])("accepts the producer-shaped MCP arm for %s as recoverable progress", async (_label, arm) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item: { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, ...arm } }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      validTurnCompleted
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each([
    ["missing result content", { result: { structured_content: null }, error: null, status: "completed" }],
    ["null result content", { result: { content: null, structured_content: null }, error: null, status: "completed" }],
    ["primitive result content", { result: { content: "sensitive-content", structured_content: null }, error: null, status: "completed" }],
    ["object result content", { result: { content: { type: "text" }, structured_content: null }, error: null, status: "completed" }],
    ["missing transport message", { result: null, error: {}, status: "failed" }],
    ["null transport message", { result: null, error: { message: null }, status: "failed" }],
    ["non-string transport message", { result: null, error: { message: 42 }, status: "failed" }]
  ])("rejects an MCP producer arm with %s without retaining nested or answer payloads", async (_label, arm) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item: { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, ...arm } }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"sensitive-answer"}}',
      validTurnCompleted
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-content|sensitive-answer/);
  });

  it.each([
    ["content", { result: { structured_content: null }, error: null, status: "completed" }, []],
    ["message", { result: null, error: {}, status: "failed" }, "sensitive-inherited-message"]
  ] as const)("rejects an MCP producer arm whose nested %s field is inherited and restores its descriptor", async (property, arm, inheritedValue) => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, property);
    Object.defineProperty(Object.prototype, property, { configurable: true, value: inheritedValue, writable: true });
    try {
      const stdout = [
        JSON.stringify({ type: "item.completed", item: { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, ...arm } }),
        '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"sensitive-answer"}}',
        validTurnCompleted
      ].join("\n");
      const result = await harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      });
      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
      expect(JSON.stringify(result)).not.toMatch(/sensitive-inherited-message|sensitive-answer/);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, property);
      else Object.defineProperty(Object.prototype, property, previous);
    }
    expect(Object.getOwnPropertyDescriptor(Object.prototype, property)).toEqual(previous);
  });

  it.each([
    ["completed", { result: { content: [], structured_content: null }, error: null }],
    ["failed", { result: null, error: { message: "sensitive-inherited-status-error" } }]
  ] as const)("rejects a status-less MCP record when %s is inherited", async (status, arm) => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, "status");
    Object.defineProperty(Object.prototype, "status", { configurable: true, value: status, writable: true });
    try {
      const stdout = [
        JSON.stringify({ type: "item.completed", item: { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, ...arm } }),
        '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"sensitive-answer"}}',
        '{"type":"turn.completed","usage":{}}'
      ].join("\n");
      const result = await harness([ok(stdout)]).adapter.invoke({
        role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
      });
      expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
      expect(JSON.stringify(result)).not.toMatch(/sensitive-inherited-status-error|sensitive-answer/);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(Object.prototype, "status");
      else Object.defineProperty(Object.prototype, "status", previous);
    }
  });

  it.each([
    ["completed with a transport error", { result: null, error: { message: "sensitive-mcp-error" }, status: "completed" }],
    ["completed with both result and error", { result: { content: [], structured_content: null }, error: { message: "sensitive-mcp-error" }, status: "completed" }],
    ["completed without a result", { result: null, error: null, status: "completed" }],
    ["failed with both result and error", { result: { content: [], structured_content: null }, error: { message: "sensitive-mcp-error" }, status: "failed" }],
    ["failed without either arm", { result: null, error: null, status: "failed" }]
  ])("rejects an MCP item that is %s without retaining tool or answer payloads", async (_label, arm) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item: { id: "item_mcp", type: "mcp_tool_call", server: "repo", tool: "read", arguments: {}, ...arm } }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"sensitive-answer"}}',
      '{"type":"turn.completed","usage":{}}'
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/sensitive-mcp-error|sensitive-answer/);
  });

  it.each([
    ["a missing action", undefined],
    ["a null action", null],
    ["a primitive action", "search"],
    ["an array action", [{ type: "search" }]],
    ["an unknown action", { type: "browse" }],
    ["a search action with a non-string query", { type: "search", query: 42 }],
    ["a search action with malformed queries", { type: "search", queries: ["query", 42] }],
    ["an open-page action with a non-string URL", { type: "open_page", url: 42 }],
    ["a find-in-page action with a non-string pattern", { type: "find_in_page", url: "https://example.com", pattern: 42 }]
  ])("rejects a web search containing %s even when a valid message follows", async (_label, action) => {
    const item: Record<string, unknown> = { id: "item_search", type: "web_search", query: "query" };
    if (action !== undefined) item.action = action;
    const stdout = [
      JSON.stringify({ type: "item.completed", item }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      '{"type":"turn.completed"}'
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/answer|browse|example\.com/);
  });

  it.each([
    ["search by query", { type: "search", query: "query" }],
    ["search by queries", { type: "search", queries: ["query one", "query two"] }],
    ["open page", { type: "open_page", url: "https://example.com" }],
    ["find in page", { type: "find_in_page", url: "https://example.com", pattern: "needle" }],
    ["other", { type: "other" }]
  ])("accepts a documented web-search action for %s", async (_label, action) => {
    const stdout = [
      JSON.stringify({ type: "item.completed", item: { id: "item_search", type: "web_search", query: "query", action } }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      validTurnCompleted
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each([
    ["spawn_agent", "delegate", { thread_1: { status: "pending_init", message: null } }, "completed"],
    ["send_input", "follow up", { thread_1: { status: "running", message: null } }, "completed"],
    ["wait", null, {
      thread_1: { status: "completed", message: "done" },
      thread_2: { status: "interrupted", message: null },
      thread_3: { status: "errored", message: "failed" },
      thread_4: { status: "not_found", message: null }
    }, "completed"],
    ["close_agent", null, { thread_1: { status: "shutdown", message: null } }, "failed"]
  ])("accepts a shape-valid %s collaboration item", async (tool, prompt, agents_states, status) => {
    const collabItem = {
      id: `item_${tool}`,
      type: "collab_tool_call",
      tool,
      sender_thread_id: "thread_0",
      receiver_thread_ids: ["thread_1"],
      prompt,
      agents_states,
      status
    };
    const stdout = [
      JSON.stringify({ type: "item.completed", item: collabItem }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      validTurnCompleted
    ].join("\n");
    await expect(harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each([
    ["a missing tool", { tool: undefined }],
    ["an unknown tool", { tool: "broadcast" }],
    ["a missing sender", { sender_thread_id: undefined }],
    ["a non-string sender", { sender_thread_id: 42 }],
    ["missing receivers", { receiver_thread_ids: undefined }],
    ["malformed receivers", { receiver_thread_ids: ["thread_1", 42] }],
    ["a missing prompt", { prompt: undefined }],
    ["a primitive prompt", { prompt: 42 }],
    ["missing agent states", { agents_states: undefined }],
    ["array agent states", { agents_states: [] }],
    ["a missing agent status", { agents_states: { thread_1: { message: null } } }],
    ["an unknown agent status", { agents_states: { thread_1: { status: "lost", message: null } } }],
    ["a missing agent message field", { agents_states: { thread_1: { status: "running" } } }],
    ["a malformed agent message", { agents_states: { thread_1: { status: "running", message: 42 } } }],
    ["a missing item status", { status: undefined }],
    ["a nonterminal item status", { status: "in_progress" }],
    ["an unknown item status", { status: "done" }]
  ])("rejects a collaboration item containing %s", async (_label, override) => {
    const collabItem = Object.fromEntries(Object.entries({
      id: "item_collab",
      type: "collab_tool_call",
      tool: "wait",
      sender_thread_id: "thread_0",
      receiver_thread_ids: ["thread_1"],
      prompt: null,
      agents_states: { thread_1: { status: "completed", message: null } },
      status: "completed",
      ...override
    }).filter(([, value]) => value !== undefined));
    const stdout = [
      JSON.stringify({ type: "item.completed", item: collabItem }),
      '{"type":"item.completed","item":{"id":"item_message","type":"agent_message","text":"answer"}}',
      '{"type":"turn.completed"}'
    ].join("\n");
    const result = await harness([ok(stdout)]).adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    });
    expect(result).toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-event", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/answer|broadcast|thread_1|failed/);
  });

  it("detects version then safe auth and redacts identity-shaped fields", async () => {
    const h = harness([ok("codex-cli 2.4.6"), ok("Logged in as person@example.com\nOrganization: secret")]);
    const status = await h.adapter.detect({ cwd: "C:/repo", runProcess: h.run });
    expect(h.requests.map(r => r.args)).toEqual([["--version"], ["login", "status"]]);
    expect(status).toEqual({ provider: "openai", installed: true, auth: "authenticated", version: "2.4.6", recovery: [] });
    expect(JSON.stringify(status)).not.toMatch(/example\.com|organization|secret/i);
  });

  it("recognizes the current Codex login status written to stderr", async () => {
    const h = harness([ok("codex-cli 0.147.0"), { ...ok(), stderr: "Logged in using ChatGPT" }]);
    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run }))
      .resolves.toMatchObject({ installed: true, auth: "authenticated", recovery: [] });
  });

  it("uses read-only for an Architect analysis and workspace-write only for an Architect execution", async () => {
    const h = harness([ok('{"type":"item.completed","item":{"type":"agent_message","text":"audit result"}}\n{"type":"turn.completed","model":"gpt-explicit"}'), ok('{"type":"item.completed","item":{"type":"agent_message","text":"design result"}}\n{"type":"turn.completed","model":"gpt-explicit"}')]);
    await h.adapter.invoke({ role: "architect", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 500, readOnly: true });
    await h.adapter.invoke({ role: "architect", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "design", timeoutMs: 600, readOnly: false });
    expect(h.requests[0]).toMatchObject({ command: "codex", args: ["exec", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "--model", "gpt-explicit", "--sandbox", "read-only", "--json", "-"], input: "audit" });
    expect(h.requests[1]).toMatchObject({ command: "codex", args: ["exec", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "--model", "gpt-explicit", "--sandbox", "workspace-write", "--json", "-"], input: "design" });
    expect(h.requests.flatMap(r => r.args)).not.toContain("fallback");
  });

  it("uses Codex's schema and final-message receipt while allowing progress messages", async () => withTempDirectory(async cwd => {
    const outputSchema = '{"type":"object","required":["role"]}';
    const finalOutput = '{"role":"auditor"}';
    let schemaPath: string | undefined;
    let receiptPath: string | undefined;
    const requests: ProcessRequest[] = [];
    const run: ProviderProcessRunner = async request => {
      requests.push(request);
      const schemaIndex = request.args.indexOf("--output-schema");
      const receiptIndex = request.args.indexOf("--output-last-message");
      schemaPath = schemaIndex < 0 ? undefined : request.args[schemaIndex + 1];
      receiptPath = receiptIndex < 0 ? undefined : request.args[receiptIndex + 1];
      expect(await readFile(schemaPath ?? "", "utf8")).toBe(outputSchema);
      await writeFile(receiptPath ?? "", finalOutput, "utf8");
      return ok([
        '{"type":"item.completed","item":{"type":"agent_message","text":"progress"}}',
        JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: finalOutput } }),
        JSON.stringify({ type: "turn.completed", model: "gpt-explicit", usage: codexUsage })
      ].join("\n"));
    };
    const invocation = {
      role: "auditor",
      modelId: "gpt-explicit",
      cwd,
      prompt: "audit",
      timeoutMs: 100,
      readOnly: true,
      outputSchema
    } as ProviderInvocation & { outputSchema: string };

    await expect(createOpenAIAdapter(run).invoke(invocation)).resolves.toMatchObject({
      state: "completed",
      output: finalOutput,
      observedModelId: "gpt-explicit"
    });
    expect(requests[0]?.args).toEqual([
      "exec",
      "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
      "--output-schema", expect.stringMatching(/three-aimigos-codex-schema-[0-9a-f-]+\.json$/i),
      "--output-last-message", expect.stringMatching(/three-aimigos-codex-response-[0-9a-f-]+\.json$/i),
      "--model", "gpt-explicit", "--sandbox", "read-only", "--json", "-"
    ]);
    await expect(readFile(schemaPath ?? "", "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(receiptPath ?? "", "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  }));

  // Regression for the live Architect failure: Codex completed the turn and wrote a valid
  // schema-shaped receipt, but a benign non-JSON warning line ahead of the JSONL made
  // codexOutput return openai-stream-invalid-json before the owned receipt could prove the
  // turn. Warning texts vary between Codex builds, so an exact-line allowlist keeps missing
  // the next variant; the proof is the receipt agreeing with the completed stream behind the
  // preamble plus a clean process exit, never the preamble text itself.
  describe("receipt precedence over a benign stdout preamble", () => {
    const outputSchema = '{"type":"object","required":["role"]}';
    const finalOutput = '{"role":"architect","result":"done"}';
    const preambleLine = "2026-08-24T16:02:11.482910Z  WARN codex_core::rollout: failed to prune stale rollout entries";
    const completedStream = [
      JSON.stringify({ type: "item.completed", item: { id: "item_final", type: "agent_message", text: finalOutput } }),
      JSON.stringify({ type: "turn.completed", model: "gpt-5.5", usage: codexUsage })
    ];
    const invocation = (cwd: string): ProviderInvocation => ({
      role: "architect", modelId: "gpt-5.5", cwd, prompt: "implement", timeoutMs: 100, readOnly: false, outputSchema
    });
    const runWith = (stdout: string, receipt: string | undefined, flags: Partial<ProcessResult> = {}): ProviderProcessRunner => async request => {
      const receiptIndex = request.args.indexOf("--output-last-message");
      const receiptPath = request.args[receiptIndex + 1];
      if (receipt !== undefined && receiptIndex >= 0 && receiptPath !== undefined) await writeFile(receiptPath, receipt, "utf8");
      return { ...ok(stdout), ...flags };
    };

    it("completes when the owned receipt agrees with the completed turn behind the preamble", async () => withTempDirectory(async cwd => {
      const run = runWith([preambleLine, ...completedStream].join("\n"), finalOutput);
      await expect(createOpenAIAdapter(run).invoke(invocation(cwd)))
        .resolves.toMatchObject({ state: "completed", output: finalOutput, observedModelId: "gpt-5.5" });
    }));

    it("rejects the preamble when a mismatched receipt disagrees with the completed turn", async () => withTempDirectory(async cwd => {
      const run = runWith([preambleLine, ...completedStream].join("\n"), '{"role":"architect","result":"forged"}');
      await expect(createOpenAIAdapter(run).invoke(invocation(cwd)))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "openai-receipt-mismatch" });
    }));

    // The live smoke after the preamble fix still reported openai-stream-invalid-json, and no
    // stdout is retained anywhere, so the remaining candidates must be distinguishable by code
    // alone: a requested receipt that was never written gets its own code, receipt disagreement
    // keeps openai-receipt-mismatch, and a non-JSON line after the stream has started keeps
    // openai-stream-invalid-json. The next authorized smoke then locates the failure exactly.
    it("names a requested receipt that was never written", async () => withTempDirectory(async cwd => {
      const run = runWith([preambleLine, ...completedStream].join("\n"), undefined);
      await expect(createOpenAIAdapter(run).invoke(invocation(cwd)))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "openai-receipt-missing" });
    }));

    it("rejects a non-JSON line after the stream has started even when the receipt agrees", async () => withTempDirectory(async cwd => {
      const stdout = [completedStream[0], preambleLine, completedStream[1]].join("\n");
      const run = runWith(stdout, finalOutput);
      await expect(createOpenAIAdapter(run).invoke(invocation(cwd)))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-json" });
    }));

    it("rejects an entirely non-JSON stdout even when the receipt agrees", async () => withTempDirectory(async cwd => {
      const run = runWith([preambleLine, "second stray line"].join("\n"), finalOutput);
      await expect(createOpenAIAdapter(run).invoke(invocation(cwd)))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-json" });
    }));

    it("keeps an ordinary nonzero exit fatal despite an agreeing receipt behind a preamble", async () => withTempDirectory(async cwd => {
      const run = runWith([preambleLine, ...completedStream].join("\n"), finalOutput, { exitCode: 1 });
      await expect(createOpenAIAdapter(run).invoke(invocation(cwd)))
        .resolves.toMatchObject({ state: "failed" });
    }));

    it("keeps a timeout fatal despite an agreeing receipt behind a preamble", async () => withTempDirectory(async cwd => {
      const run = runWith([preambleLine, ...completedStream].join("\n"), finalOutput, { exitCode: 1, timedOut: true });
      await expect(createOpenAIAdapter(run).invoke(invocation(cwd)))
        .resolves.toMatchObject({ state: "timed-out" });
    }));

    // The process-runner redacts stdout before the adapter parses it, but the receipt file is
    // read directly from disk. A final message that merely mentions redactable text therefore
    // arrived redacted on one side and raw on the other, and byte-equality reported a false
    // openai-receipt-mismatch. Both sides must pass through the same redaction before comparing.
    it("accepts a receipt whose only difference from the stream is identical redaction", async () => withTempDirectory(async cwd => {
      const rawFinal = '{"role":"architect","result":"uses Authorization: Bearer sk-test-9 for calls"}';
      const redactedFinal = redactSensitiveText(rawFinal);
      expect(redactedFinal).not.toBe(rawFinal);
      const rawStdout = [
        JSON.stringify({ type: "item.completed", item: { id: "item_final", type: "agent_message", text: rawFinal } }),
        JSON.stringify({ type: "turn.completed", model: "gpt-5.5", usage: codexUsage })
      ].join("\n");
      const run = runWith(redactSensitiveText(rawStdout), rawFinal);
      await expect(createOpenAIAdapter(run).invoke(invocation(cwd)))
        .resolves.toMatchObject({ state: "completed", output: redactedFinal });
    }));

    it.each([
      { token: "example-token-secret" },
      { user: "example-account-secret" },
      { password: "example-password-secret" }
    ])("redacts decoded final-message fields before comparing the receipt: %j", async fields => withTempDirectory(async cwd => {
      const rawFinal = JSON.stringify({ role: "architect", result: fields });
      const redactedFinal = redactSensitiveText(rawFinal);
      const rawStdout = [
        JSON.stringify({ type: "item.completed", item: { id: "item_final", type: "agent_message", text: rawFinal } }),
        JSON.stringify({ type: "turn.completed", model: "gpt-5.5", usage: codexUsage })
      ].join("\n");
      const run = runWith(redactSensitiveText(rawStdout), rawFinal);
      const result = await createOpenAIAdapter(run).invoke(invocation(cwd));
      expect(result).toMatchObject({ state: "completed", output: redactedFinal });
      expect(JSON.stringify(result)).not.toMatch(/example-(?:token|account|password)-secret/);
    }));

    it("does not extend preamble tolerance to schemaless invocations", async () => withTempDirectory(async cwd => {
      const schemaless: ProviderInvocation = { role: "auditor", modelId: "gpt-5.5", cwd, prompt: "audit", timeoutMs: 100, readOnly: true };
      const run = runWith([preambleLine, ...completedStream].join("\n"), finalOutput);
      await expect(createOpenAIAdapter(run).invoke(schemaless))
        .resolves.toMatchObject({ state: "malformed-response", diagnostics: "openai-stream-invalid-json" });
    }));
  });

  it.each([
    { timedOut: true, canceled: false },
    { timedOut: false, canceled: true }
  ])("normalizes auth operational failure as unknown with retry", async flags => {
    const h = harness([ok("2.0.0"), { ...ok(), ...flags }]);
    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({ installed: true, auth: "unknown", recovery: ["retry"] });
  });

  it.each([
    [{ ...ok(), timedOut: true }, ["retry"]],
    [{ ...ok(), canceled: true }, ["retry"]],
    [{ ...ok(), exitCode: 9 }, ["retry"]],
    [{ ...ok("Not logged in"), exitCode: 9 }, ["authenticate"]]
  ] as const)("preserves detection recovery during model validation", async (authResult, recovery) => {
    const h = harness([ok("2.0.0"), authResult]);
    await expect(h.adapter.validateModel("definitely-not-a-model", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "definitely-not-a-model", availability: "unavailable", recovery });
  });

  it.each([
    "Logged in",
    '{"authenticated":true,"email":"must-not-leak@example.com"}'
  ])("does not trust positive OpenAI auth on a nonzero exit", async stdout => {
    const h = harness([ok("2.0.0"), { ...ok(stdout), exitCode: 9 }]);
    const status = await h.adapter.detect({ cwd: "C:/repo", runProcess: h.run });
    expect(status).toMatchObject({ installed: true, auth: "unknown", recovery: ["retry"] });
    expect(JSON.stringify(status)).not.toMatch(/example\.com/);
  });

  it("returns empty discovery and unavailable validation when safe evidence fails", async () => {
    const h = harness([{ ...ok(), exitCode: 1 }]);
    await expect(h.adapter.discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    await expect(h.adapter.validateModel("gpt-explicit", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-explicit", availability: "unavailable", recovery: ["install-provider"] });
  });

  it("does not call an arbitrary ID known even with billable probes allowed", async () => {
    const h = harness([ok("2.0.0"), ok("Logged in")]);
    await expect(h.adapter.validateModel("definitely-not-a-model", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "definitely-not-a-model", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("verifies the supported model only through an explicitly approved read-only probe", async () => {
    const h = harness([ok("2.0.0"), ok("Logged in"), ok(`{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`)]);
    await expect(h.adapter.validateModel("gpt-5.5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-5.5", availability: "verified", recovery: [] });
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["login", "status"], ["exec", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "--output-last-message", expect.stringMatching(/three-aimigos-codex-probe-[0-9a-f-]+\.txt$/i), "--model", "gpt-5.5", "--sandbox", "read-only", "--json", "-"]]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(120_000);
  });

  it("verifies another documented OpenAI version with the exact selected model", async () => {
    const h = harness([ok("2.0.0"), ok("Logged in"), ok(`{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`)]);
    await expect(h.adapter.validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "verified", recovery: [] });
    expect(h.requests.at(-1)?.args).toEqual(["exec", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "--output-last-message", expect.stringMatching(/three-aimigos-codex-probe-[0-9a-f-]+\.txt$/i), "--model", "gpt-5.6-sol", "--sandbox", "read-only", "--json", "-"]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(120_000);
  });

  it("verifies a completed Codex turn after a Windows cleanup timeout only when the exact receipt agrees", async () => withTempDirectory(async cwd => {
    const completedTurn = `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`;
    let receiptPath: string | undefined;
    const run: ProviderProcessRunner = async request => {
      if (request.args[0] === "--version") return ok("0.147.0");
      if (request.args[0] === "login") return ok("Logged in using ChatGPT");
      const receiptIndex = request.args.indexOf("--output-last-message");
      receiptPath = receiptIndex < 0 ? undefined : request.args[receiptIndex + 1];
      if (receiptPath !== undefined) await writeFile(receiptPath, "OK", "utf8");
      return { ...ok(completedTurn), exitCode: 1, timedOut: true };
    };

    await expect(createOpenAIAdapter(run).validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "verified", recovery: [] });
    await expect(readFile(receiptPath ?? "", "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  }));

  it("does not verify a completed Codex turn after a timeout when its receipt is missing", async () => withTempDirectory(async cwd => {
    const completedTurn = `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`;
    const h = harness([ok("0.147.0"), ok("Logged in using ChatGPT"), { ...ok(completedTurn), exitCode: 1, timedOut: true }]);

    await expect(h.adapter.validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
  }));

  it("does not let an agreeing receipt override an ordinary nonzero Codex exit", async () => withTempDirectory(async cwd => {
    const completedTurn = `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`;
    let receiptPath: string | undefined;
    const run: ProviderProcessRunner = async request => {
      if (request.args[0] === "--version") return ok("0.147.0");
      if (request.args[0] === "login") return ok("Logged in using ChatGPT");
      const receiptIndex = request.args.indexOf("--output-last-message");
      receiptPath = receiptIndex < 0 ? undefined : request.args[receiptIndex + 1];
      if (receiptPath !== undefined) await writeFile(receiptPath, "OK", "utf8");
      return { ...ok(completedTurn), exitCode: 1 };
    };

    await expect(createOpenAIAdapter(run).validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
    await expect(readFile(receiptPath ?? "", "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  }));

  it("does not accept terminal JSONL flushed by a real child process before its ordinary nonzero exit", async () => {
    const runChild = createProcessRunner();
    const run: ProviderProcessRunner = request => {
      if (request.args[0] === "--version") return Promise.resolve(ok("codex-cli 0.147.0"));
      if (request.args[0] === "login") return Promise.resolve(ok("Logged in using ChatGPT"));
      return runChild({
        command: process.execPath,
        args: ["tests/fixtures/bin/codex-cleanup-exit.mjs"],
        cwd: process.cwd(),
        timeoutMs: 5_000
      });
    };

    await expect(createOpenAIAdapter(run).validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
  });

  it("does not verify from a receipt when the completed JSONL stream is missing", async () => withTempDirectory(async cwd => {
    let receiptPath: string | undefined;
    const requests: ProcessRequest[] = [];
    const run: ProviderProcessRunner = async request => {
      requests.push(request);
      if (request.args[0] === "--version") return ok("codex-cli 0.147.0");
      if (request.args[0] === "login") return ok("Logged in using ChatGPT");
      const receiptIndex = request.args.indexOf("--output-last-message");
      receiptPath = receiptIndex < 0 ? undefined : request.args[receiptIndex + 1];
      if (receiptPath !== undefined) await writeFile(receiptPath, "OK", "utf8");
      return { ...ok(), exitCode: 1, timedOut: true };
    };

    await expect(createOpenAIAdapter(run).validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
    expect(receiptPath).toMatch(/three-aimigos-codex-probe-[0-9a-f-]+\.txt$/i);
    await expect(readFile(receiptPath ?? "", "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect(requests.at(-1)?.timeoutMs).toBe(120_000);
  }));

  it("does not verify from a receipt when forced termination leaves incomplete JSONL", async () => withTempDirectory(async cwd => {
    const run: ProviderProcessRunner = async request => {
      if (request.args[0] === "--version") return ok("codex-cli 0.147.0");
      if (request.args[0] === "login") return ok("Logged in using ChatGPT");
      const receiptIndex = request.args.indexOf("--output-last-message");
      const receiptPath = request.args[receiptIndex + 1];
      if (receiptIndex >= 0 && receiptPath !== undefined) await writeFile(receiptPath, "OK", "utf8");
      return { ...ok('{"type":"thread.started","thread_id":"probe"}\n{"type":"turn.started"}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}'), exitCode: 1, timedOut: true };
    };

    await expect(createOpenAIAdapter(run).validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
  }));

  it.each([
    ["a canceled process", "", { canceled: true }, ["retry"]],
    ["a fatal event", '{"type":"error","message":"unavailable"}', {}, ["retry"]],
    ["malformed JSON", "{broken", {}, ["retry"]],
    ["a conflicting partial assistant response", '{"type":"thread.started","thread_id":"probe"}\n{"type":"turn.started"}\n{"type":"item.completed","item":{"type":"agent_message","text":"NOT OK"}}', {}, ["retry"]],
    ["duplicate messages", `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`, {}, ["retry"]],
    ["an observed-model mismatch", `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${JSON.stringify({ type: "turn.completed", model: "gpt-5.5", usage: codexUsage })}`, {}, ["choose-model"]]
  ] as const)("does not let an exact final-message receipt override %s", async (_label, stdout, flags, recovery) => withTempDirectory(async cwd => {
    const run: ProviderProcessRunner = async request => {
      if (request.args[0] === "--version") return ok("codex-cli 0.147.0");
      if (request.args[0] === "login") return ok("Logged in using ChatGPT");
      const receiptIndex = request.args.indexOf("--output-last-message");
      const receiptPath = request.args[receiptIndex + 1];
      if (receiptIndex >= 0 && receiptPath !== undefined) await writeFile(receiptPath, "OK", "utf8");
      return { ...ok(stdout), exitCode: 1, timedOut: true, ...flags };
    };

    await expect(createOpenAIAdapter(run).validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery });
  }));

  it.each([" OK", "OK ", "OK\r\n", "NOT OK"])('does not verify a non-exact final-message receipt: "%s"', async receipt => withTempDirectory(async cwd => {
    const run: ProviderProcessRunner = async request => {
      if (request.args[0] === "--version") return ok("codex-cli 0.147.0");
      if (request.args[0] === "login") return ok("Logged in using ChatGPT");
      const receiptIndex = request.args.indexOf("--output-last-message");
      const receiptPath = request.args[receiptIndex + 1];
      if (receiptIndex >= 0 && receiptPath !== undefined) await writeFile(receiptPath, receipt, "utf8");
      return { ...ok(), exitCode: 1, timedOut: true };
    };

    await expect(createOpenAIAdapter(run).validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
  }));

  it("does not verify when complete JSONL and the final-message receipt disagree", async () => withTempDirectory(async cwd => {
    const completedTurn = `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`;
    const run: ProviderProcessRunner = async request => {
      if (request.args[0] === "--version") return ok("codex-cli 0.147.0");
      if (request.args[0] === "login") return ok("Logged in using ChatGPT");
      const receiptIndex = request.args.indexOf("--output-last-message");
      const receiptPath = request.args[receiptIndex + 1];
      if (receiptIndex >= 0 && receiptPath !== undefined) await writeFile(receiptPath, "NOT OK", "utf8");
      return { ...ok(completedTurn), exitCode: 1, timedOut: true };
    };

    await expect(createOpenAIAdapter(run).validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
  }));

  it.each(["NOT OK", "OK extra", "\u200bOK", " OK", "OK ", "\tOK", "OK\r\n"])('does not verify a clean isolated turn whose response is not exactly OK: "%s"', async output => {
    const completedTurn = `${JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: output } })}\n${validTurnCompleted}`;
    const h = harness([ok("0.147.0"), ok("Logged in using ChatGPT"), { ...ok(completedTurn), exitCode: 1 }]);

    await expect(h.adapter.validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
  });

  it.each([
    ["malformed JSONL", '{broken', ["retry"]],
    ["an error event", '{"type":"error","message":"unavailable"}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed","usage":{}}', ["retry"]],
    ["a reroute event", '{"type":"model.rerouted"}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed","usage":{}}', ["retry"]],
    ["an incomplete turn", '{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}', ["retry"]],
    ["an observed-model mismatch", `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${JSON.stringify({ type: "turn.completed", model: "gpt-5.5", usage: codexUsage })}`, ["retry"]]
  ] as const)("does not verify %s after a nonzero isolated-probe exit", async (_label, stdout, recovery) => {
    const h = harness([ok("0.147.0"), ok("Logged in using ChatGPT"), { ...ok(stdout), exitCode: 1 }]);

    await expect(h.adapter.validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery });
  });

  it("does not verify a canceled isolated turn even when Codex emitted a clean completion", async () => {
    const completedTurn = `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`;
    const h = harness([ok("0.147.0"), ok("Logged in using ChatGPT"), { ...ok(completedTurn), exitCode: 1, canceled: true }]);

    await expect(h.adapter.validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
  });

  it.each([
    ["a JSON primitive", 'true\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed","usage":{}}', { exitCode: 1, timedOut: true, canceled: false }, "timed-out"],
    ["a JSON array", '[]\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed","usage":{}}', { exitCode: 1, timedOut: true, canceled: false }, "timed-out"],
    ["a typeless JSON object", '{}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed","usage":{}}', { exitCode: 1, timedOut: true, canceled: false }, "timed-out"],
    ["an empty event type", '{"type":""}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed","usage":{}}', { exitCode: 1, timedOut: true, canceled: false }, "timed-out"],
    ["malformed JSON", '{broken\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed","usage":{}}', { exitCode: 1, timedOut: true, canceled: false }, "timed-out"],
    ["a provider error", '{"type":"error","message":"unavailable"}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed","usage":{}}', { exitCode: 1, timedOut: true, canceled: false }, "timed-out"],
    ["a canceled process", `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`, { exitCode: 1, timedOut: true, canceled: true }, "canceled"],
    ["an incomplete turn", '{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}', { exitCode: 1, timedOut: true, canceled: false }, "timed-out"],
    ["an ordinary nonzero exit", `{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n${validTurnCompleted}`, { exitCode: 1, timedOut: false, canceled: false }, "failed"]
  ] as const)("does not accept %s as a completed lingering Codex process", async (_label, stdout, flags, expectedState) => {
    const h = harness([{ ...ok(stdout), ...flags }]);

    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-5.6-sol", cwd: "C:/repo", prompt: "Reply with exactly OK.", timeoutMs: 60_000, readOnly: true }))
      .resolves.toMatchObject({ provider: "openai", role: "auditor", modelId: "gpt-5.6-sol", state: expectedState, recovery: ["retry"] });
  });

  it("does not complete a failed OpenAI turn after an agent message", async () => {
    const h = harness([ok('{"type":"item.completed","item":{"type":"agent_message","text":"must not escape"}}\n{"type":"turn.failed","error":{"message":"private"}}')]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result).toMatchObject({ provider: "openai", role: "auditor", modelId: "gpt-explicit", state: "failed", diagnostics: "openai-stream-unsafe", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/escape|private/);
  });

  it("does not complete a truncated OpenAI stream without turn.completed", async () => {
    const h = harness([ok('{"type":"item.completed","item":{"type":"agent_message","text":"partial"}}')]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ provider: "openai", role: "auditor", modelId: "gpt-explicit", state: "malformed-response", diagnostics: "openai-stream-terminal-missing", recovery: ["retry"] });
  });

  it.each([
    '{"type":"turn.completed"}\n{"type":"item.completed","item":{"type":"agent_message","text":"late"}}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n{"type":"turn.completed"}\n{"type":"turn.completed"}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n{"type":"turn.completed"}\n{"type":"turn.failed"}'
  ])("rejects invalid OpenAI terminal ordering", async stdout => {
    const h = harness([ok(stdout)]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result.state).not.toBe("completed");
  });

  it("rejects duplicate OpenAI agent messages", async () => {
    const h = harness([ok('{"type":"item.completed","item":{"type":"agent_message","text":"first"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"second"}}\n{"type":"turn.completed"}')]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response" });
  });

  it("rejects every event after the terminal event", async () => {
    const h = harness([ok('{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n{"type":"turn.completed"}\n{"type":"thread.updated"}')]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response" });
  });

  it.each([
    '{"type":"error","message":"fallback used"}\n{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n{"type":"turn.completed"}',
    '{"type":"item.completed","item":{"id":"item_error","type":"error","message":"rerouted"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n{"type":"turn.completed"}',
    '{"type":"item.started","item":{"type":"error","message":"fallback"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n{"type":"turn.completed"}'
  ])("fails an OpenAI stream containing any error or reroute signal", async stdout => {
    const h = harness([ok(stdout)]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ provider: "openai", role: "auditor", modelId: "gpt-explicit", state: "failed", diagnostics: "openai-stream-unsafe", recovery: ["retry"] });
  });

  // Verbatim diagnostic shapes captured from live `codex exec` probes against codex-cli
  // 0.147.0. Codex reports these non-fatal notices as completed error items even though the
  // turn exits successfully and writes the expected final-message receipt.
  const realNonFatalDiagnosticStream = [
    '{"type":"thread.started","thread_id":"01999b3c-probe"}',
    '{"type":"item.completed","item":{"id":"item_0","type":"error","message":"`[features].codex_hooks` is deprecated. Use `[features].hooks` instead. (Enable it with `--enable hooks` or `[features].hooks` in config.toml. See https://developers.openai.com/codex/config-basic#feature-flags for details.)"}}',
    '{"type":"item.completed","item":{"id":"item_1","type":"error","message":"clamping SessionEnd hook timeout to 3s in C:\\\\Users\\\\example\\\\.codex\\\\plugins\\\\hooks.json"}}',
    '{"type":"turn.started"}',
    '{"type":"item.completed","item":{"id":"item_2","type":"error","message":"Skill descriptions were shortened to fit the skills context budget. Codex can still see every skill, but some descriptions are shorter. Disable unused skills or plugins to leave more room for the rest."}}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}',
    '{"type":"turn.completed","usage":{"input_tokens":19374,"cached_input_tokens":11008,"cache_write_input_tokens":0,"output_tokens":5,"reasoning_output_tokens":0}}'
  ].join("\n");

  it("completes a turn containing non-fatal Codex diagnostic items", async () => {
    const h = harness([ok(realNonFatalDiagnosticStream)]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-5.6-sol", cwd: "C:/repo", prompt: "Reply with exactly OK.", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "OK" });
  });

  it("verifies model access when Codex reports a non-fatal diagnostic item", async () => withTempDirectory(async cwd => {
    const h = harness([ok("codex-cli 0.147.0"), { ...ok(), stderr: "Logged in using ChatGPT" }, ok(realNonFatalDiagnosticStream)]);
    const originalRun = h.run;
    const run: ProviderProcessRunner = async request => {
      const index = request.args.indexOf("--output-last-message");
      const receiptPath = request.args[index + 1];
      if (index >= 0 && receiptPath !== undefined) await writeFile(receiptPath, "OK", "utf8");
      return originalRun(request);
    };
    const adapter = createOpenAIAdapter(run);
    await expect(adapter.validateModel("gpt-5.6-sol", { allowBillableProbe: true, context: { cwd, runProcess: run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "verified", recovery: [] });
  }));

  it.each([
    ["a rerouted error item", '{"type":"item.completed","item":{"id":"item_error","type":"error","message":"request was rerouted"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed"}'],
    ["a model-switch item type", '{"type":"item.completed","item":{"type":"model_switch"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed"}'],
    ["a model substitution message", '{"type":"item.completed","item":{"id":"item_error","type":"error","message":"requested gpt-5.6-sol is unavailable; using another model"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed"}'],
    ["an unrelated completed error item", '{"type":"item.completed","item":{"id":"item_error","type":"error","message":"tool execution failed"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"OK"}}\n{"type":"turn.completed"}'],
    ["a failed turn alongside the diagnostic", `${realNonFatalDiagnosticStream}\n{"type":"turn.failed"}`]
  ])("still fails closed on %s", async (_label, stdout) => {
    const h = harness([ok(stdout)]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-5.6-sol", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "failed" });
  });

  it.each([
    "response.rerouted",
    "model.fallback",
    "model-switch",
    "turn.failure"
  ])("fails closed on unsafe OpenAI event type %s", async type => {
    const h = harness([ok(`${JSON.stringify({ type })}\n{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n{"type":"turn.completed"}`)]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "failed" });
  });

  it.each([
    "turn.cancelled",
    "turn.canceled"
  ])("fails closed on OpenAI cancellation terminal %s", async type => {
    const h = harness([ok(`${JSON.stringify({ type })}\n{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n{"type":"turn.completed"}`)]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ provider: "openai", role: "auditor", modelId: "gpt-explicit", state: "failed", diagnostics: "openai-stream-unsafe", recovery: ["retry"] });
  });

  it("permits normal lifecycle and progress items before a terminal event", async () => {
    const h = harness([ok(`{"type":"thread.started"}\n{"type":"turn.started"}\n{"type":"item.started","item":{"type":"reasoning"}}\n{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n${validTurnCompleted}`)]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toEqual({ provider: "openai", role: "auditor", modelId: "gpt-explicit", state: "completed", output: "answer", usage: { inputTokens: 10, cachedInputTokens: 2, outputTokens: 4, reporting: "exact" }, recovery: [] });
  });

  it("maps usage from Codex's completed turn without retaining its event payload", async () => {
    const h = harness([ok(`{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n${JSON.stringify({ type: "turn.completed", usage: { ...codexUsage, api_key: "must-not-leak" } })}`)]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result).toMatchObject({ state: "completed", usage: { inputTokens: 10, cachedInputTokens: 2, outputTokens: 4, reporting: "exact" } });
    expect(result.usage).not.toHaveProperty("totalTokens");
    expect(JSON.stringify(result)).not.toMatch(/api_key|must-not-leak/);
  });

  it("accepts the documented no-model terminal and preserves an observed substitute for orchestration to reject", async () => {
    const h = harness([
      ok(`{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n${validTurnCompleted}`),
      ok(`{"type":"item.completed","item":{"type":"agent_message","text":"answer"}}\n${JSON.stringify({ type: "turn.completed", model: "gpt-substitute", usage: codexUsage })}`)
    ]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "answer" });
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", observedModelId: "gpt-substitute" });
  });

  it("rejects whitespace OpenAI agent text and forwards a copied environment", async () => {
    const environment = { CODEX_HOME: "C:/isolated" };
    const h = harness([ok('{"type":"item.completed","item":{"type":"agent_message","text":"  "}}\n{"type":"turn.completed"}')]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true, environment }))
      .resolves.toMatchObject({ state: "malformed-response" });
    expect(h.requests[0]?.env).toEqual(environment);
    expect(h.requests[0]?.env).not.toBe(environment);
  });

  it.each([
    ["an ordinary nonzero exit", { ...ok(), exitCode: 3, stderr: "token=secret" }, "failed"],
    ["a timeout", { ...ok(), timedOut: true }, "timed-out"],
    ["a cancellation", { ...ok(), canceled: true }, "canceled"]
  ] as const)("does not attach a stream diagnostic to %s with empty stdout", async (_label, processResult, state) => {
    const h = harness([processResult]);

    await expect(h.adapter.invoke({
      role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    })).resolves.toEqual({
      provider: "openai",
      role: "auditor",
      modelId: "gpt-explicit",
      state,
      recovery: ["retry"]
    });
  });

  it.each([
    [{ ...ok(), exitCode: 3, stderr: "token=secret" }, "failed"],
    [{ ...ok(), timedOut: true }, "timed-out"],
    [{ ...ok(), canceled: true }, "canceled"],
    [ok("{broken"), "malformed-response"]
  ] as const)("normalizes process and malformed outcomes", async (processResult, state) => {
    const h = harness([processResult]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result).toMatchObject({ provider: "openai", role: "auditor", modelId: "gpt-explicit", state, recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/secret|broken/);
});

  it.each([
    [{ ...ok(), exitCode: 1, timedOut: true }, ["retry"]],
    [{ ...ok(), exitCode: 1, canceled: true }, ["retry"]],
    [{ ...ok(), exitCode: 1 }, ["install-provider"]]
  ] as const)("classifies the first Codex version probe recovery precisely", async (versionResult, recovery) => {
    const h = harness([versionResult]);
    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run }))
      .resolves.toEqual({ provider: "openai", installed: false, auth: "unknown", recovery });
    expect(h.requests.map(request => request.args)).toEqual([["--version"]]);
  });

  it.each([{ ...ok(), exitCode: 1, timedOut: true }, { ...ok(), exitCode: 1, canceled: true }])("preserves interrupted Codex version recovery during model validation", async versionResult => {
    const h = harness([versionResult]);
    await expect(h.adapter.validateModel("gpt-5.6-sol", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-5.6-sol", availability: "unavailable", recovery: ["retry"] });
  });
});
