import { describe, expect, it } from "vitest";

import { createAnthropicAdapter } from "../../src/providers/anthropic.js";
import type { ProviderInvocation, ProviderProcessRunner } from "../../src/providers/types.js";
import type { ProcessRequest, ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });

function harness(results: ProcessResult[]) {
  const requests: ProcessRequest[] = [];
  const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); };
  return { adapter: createAnthropicAdapter(run), requests, run };
}

async function withPollutedObjectPrototype<T>(properties: Record<string, unknown>, operation: () => Promise<T>): Promise<T> {
  const previous = new Map(Object.keys(properties).map(key => [key, Object.getOwnPropertyDescriptor(Object.prototype, key)] as const));
  try {
    for (const [key, value] of Object.entries(properties)) {
      Object.defineProperty(Object.prototype, key, { value, configurable: true, enumerable: false, writable: true });
    }
    return await operation();
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor === undefined) Reflect.deleteProperty(Object.prototype, key);
      else Object.defineProperty(Object.prototype, key, descriptor);
    }
  }
}

const claudeModelUsage = {
  inputTokens: 11,
  outputTokens: 1,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
  webSearchRequests: 0,
  costUSD: 0.0009,
  contextWindow: 200_000,
  maxOutputTokens: 64_000
};

// Complete literal SDKResultSuccess fixture, grounded in the installed Claude Agent SDK 0.3.220
// declaration. This intentionally does not share field lists or builders with production code.
const claudeCodeSuccessEnvelope = (result: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: "result",
  subtype: "success",
  duration_ms: 3120,
  duration_api_ms: 2860,
  is_error: false,
  num_turns: 1,
  result,
  stop_reason: "end_turn",
  total_cost_usd: 0.0009,
  usage: {
    cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 },
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    inference_geo: "us-west",
    input_tokens: 11,
    iterations: [],
    output_tokens: 1,
    output_tokens_details: { thinking_tokens: 0 },
    server_tool_use: { web_fetch_requests: 0, web_search_requests: 0 },
    service_tier: "standard",
    speed: "standard"
  },
  modelUsage: { "claude-fable-5": { ...claudeModelUsage } },
  permission_denials: [],
  uuid: "6c9d1f6e-63ec-4b2e-93a2-9d1a2fd4d1bb",
  session_id: "a0f1c8f4-0a2f-4c53-9f4c-2c0a1f7b6d31",
  ...extra
});

const claudeCodeResult = (result: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify(claudeCodeSuccessEnvelope(result, extra));

const claudeCodeResultForModel = (modelId: string, result: string, extra: Record<string, unknown> = {}): string =>
  claudeCodeResult(result, { modelUsage: { [modelId]: { ...claudeModelUsage } }, ...extra });

function recordAtPath(root: Record<string, unknown>, path: readonly string[]): Record<string, unknown> {
  let current: unknown = root;
  for (const segment of path) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) throw new Error(`Expected record at ${path.join(".")}`);
    current = (current as Record<string, unknown>)[segment];
  }
  if (current === null || typeof current !== "object" || Array.isArray(current)) throw new Error(`Expected record at ${path.join(".")}`);
  return current as Record<string, unknown>;
}

async function invokeStdout(stdout: string, modelId = "claude-fable-5", outputSchema?: string) {
  const h = harness([ok(stdout)]);
  return h.adapter.invoke({
    role: "auditor",
    modelId,
    cwd: "C:/repo",
    prompt: "audit",
    timeoutMs: 100,
    readOnly: true,
    ...(outputSchema === undefined ? {} : { outputSchema })
  });
}

async function invokeEnvelope(envelope: Record<string, unknown>, modelId = "claude-fable-5", outputSchema?: string) {
  return invokeStdout(JSON.stringify(envelope), modelId, outputSchema);
}

const invalidInvocation = (modelId = "claude-fable-5") => ({
  provider: "anthropic" as const,
  role: "auditor" as const,
  modelId,
  state: "malformed-response" as const,
  diagnostics: "provider-output-invalid" as const,
  recovery: ["retry" as const]
});

describe("Anthropic adapter", () => {
  it("detects version then auth while exposing no account fields", async () => {
    const h = harness([ok("Claude Code 1.2.3"), ok('{"loggedIn":true,"email":"person@example.com","orgId":"secret","token":"value"}')]);
    const status = await h.adapter.detect({ cwd: "C:/repo", runProcess: h.run });
    expect(h.requests.map(r => r.args)).toEqual([["--version"], ["auth", "status"]]);
    expect(status).toEqual({ provider: "anthropic", installed: true, auth: "authenticated", version: "1.2.3", recovery: [] });
    expect(JSON.stringify(status)).not.toMatch(/email|orgId|token|example\.com|secret/i);
  });

  it.each([
    ["loggedIn", true, "authenticated"],
    ["loggedIn", false, "unauthenticated"],
    ["authenticated", true, "authenticated"],
    ["authenticated", false, "unauthenticated"]
  ] as const)("uses an owned, boolean %s authentication field", async (field, value, auth) => {
    const h = harness([ok("1.0.0"), ok(JSON.stringify({ [field]: value }))]);

    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run }))
      .resolves.toMatchObject({ installed: true, auth, recovery: auth === "authenticated" ? [] : ["authenticate"] });
  });

  it.each(["loggedIn", "authenticated"] as const)("does not trust inherited %s authentication evidence", async field => {
    const h = harness([ok("1.0.0"), ok("{}")]);

    const status = await withPollutedObjectPrototype({ [field]: true }, () =>
      h.adapter.detect({ cwd: "C:/repo", runProcess: h.run }));

    expect(status).toMatchObject({ installed: true, auth: "unknown", recovery: ["authenticate"] });
  });

  it.each([
    ["loggedIn", "true"],
    ["loggedIn", 1],
    ["loggedIn", null],
    ["authenticated", "authenticated"],
    ["authenticated", 1],
    ["authenticated", null]
  ] as const)("does not certify malformed owned %s authentication evidence", async (field, value) => {
    const h = harness([ok("1.0.0"), ok(JSON.stringify({ [field]: value }))]);

    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run }))
      .resolves.toMatchObject({ installed: true, auth: "unknown", recovery: ["authenticate"] });
  });

  it("does not certify contradictory owned authentication evidence", async () => {
    const h = harness([ok("1.0.0"), ok('{"loggedIn":true,"authenticated":false}')]);

    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run }))
      .resolves.toMatchObject({ installed: true, auth: "unknown", recovery: ["authenticate"] });
  });

  it("returns no invented models and safely validates without a billable probe", async () => {
    const h = harness([ok("1.0.0"), ok('{"loggedIn":true}')]);
    await expect(h.adapter.discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    await expect(h.adapter.validateModel("definitely-not-a-model", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "definitely-not-a-model", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("verifies the supported model only through an explicitly approved read-only probe", async () => {
    const h = harness([ok("1.0.0"), ok('{"loggedIn":true}'), ok(claudeCodeResultForModel("claude-opus-4-8", "OK"))]);
    await expect(h.adapter.validateModel("claude-opus-4-8", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-opus-4-8", availability: "verified", recovery: [] });
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["auth", "status"], ["--print", "--model", "claude-opus-4-8", "--output-format", "json", "--setting-sources", "", "--strict-mcp-config", "--tools", "Read,Glob,Grep", "--permission-mode", "plan"]]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(60_000);
  });

  it("verifies another documented Claude version with the exact selected model", async () => {
    const h = harness([ok("1.0.0"), ok('{"loggedIn":true}'), ok(claudeCodeResultForModel("claude-sonnet-5", "OK"))]);
    await expect(h.adapter.validateModel("claude-sonnet-5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-sonnet-5", availability: "verified", recovery: [] });
    expect(h.requests.at(-1)?.args).toEqual(["--print", "--model", "claude-sonnet-5", "--output-format", "json", "--setting-sources", "", "--strict-mcp-config", "--tools", "Read,Glob,Grep", "--permission-mode", "plan"]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(60_000);
  });

  it("verifies the auditor from Claude Code's real result envelope, which carries no top-level model field", async () => {
    const h = harness([ok("2.1.232"), ok('{"loggedIn":true,"authMethod":"claude.ai"}'), ok(claudeCodeResult("OK"))]);
    await expect(h.adapter.validateModel("claude-fable-5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-fable-5", availability: "verified", recovery: [] });
    expect(h.requests.at(-1)?.args).toEqual(["--print", "--model", "claude-fable-5", "--output-format", "json", "--setting-sources", "", "--strict-mcp-config", "--tools", "Read,Glob,Grep", "--permission-mode", "plan"]);
  });

  it("isolates write-capable workflow invocations from host settings and MCP tools", async () => {
    const h = harness([ok(claudeCodeResult("done"))]);
    await h.adapter.invoke({ role: "architect", modelId: "claude-fable-5", cwd: "C:/repo", prompt: "implement", timeoutMs: 1234, readOnly: false });
    expect(h.requests.at(-1)?.args).toEqual([
      "--print", "--model", "claude-fable-5", "--output-format", "json",
      "--setting-sources", "", "--strict-mcp-config",
      "--tools", "Read,Glob,Grep,Edit,Write,Bash"
    ]);
  });

  it("passes the workflow response schema to Claude's structured-output surface", async () => {
    const h = harness([ok(claudeCodeResult("Structured response emitted.", {
      structured_output: { role: "architect" }
    }))]);
    const outputSchema = '{"type":"object","required":["role"]}';
    const invocation = {
      role: "architect",
      modelId: "claude-fable-5",
      cwd: "C:/repo",
      prompt: "implement",
      timeoutMs: 1234,
      readOnly: false,
      outputSchema
    } as ProviderInvocation & { outputSchema: string };

    const result = await h.adapter.invoke(invocation);

    expect(h.requests.at(-1)?.args).toEqual([
      "--print", "--model", "claude-fable-5", "--output-format", "json",
      "--json-schema", outputSchema,
      "--setting-sources", "", "--strict-mcp-config",
      "--tools", "Read,Glob,Grep,Edit,Write,Bash"
    ]);
    expect(result).toMatchObject({ state: "completed", output: '{"role":"architect"}' });
  });

  it.each([
    "type",
    "subtype",
    "duration_ms",
    "duration_api_ms",
    "is_error",
    "num_turns",
    "result",
    "stop_reason",
    "total_cost_usd",
    "usage",
    "modelUsage",
    "permission_denials",
    "uuid",
    "session_id"
  ])("rejects a success envelope missing its own required %s field", async field => {
    const envelope = claudeCodeSuccessEnvelope("answer");
    Reflect.deleteProperty(envelope, field);

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    "type",
    "subtype",
    "duration_ms",
    "duration_api_ms",
    "is_error",
    "num_turns",
    "result",
    "stop_reason",
    "total_cost_usd",
    "usage",
    "modelUsage",
    "permission_denials",
    "uuid",
    "session_id"
  ])("rejects a success envelope whose required %s field is inherited", async field => {
    const envelope = claudeCodeSuccessEnvelope("answer");
    const inherited = envelope[field];
    Reflect.deleteProperty(envelope, field);

    const result = await withPollutedObjectPrototype({ [field]: inherited }, () => invokeEnvelope(envelope));

    expect(result).toEqual(invalidInvocation());
  });

  it.each([
    { name: "usage.cache_creation", ownerPath: ["usage"], field: "cache_creation" },
    { name: "usage.cache_creation_input_tokens", ownerPath: ["usage"], field: "cache_creation_input_tokens" },
    { name: "usage.cache_read_input_tokens", ownerPath: ["usage"], field: "cache_read_input_tokens" },
    { name: "usage.inference_geo", ownerPath: ["usage"], field: "inference_geo" },
    { name: "usage.input_tokens", ownerPath: ["usage"], field: "input_tokens" },
    { name: "usage.iterations", ownerPath: ["usage"], field: "iterations" },
    { name: "usage.output_tokens", ownerPath: ["usage"], field: "output_tokens" },
    { name: "usage.output_tokens_details", ownerPath: ["usage"], field: "output_tokens_details" },
    { name: "usage.server_tool_use", ownerPath: ["usage"], field: "server_tool_use" },
    { name: "usage.service_tier", ownerPath: ["usage"], field: "service_tier" },
    { name: "usage.speed", ownerPath: ["usage"], field: "speed" },
    { name: "usage.cache_creation.ephemeral_1h_input_tokens", ownerPath: ["usage", "cache_creation"], field: "ephemeral_1h_input_tokens" },
    { name: "usage.cache_creation.ephemeral_5m_input_tokens", ownerPath: ["usage", "cache_creation"], field: "ephemeral_5m_input_tokens" },
    { name: "usage.output_tokens_details.thinking_tokens", ownerPath: ["usage", "output_tokens_details"], field: "thinking_tokens" },
    { name: "usage.server_tool_use.web_fetch_requests", ownerPath: ["usage", "server_tool_use"], field: "web_fetch_requests" },
    { name: "usage.server_tool_use.web_search_requests", ownerPath: ["usage", "server_tool_use"], field: "web_search_requests" },
    { name: "modelUsage.inputTokens", ownerPath: ["modelUsage", "claude-fable-5"], field: "inputTokens" },
    { name: "modelUsage.outputTokens", ownerPath: ["modelUsage", "claude-fable-5"], field: "outputTokens" },
    { name: "modelUsage.cacheReadInputTokens", ownerPath: ["modelUsage", "claude-fable-5"], field: "cacheReadInputTokens" },
    { name: "modelUsage.cacheCreationInputTokens", ownerPath: ["modelUsage", "claude-fable-5"], field: "cacheCreationInputTokens" },
    { name: "modelUsage.webSearchRequests", ownerPath: ["modelUsage", "claude-fable-5"], field: "webSearchRequests" },
    { name: "modelUsage.costUSD", ownerPath: ["modelUsage", "claude-fable-5"], field: "costUSD" },
    { name: "modelUsage.contextWindow", ownerPath: ["modelUsage", "claude-fable-5"], field: "contextWindow" },
    { name: "modelUsage.maxOutputTokens", ownerPath: ["modelUsage", "claude-fable-5"], field: "maxOutputTokens" }
  ])("rejects a success envelope missing nested required $name", async ({ ownerPath, field }) => {
    const envelope = claudeCodeSuccessEnvelope("answer");
    Reflect.deleteProperty(recordAtPath(envelope, ownerPath), field);

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    { name: "usage.input_tokens", ownerPath: ["usage"], field: "input_tokens" },
    { name: "usage.cache_creation.ephemeral_1h_input_tokens", ownerPath: ["usage", "cache_creation"], field: "ephemeral_1h_input_tokens" },
    { name: "usage.output_tokens_details.thinking_tokens", ownerPath: ["usage", "output_tokens_details"], field: "thinking_tokens" },
    { name: "usage.server_tool_use.web_fetch_requests", ownerPath: ["usage", "server_tool_use"], field: "web_fetch_requests" },
    { name: "modelUsage.inputTokens", ownerPath: ["modelUsage", "claude-fable-5"], field: "inputTokens" },
    { name: "modelUsage.costUSD", ownerPath: ["modelUsage", "claude-fable-5"], field: "costUSD" }
  ])("rejects inherited nested required $name", async ({ ownerPath, field }) => {
    const envelope = claudeCodeSuccessEnvelope("answer");
    const owner = recordAtPath(envelope, ownerPath);
    const inherited = owner[field];
    Reflect.deleteProperty(owner, field);

    const result = await withPollutedObjectPrototype({ [field]: inherited }, () => invokeEnvelope(envelope));

    expect(result).toEqual(invalidInvocation());
  });

  it.each([
    ["duration_ms", "3120"],
    ["duration_api_ms", null],
    ["num_turns", "1"],
    ["result", { text: "answer" }],
    ["stop_reason", 1],
    ["total_cost_usd", "0.0009"],
    ["usage", []],
    ["modelUsage", []],
    ["permission_denials", {}],
    ["uuid", 7],
    ["session_id", []]
  ] as const)("rejects wrong-type required %s evidence", async (field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: value });

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    [[], "duration_ms", -1],
    [[], "duration_api_ms", -1],
    [[], "num_turns", 0],
    [[], "num_turns", 1.5],
    [[], "num_turns", Number.MAX_SAFE_INTEGER + 1],
    [[], "total_cost_usd", -0.01],
    [["usage"], "input_tokens", -1],
    [["usage"], "output_tokens", 1.5],
    [["usage"], "cache_creation_input_tokens", Number.MAX_SAFE_INTEGER + 1],
    [["usage", "cache_creation"], "ephemeral_1h_input_tokens", -1],
    [["usage", "output_tokens_details"], "thinking_tokens", -1],
    [["usage", "server_tool_use"], "web_fetch_requests", -1],
    [["modelUsage", "claude-fable-5"], "inputTokens", -1],
    [["modelUsage", "claude-fable-5"], "costUSD", -1],
    [["modelUsage", "claude-fable-5"], "contextWindow", 0],
    [["modelUsage", "claude-fable-5"], "maxOutputTokens", 0]
  ] as const)("rejects out-of-domain numeric evidence at %j.%s", async (ownerPath, field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer");
    recordAtPath(envelope, ownerPath)[field] = value;

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    ["duration_ms", -1],
    ["duration_ms", 0.5],
    ["duration_ms", Number.MAX_SAFE_INTEGER + 1],
    ["duration_api_ms", -1],
    ["duration_api_ms", 0.5],
    ["duration_api_ms", Number.MAX_SAFE_INTEGER + 1],
    ["ttft_ms", -1],
    ["ttft_ms", 0.5],
    ["ttft_ms", Number.MAX_SAFE_INTEGER + 1],
    ["ttft_stream_ms", -1],
    ["ttft_stream_ms", 0.5],
    ["ttft_stream_ms", Number.MAX_SAFE_INTEGER + 1],
    ["time_to_request_ms", -1],
    ["time_to_request_ms", 0.5],
    ["time_to_request_ms", Number.MAX_SAFE_INTEGER + 1],
    ["time_to_request_from_spawn_ms", -1],
    ["time_to_request_from_spawn_ms", 0.5],
    ["time_to_request_from_spawn_ms", Number.MAX_SAFE_INTEGER + 1]
  ] as const)("rejects non-integer-domain %s value %s", async (field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: value });

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    "duration_ms",
    "duration_api_ms",
    "ttft_ms",
    "ttft_stream_ms",
    "time_to_request_ms",
    "time_to_request_from_spawn_ms"
  ])("rejects nonfinite integer timing %s", async field => {
    const marker = `nonfinite-${field}`;
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: marker });
    const stdout = JSON.stringify(envelope).replace(JSON.stringify(marker), "1e309");

    await expect(invokeStdout(stdout)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    ["duration_ms", 0],
    ["duration_ms", Number.MAX_SAFE_INTEGER],
    ["duration_api_ms", 0],
    ["duration_api_ms", Number.MAX_SAFE_INTEGER],
    ["ttft_ms", 0],
    ["ttft_ms", Number.MAX_SAFE_INTEGER],
    ["ttft_stream_ms", 0],
    ["ttft_stream_ms", Number.MAX_SAFE_INTEGER],
    ["time_to_request_ms", 0],
    ["time_to_request_ms", Number.MAX_SAFE_INTEGER],
    ["time_to_request_from_spawn_ms", 0],
    ["time_to_request_from_spawn_ms", Number.MAX_SAFE_INTEGER]
  ] as const)("accepts integer timing boundary %s=%s", async (field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: value });

    await expect(invokeEnvelope(envelope)).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each(["ttft_ms", "ttft_stream_ms", "time_to_request_ms", "time_to_request_from_spawn_ms"])(
    "accepts omitted optional integer timing %s",
    async field => {
      const envelope = claudeCodeSuccessEnvelope("answer", { [field]: 1 });
      Reflect.deleteProperty(envelope, field);

      await expect(invokeEnvelope(envelope)).resolves.toMatchObject({ state: "completed", output: "answer" });
    }
  );

  it.each([
    ["request_sent_wall_ms", -1],
    ["time_origin_ms", -1],
    ["total_cost_usd", -1]
  ] as const)("rejects negative finite-number %s", async (field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: value });

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each(["request_sent_wall_ms", "time_origin_ms", "total_cost_usd"])("rejects nonfinite number-domain %s", async field => {
    const marker = `nonfinite-${field}`;
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: marker });
    const stdout = JSON.stringify(envelope).replace(JSON.stringify(marker), "1e309");

    await expect(invokeStdout(stdout)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    ["request_sent_wall_ms", 0],
    ["request_sent_wall_ms", 0.5],
    ["request_sent_wall_ms", Number.MAX_SAFE_INTEGER + 1],
    ["request_sent_wall_ms", Number.MAX_VALUE],
    ["time_origin_ms", 0],
    ["time_origin_ms", 0.5],
    ["time_origin_ms", Number.MAX_SAFE_INTEGER + 1],
    ["time_origin_ms", Number.MAX_VALUE],
    ["total_cost_usd", 0],
    ["total_cost_usd", 0.5],
    ["total_cost_usd", Number.MAX_SAFE_INTEGER + 1],
    ["total_cost_usd", Number.MAX_VALUE]
  ] as const)("accepts documented finite-number boundary %s=%s", async (field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: value });

    await expect(invokeEnvelope(envelope)).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each(["request_sent_wall_ms", "time_origin_ms"])("accepts omitted optional finite-number %s", async field => {
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: 1 });
    Reflect.deleteProperty(envelope, field);

    await expect(invokeEnvelope(envelope)).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each([
    ["cache_creation", null],
    ["cache_creation", []],
    ["iterations", {}],
    ["output_tokens_details", []],
    ["server_tool_use", "none"]
  ] as const)("rejects the wrong container for usage.%s", async (field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer");
    recordAtPath(envelope, ["usage"])[field] = value;

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    {},
    { type: "message", cache_creation: null, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 1, output_tokens: 1 },
    { type: "compaction", cache_creation: null, cache_creation_input_tokens: -1, cache_read_input_tokens: 0, input_tokens: 1, output_tokens: 1 },
    { type: "unknown", cache_creation: null, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 1, output_tokens: 1 }
  ])("rejects malformed usage iteration evidence", async iteration => {
    const envelope = claudeCodeSuccessEnvelope("answer");
    recordAtPath(envelope, ["usage"]).iterations = [iteration];

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it("accepts every documented usage iteration arm", async () => {
    const envelope = claudeCodeSuccessEnvelope("answer");
    const common = { cache_creation: null, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, input_tokens: 1, output_tokens: 1 };
    recordAtPath(envelope, ["usage"]).iterations = [
      { ...common, type: "message", model: "claude-fable-5" },
      { ...common, type: "compaction" },
      { ...common, type: "advisor_message", model: "claude-fable-5" },
      { ...common, type: "fallback_message", model: "claude-fable-5" }
    ];

    await expect(invokeEnvelope(envelope)).resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each(["tool_name", "tool_use_id", "tool_input"])("rejects a permission denial missing its own %s field", async field => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      permission_denials: [{ tool_name: "Read", tool_use_id: "tool-1", tool_input: { path: "private" } }]
    });
    const denials = envelope.permission_denials as Record<string, unknown>[];
    Reflect.deleteProperty(denials[0] as Record<string, unknown>, field);

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each(["tool_name", "tool_use_id", "tool_input"])("rejects an inherited permission-denial %s field", async field => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      permission_denials: [{ tool_name: "Read", tool_use_id: "tool-1", tool_input: { path: "private" } }]
    });
    const denials = envelope.permission_denials as Record<string, unknown>[];
    const denial = denials[0] as Record<string, unknown>;
    const inherited = denial[field];
    Reflect.deleteProperty(denial, field);

    const result = await withPollutedObjectPrototype({ [field]: inherited }, () => invokeEnvelope(envelope));

    expect(result).toEqual(invalidInvocation());
  });

  it("accepts a complete permission denial without retaining its contents", async () => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      permission_denials: [{ tool_name: "Read", tool_use_id: "tool-secret", tool_input: { path: "permission-secret" } }]
    });

    const result = await invokeEnvelope(envelope);

    expect(result).toMatchObject({ state: "completed", output: "answer" });
    expect(JSON.stringify(result)).not.toMatch(/tool-secret|permission-secret/);
  });

  it("accepts valid optional SDKResultSuccess fields and ignores unknown extras", async () => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      ttft_ms: 10,
      ttft_stream_ms: 11,
      time_to_request_ms: 12,
      user_message_uuid: "7f4aa734-23d6-4e4e-a64e-07f690387305",
      request_sent_wall_ms: 1_700_000_000_000,
      time_to_request_from_spawn_ms: 13,
      warm_spare_claimed: false,
      time_origin_ms: 1_700_000_000_000,
      api_error_status: null,
      deferred_tool_use: { id: "tool-1", name: "Read", input: { path: "opaque" } },
      terminal_reason: "completed",
      fast_mode_state: "off",
      fast_mode_disabled_reason: "preference",
      origin: { kind: "peer", from: "peer-1", name: "Peer", verifiedPeerPid: 42 },
      structured_output: "opaque-without-schema",
      future_sdk_field: { nested: true },
      response_secret: "must-not-leak"
    });

    const result = await invokeEnvelope(envelope);

    expect(result).toMatchObject({ state: "completed", output: "answer" });
    expect(JSON.stringify(result)).not.toMatch(/opaque|future_sdk_field|response_secret|must-not-leak/);
  });

  it.each([
    ["ttft_ms", -1],
    ["ttft_stream_ms", "11"],
    ["time_to_request_ms", -1],
    ["user_message_uuid", 7],
    ["request_sent_wall_ms", -1],
    ["time_to_request_from_spawn_ms", -1],
    ["warm_spare_claimed", "false"],
    ["time_origin_ms", -1],
    ["api_error_status", "500"],
    ["deferred_tool_use", []],
    ["terminal_reason", "unknown-terminal"],
    ["fast_mode_state", "fast"],
    ["fast_mode_disabled_reason", "other"],
    ["origin", { kind: "peer" }]
  ] as const)("rejects malformed optional %s evidence", async (field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: value });

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it.each([
    ["uuid", "not-a-uuid"],
    ["uuid", ""],
    ["session_id", "   "]
  ] as const)("rejects malformed %s identity metadata", async (field, value) => {
    const envelope = claudeCodeSuccessEnvelope("answer", { [field]: value });

    await expect(invokeEnvelope(envelope)).resolves.toEqual(invalidInvocation());
  });

  it("accepts a blank prose result only when a requested structured object is present", async () => {
    const envelope = claudeCodeSuccessEnvelope("   ", { structured_output: { role: "architect" } });
    const h = harness([ok(JSON.stringify(envelope))]);

    const result = await h.adapter.invoke({
      role: "architect",
      modelId: "claude-fable-5",
      cwd: "C:/repo",
      prompt: "implement",
      timeoutMs: 100,
      readOnly: false,
      outputSchema: '{"type":"object"}'
    });

    expect(result).toMatchObject({ state: "completed", output: '{"role":"architect"}' });
  });

  it.each([
    { shape: "prose", errors: [], marker: undefined },
    { shape: "prose", errors: ["producer-error-prose-secret"], marker: "producer-error-prose-secret" },
    { shape: "structured", errors: [], marker: undefined },
    { shape: "structured", errors: ["producer-error-structured-secret"], marker: "producer-error-structured-secret" }
  ] as const)("rejects owned plural SDK errors on $shape success", async ({ shape, errors, marker }) => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      errors,
      ...(shape === "structured" ? { structured_output: { role: "architect" } } : {})
    });

    const result = await invokeEnvelope(
      envelope,
      "claude-fable-5",
      shape === "structured" ? '{"type":"object"}' : undefined
    );

    expect(result).toEqual(invalidInvocation());
    if (marker !== undefined) expect(JSON.stringify(result)).not.toContain(marker);
  });

  it.each([
    ["prose", "error", { message: "inherited-singular-prose-secret" }, "inherited-singular-prose-secret"],
    ["prose", "errors", ["inherited-plural-prose-secret"], "inherited-plural-prose-secret"],
    ["structured", "error", { message: "inherited-singular-structured-secret" }, "inherited-singular-structured-secret"],
    ["structured", "errors", ["inherited-plural-structured-secret"], "inherited-plural-structured-secret"]
  ] as const)("ignores inherited evidence on a %s success for %s", async (shape, field, evidence, marker) => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      ...(shape === "structured" ? { structured_output: { role: "architect" } } : {})
    });

    const result = await withPollutedObjectPrototype({ [field]: evidence }, () => invokeEnvelope(
      envelope,
      "claude-fable-5",
      shape === "structured" ? '{"type":"object"}' : undefined
    ));

    expect(result).toMatchObject({ state: "completed", output: shape === "structured" ? '{"role":"architect"}' : "answer" });
    expect(JSON.stringify(result)).not.toContain(marker);
  });

  it.each([
    ["prose", "omitted"],
    ["prose", "null"],
    ["structured", "omitted"],
    ["structured", "null"]
  ] as const)("accepts api_error_status on %s success when %s", async (shape, status) => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      ...(status === "null" ? { api_error_status: null } : {}),
      ...(shape === "structured" ? { structured_output: { role: "architect" } } : {})
    });

    await expect(invokeEnvelope(
      envelope,
      "claude-fable-5",
      shape === "structured" ? '{"type":"object"}' : undefined
    )).resolves.toMatchObject({
      state: "completed",
      output: shape === "structured" ? '{"role":"architect"}' : "answer"
    });
  });

  it.each([
    ["prose", 0],
    ["prose", 500],
    ["structured", 0],
    ["structured", 500]
  ] as const)("rejects api_error_status on %s success when %s", async (shape, apiErrorStatus) => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      api_error_status: apiErrorStatus,
      provider_marker: "api-status-secret",
      ...(shape === "structured" ? { structured_output: { role: "architect" } } : {})
    });

    const result = await invokeEnvelope(
      envelope,
      "claude-fable-5",
      shape === "structured" ? '{"type":"object"}' : undefined
    );

    expect(result).toEqual(invalidInvocation());
    expect(JSON.stringify(result)).not.toMatch(/api-status-secret|provider_marker/);
  });

  it.each(["prose", "structured"] as const)("ignores inherited api_error_status on %s success", async shape => {
    const envelope = claudeCodeSuccessEnvelope("answer", {
      ...(shape === "structured" ? { structured_output: { role: "architect" } } : {})
    });

    const result = await withPollutedObjectPrototype({ api_error_status: 500 }, () => invokeEnvelope(
      envelope,
      "claude-fable-5",
      shape === "structured" ? '{"type":"object"}' : undefined
    ));

    expect(result).toMatchObject({ state: "completed", output: shape === "structured" ? '{"role":"architect"}' : "answer" });
  });

  it.each([
    ["errors", ["identity-plus-errors-secret"]],
    ["api_error_status", 500]
  ] as const)("keeps identity mismatch causal over owned %s contradiction", async (field, evidence) => {
    const substitute = "claude-substitute-identity-secret";
    const envelope = claudeCodeSuccessEnvelope("answer", { model: substitute, [field]: evidence });

    const result = await invokeEnvelope(envelope);

    expect(result).toEqual({
      provider: "anthropic",
      role: "auditor",
      modelId: "claude-fable-5",
      state: "malformed-response",
      diagnostics: "provider-identity-mismatch",
      recovery: ["retry"]
    });
    expect(JSON.stringify(result)).not.toMatch(/identity-plus-errors-secret|substitute-identity/);
  });

  it.each([
    { shape: "prose", kind: "null", error: null, secret: undefined },
    { shape: "prose", kind: "primitive", error: "provider-denied-prose-secret", secret: "provider-denied-prose-secret" },
    { shape: "prose", kind: "object", error: { message: "provider-denied-prose-object-secret" }, secret: "provider-denied-prose-object-secret" },
    { shape: "structured", kind: "null", error: null, secret: undefined },
    { shape: "structured", kind: "primitive", error: "provider-denied-structured-secret", secret: "provider-denied-structured-secret" },
    { shape: "structured", kind: "object", error: { message: "provider-denied-structured-object-secret" }, secret: "provider-denied-structured-object-secret" }
  ])("rejects a contradictory $shape Claude success envelope carrying a $kind error field", async ({ shape, error, secret }) => {
    const h = harness([ok(claudeCodeResult("answer", {
      ...(shape === "structured" ? { structured_output: { role: "architect" } } : {}),
      error
    }))]);
    const invocation: ProviderInvocation = {
      role: "auditor",
      modelId: "claude-fable-5",
      cwd: "C:/repo",
      prompt: "audit",
      timeoutMs: 100,
      readOnly: true,
      ...(shape === "structured" ? { outputSchema: '{"type":"object"}' } : {})
    };

    const result = await h.adapter.invoke(invocation);

    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-fable-5", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    if (secret !== undefined) expect(JSON.stringify(result)).not.toContain(secret);
  });

  it("keeps an explicit model contradiction causal when provider error evidence is also present", async () => {
    const substitute = "claude-substitute-identity-secret";
    const denied = "provider-denied-secret";
    const h = harness([ok(claudeCodeResult("answer", { model: substitute, error: { message: denied } }))]);

    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-fable-5", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });

    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-fable-5", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/substitute-identity|provider-denied/);
  });

  it("does not fall back to Claude prose when structured output is missing", async () => {
    const h = harness([ok(claudeCodeResult("Unvalidated prose"))]);
    const invocation = {
      role: "architect",
      modelId: "claude-fable-5",
      cwd: "C:/repo",
      prompt: "implement",
      timeoutMs: 1234,
      readOnly: false,
      outputSchema: '{"type":"object"}'
    } as ProviderInvocation & { outputSchema: string };

    await expect(h.adapter.invoke(invocation)).resolves.toMatchObject({
      state: "malformed-response"
    });
  });

  it("observes the selected model from a real Claude Code result envelope", async () => {
    const h = harness([ok(claudeCodeResult("normalized answer"))]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-fable-5", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result).toMatchObject({ state: "completed", observedModelId: "claude-fable-5", output: "normalized answer" });
  });

  it("observes the selected model when modelUsage also contains an auxiliary model", async () => {
    const h = harness([ok(claudeCodeResult("normalized answer", {
      model: "claude-fable-5",
      modelUsage: {
        "claude-fable-5": { ...claudeModelUsage, canonicalModel: "claude-fable-5", provider: "firstParty" },
        "claude-haiku-4-5-20251001": { ...claudeModelUsage, inputTokens: 2, canonicalModel: "claude-haiku-4-5", provider: "firstParty" }
      }
    }))]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "claude-fable-5", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", observedModelId: "claude-fable-5", output: "normalized answer" });
  });

  it("rejects a substituted top-level model even when modelUsage selects the requested model", async () => {
    const h = harness([ok("2.1.232"), ok('{"loggedIn":true}'), ok(claudeCodeResult("OK", { model: "claude-haiku-4-5" }))]);
    await expect(h.adapter.validateModel("claude-fable-5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-fable-5", availability: "unavailable", recovery: ["retry"] });
  });

  it("rejects matching top-level model when modelUsage contains only a substitute", async () => {
    const h = harness([ok("2.1.232"), ok('{"loggedIn":true}'), ok(claudeCodeResult("OK", {
      model: "claude-fable-5",
      modelUsage: { "claude-haiku-4-5-20251001": claudeModelUsage }
    }))]);
    await expect(h.adapter.validateModel("claude-fable-5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-fable-5", availability: "unavailable", recovery: ["retry"] });
  });

  it("fails closed when modelUsage contains only a substitute model", async () => {
    const h = harness([ok("2.1.232"), ok('{"loggedIn":true}'), ok(claudeCodeResult("OK", {
      modelUsage: { "claude-haiku-4-5-20251001": claudeModelUsage }
    }))]);
    await expect(h.adapter.validateModel("claude-fable-5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-fable-5", availability: "unavailable", recovery: ["retry"] });
  });

  it("rejects a Claude success envelope with no model evidence", async () => {
    const h = harness([ok("2.1.232"), ok('{"loggedIn":true}'), ok(claudeCodeResult("OK", { modelUsage: {} }))]);
    await expect(h.adapter.validateModel("claude-fable-5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-fable-5", availability: "unavailable", recovery: ["retry"] });
  });

  it("requires the exact Claude verification response", async () => {
    const h = harness([ok("2.1.232"), ok('{"loggedIn":true}'), ok(claudeCodeResult("NOT OK"))]);
    await expect(h.adapter.validateModel("claude-fable-5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-fable-5", availability: "unavailable", recovery: ["retry"] });
  });

  it("parses negative auth text before positive fragments", async () => {
    const h = harness([ok("1.0.0"), ok("Not logged in")]);
    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({ installed: true, auth: "unauthenticated", recovery: ["authenticate"] });
  });

  it.each([
    { timedOut: true, canceled: false },
    { timedOut: false, canceled: true }
  ])("normalizes auth operational failure as unknown with retry", async flags => {
    const h = harness([ok("1.0.0"), { ...ok(), ...flags }]);
    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({ installed: true, auth: "unknown", recovery: ["retry"] });
  });

  it.each([
    [{ ...ok(), timedOut: true }, ["retry"]],
    [{ ...ok(), canceled: true }, ["retry"]],
    [{ ...ok(), exitCode: 9 }, ["retry"]],
    [{ ...ok("Not logged in"), exitCode: 9 }, ["authenticate"]]
  ] as const)("preserves detection recovery during model validation", async (authResult, recovery) => {
    const h = harness([ok("1.0.0"), authResult]);
    await expect(h.adapter.validateModel("definitely-not-a-model", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "definitely-not-a-model", availability: "unavailable", recovery });
  });

  it.each([
    "Logged in",
    '{"loggedIn":true,"email":"must-not-leak@example.com"}'
  ])("does not trust positive Anthropic auth on a nonzero exit", async stdout => {
    const h = harness([ok("1.0.0"), { ...ok(stdout), exitCode: 9 }]);
    const status = await h.adapter.detect({ cwd: "C:/repo", runProcess: h.run });
    expect(status).toMatchObject({ installed: true, auth: "unknown", recovery: ["retry"] });
    expect(JSON.stringify(status)).not.toMatch(/example\.com/);
  });

  it("uses Claude plan mode with isolated, role-appropriate read tools", async () => {
    const h = harness(Array.from({ length: 3 }, () => ok(claudeCodeResultForModel("claude-explicit", "normalized answer", { email: "must-not-leak@example.com" }))));
    const controller = new AbortController();
    const roles = ["architect", "visionary", "auditor"] as const;
    const results = await Promise.all(roles.map(role => h.adapter.invoke({ role, modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 1234, readOnly: true, cancelSignal: controller.signal })));
    expect(h.requests).toEqual(roles.map(role => ({
      command: "claude",
      args: [
        "--print", "--model", "claude-explicit", "--output-format", "json",
        "--setting-sources", "", "--strict-mcp-config",
        "--tools", role === "visionary" ? "Read,Glob,Grep,WebSearch,WebFetch" : "Read,Glob,Grep",
        "--permission-mode", "plan"
      ],
      cwd: "C:/repo",
      input: "audit",
      timeoutMs: 1234,
      cancelSignal: controller.signal
    })));
    expect(results).toEqual(roles.map(role => ({ provider: "anthropic", role, modelId: "claude-explicit", observedModelId: "claude-explicit", state: "completed", output: "normalized answer", usage: { inputTokens: 11, cachedInputTokens: 0, outputTokens: 1, reporting: "exact" }, recovery: [] })));
  });

  it("maps only Anthropic's structured usage fields without retaining the envelope", async () => {
    const complete = claudeCodeSuccessEnvelope("answer", { modelUsage: { "claude-explicit": claudeModelUsage } });
    const usage = recordAtPath(complete, ["usage"]);
    Object.assign(usage, { input_tokens: 10, cache_read_input_tokens: 3, output_tokens: 4, total_tokens: 14, api_key: "must-not-leak" });
    const h = harness([ok(JSON.stringify(complete))]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result).toMatchObject({ state: "completed", usage: { inputTokens: 10, cachedInputTokens: 3, outputTokens: 4, totalTokens: 14, reporting: "exact" } });
    expect(JSON.stringify(result)).not.toMatch(/api_key|must-not-leak/);
  });

  it("forwards a copied explicit invocation environment", async () => {
    const environment = { ANTHROPIC_CONFIG_DIR: "C:/isolated" };
    const h = harness([ok(claudeCodeResultForModel("claude-explicit", "answer"))]);
    await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true, environment });
    expect(h.requests[0]?.env).toEqual(environment);
    expect(h.requests[0]?.env).not.toBe(environment);
  });

  it.each([
    '{"result":"answer"}',
    '{"type":"result","subtype":"error","is_error":true,"result":"secret failure"}',
    '{"type":"message","subtype":"success","is_error":false,"result":"answer"}'
  ])("rejects a non-success Anthropic envelope", async stdout => {
    const h = harness([ok(stdout)]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it("reports a substituted top-level Anthropic identity as an identity mismatch without retaining it", async () => {
    const substitute = "claude-substitute-identity-secret";
    const h = harness([ok(claudeCodeResultForModel("claude-explicit", "answer", { model: substitute }))]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain(substitute);
  });

  it("reports substitute-only Anthropic model usage as an identity mismatch", async () => {
    const h = harness([ok(claudeCodeResult("answer", {
      modelUsage: { "claude-substitute": claudeModelUsage }
    }))]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
  });

  it("reports selected top-level identity with substitute-only Anthropic usage as an identity mismatch", async () => {
    const h = harness([ok(claudeCodeResult("answer", {
      model: "claude-explicit",
      modelUsage: { "claude-substitute": claudeModelUsage }
    }))]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
  });

  it.each([
    ["null", null],
    ["a primitive", "selected-primitive-secret"],
    ["an array", []],
    ["an empty object", {}],
    ["a record missing maxOutputTokens", {
      inputTokens: 11,
      outputTokens: 1,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
      costUSD: 0.0009,
      contextWindow: 200_000
    }]
  ])("rejects %s as the selected Anthropic ModelUsage value", async (_description, selectedUsage) => {
    const h = harness([ok(claudeCodeResult("answer", { modelUsage: { "claude-explicit": selectedUsage } }))]);

    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });

    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain("selected-primitive-secret");
  });

  it("rejects an empty selected Anthropic usage entry whose required fields exist only on Object.prototype", async () => {
    const h = harness([ok(claudeCodeResult("answer", { modelUsage: { "claude-explicit": {} } }))]);

    const result = await withPollutedObjectPrototype(claudeModelUsage, () => h.adapter.invoke({
      role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true
    }));

    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it.each([
    ["a blank key", "  ", claudeModelUsage],
    ["null", "claude-null-aux", null],
    ["a primitive", "claude-primitive-aux", "auxiliary-primitive-secret"],
    ["an array", "claude-array-aux", []],
    ["an empty object", "claude-empty-aux", {}],
    ["a record missing contextWindow", "claude-incomplete-aux", {
      inputTokens: 2,
      outputTokens: 1,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      webSearchRequests: 0,
      costUSD: 0.0001,
      maxOutputTokens: 64_000
    }]
  ])("rejects Anthropic modelUsage containing auxiliary %s", async (_description, auxiliaryKey, auxiliaryUsage) => {
    const h = harness([ok(claudeCodeResult("answer", {
      modelUsage: { "claude-explicit": claudeModelUsage, [auxiliaryKey]: auxiliaryUsage }
    }))]);

    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });

    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/auxiliary-primitive-secret|claude-(null|primitive|array|empty|incomplete)-aux/);
  });

  it("rejects an empty selected Anthropic placeholder masking a primitive substitute", async () => {
    const h = harness([ok(claudeCodeResult("answer", {
      modelUsage: { "claude-explicit": {}, "claude-substitute-secret": "substitute-primitive-secret" }
    }))]);

    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });

    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/substitute-secret|primitive-secret/);
  });

  it("keeps a valid substitute causal when an empty selected Anthropic placeholder tries to mask it", async () => {
    const h = harness([ok(claudeCodeResult("answer", {
      modelUsage: { "claude-explicit": {}, "claude-substitute-secret": claudeModelUsage }
    }))]);

    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });

    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain("substitute-secret");
  });

  it.each([
    claudeCodeResult("answer", { modelUsage: {} }),
    claudeCodeResult("answer", { model: "claude-explicit", modelUsage: [] })
  ])("reports absent or invalid Anthropic identity evidence as invalid output", async stdout => {
    const h = harness([ok(stdout)]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it("reports an invalid Anthropic output as invalid output", async () => {
    const h = harness([ok(claudeCodeResultForModel("claude-explicit", "   "))]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it.each([
    [{ ...ok(), exitCode: 7, stderr: "token=secret" }, "failed", undefined],
    [{ ...ok(), timedOut: true }, "timed-out", undefined],
    [{ ...ok(), canceled: true }, "canceled", undefined],
    [ok("not-json"), "malformed-response", "provider-output-invalid"]
  ] as const)("normalizes failures without raw output", async (processResult, state, diagnostics) => {
    const h = harness([processResult]);
    const result = await h.adapter.invoke({ role: "architect", modelId: "claude-explicit", cwd: "C:/repo", prompt: "design", timeoutMs: 100, readOnly: false });
    expect(result).toEqual({ provider: "anthropic", role: "architect", modelId: "claude-explicit", state, ...(diagnostics === undefined ? {} : { diagnostics }), recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/secret|not-json/);
});

  it.each([
    [{ ...ok(), exitCode: 1, timedOut: true }, ["retry"]],
    [{ ...ok(), exitCode: 1, canceled: true }, ["retry"]],
    [{ ...ok(), exitCode: 1 }, ["install-provider"]]
  ] as const)("classifies the first Claude version probe recovery precisely", async (versionResult, recovery) => {
    const h = harness([versionResult]);
    await expect(h.adapter.detect({ cwd: "C:/repo", runProcess: h.run }))
      .resolves.toEqual({ provider: "anthropic", installed: false, auth: "unknown", recovery });
    expect(h.requests.map(request => request.args)).toEqual([["--version"]]);
  });

  it.each([{ ...ok(), exitCode: 1, timedOut: true }, { ...ok(), exitCode: 1, canceled: true }])("preserves interrupted Claude version recovery during model validation", async versionResult => {
    const h = harness([versionResult]);
    await expect(h.adapter.validateModel("claude-fable-5", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-fable-5", availability: "unavailable", recovery: ["retry"] });
  });
});
