import { describe, expect, it } from "vitest";

import { createGoogleGeminiAdapter } from "../../src/providers/google-gemini.js";
import type { ProviderProcessRunner } from "../../src/providers/types.js";
import type { ProcessRequest, ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });
const geminiModelStats = {
  api: { totalRequests: 1, totalErrors: 0, totalLatencyMs: 12 },
  tokens: { input: 10, prompt: 12, candidates: 4, total: 16, cached: 2, thoughts: 0, tool: 0 },
  roles: {}
};
const geminiDecisionStats = { accept: 0, reject: 0, modify: 0, auto_accept: 0 };
const geminiInvocationStats = (models: Record<string, unknown>): Record<string, unknown> => ({
  models,
  tools: {
    totalCalls: 0,
    totalSuccess: 0,
    totalFail: 0,
    totalDurationMs: 0,
    totalDecisions: geminiDecisionStats,
    byName: {}
  },
  files: { totalLinesAdded: 0, totalLinesRemoved: 0 }
});
const geminiRoleStats = {
  totalRequests: 1,
  totalErrors: 0,
  totalLatencyMs: 12,
  tokens: geminiModelStats.tokens
};
const documentedGeminiRoles = [
  "main",
  "subagent",
  "utility_tool",
  "utility_compressor",
  "utility_summarizer",
  "utility_router",
  "utility_loop_detector",
  "utility_next_speaker",
  "utility_edit_corrector",
  "utility_autocomplete",
  "utility_fast_ack_helper",
  "utility_state_snapshot_processor"
];
const streamModelStats = { total_tokens: 2, input_tokens: 1, output_tokens: 1, cached: 0, input: 1 };
const streamStats = (models: Record<string, unknown>) => ({
  total_tokens: 2,
  input_tokens: 1,
  output_tokens: 1,
  cached: 0,
  input: 1,
  duration_ms: 12,
  tool_calls: 0,
  models
});
const probeTimestamp = "2026-08-24T12:00:00.000Z";
const geminiInitEvent = (modelId: string): Record<string, unknown> => ({
  type: "init",
  timestamp: probeTimestamp,
  session_id: "probe-session",
  model: modelId
});
const geminiResultEvent = (result: Record<string, unknown>): Record<string, unknown> => ({
  type: "result",
  timestamp: probeTimestamp,
  ...result
});
const geminiProbeStream = (modelId: string, result: Record<string, unknown>) => [
  JSON.stringify(geminiInitEvent(modelId)),
  JSON.stringify(geminiResultEvent(result))
].join("\n");
type GeminiAccessRecordKind = "init" | "message" | "tool_use" | "tool_result" | "result";
const validGeminiAccessRecords = (modelId: string): Record<GeminiAccessRecordKind, Record<string, unknown>> => ({
  init: geminiInitEvent(modelId),
  message: { type: "message", timestamp: probeTimestamp, role: "assistant", content: "OK" },
  tool_use: { type: "tool_use", timestamp: probeTimestamp, tool_name: "read_file", tool_id: "call-1", parameters: { path: "README.md" } },
  tool_result: { type: "tool_result", timestamp: probeTimestamp, tool_id: "call-1", status: "success", output: "contents" },
  result: geminiResultEvent({ status: "success" })
});
const geminiProbeStreamWithRecord = (modelId: string, kind: GeminiAccessRecordKind, record: Record<string, unknown>): string => {
  const valid = validGeminiAccessRecords(modelId);
  const events = kind === "init"
    ? [record, valid.result]
    : kind === "result"
      ? [valid.init, record]
      : [valid.init, record, valid.result];
  return events.map(event => JSON.stringify(event)).join("\n");
};
const withoutOwn = (record: Record<string, unknown>, field: string): Record<string, unknown> => Object.fromEntries(
  Object.entries(record).filter(([key]) => key !== field)
);
const geminiAccessRequiredFields = [
  ["init", "type", "init"],
  ["init", "timestamp", probeTimestamp],
  ["init", "session_id", "probe-session"],
  ["init", "model", "gemini-3.5-flash"],
  ["message", "type", "message"],
  ["message", "timestamp", probeTimestamp],
  ["message", "role", "assistant"],
  ["message", "content", "OK"],
  ["tool_use", "type", "tool_use"],
  ["tool_use", "timestamp", probeTimestamp],
  ["tool_use", "tool_name", "read_file"],
  ["tool_use", "tool_id", "call-1"],
  ["tool_use", "parameters", { path: "README.md" }],
  ["tool_result", "type", "tool_result"],
  ["tool_result", "timestamp", probeTimestamp],
  ["tool_result", "tool_id", "call-1"],
  ["tool_result", "status", "success"],
  ["result", "type", "result"],
  ["result", "timestamp", probeTimestamp],
  ["result", "status", "success"]
] as const satisfies readonly (readonly [GeminiAccessRecordKind, string, unknown])[];
function harness(results: ProcessResult[]) {
  const requests: ProcessRequest[] = [];
  const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); };
  return { requests, run };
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

describe("Google adapters", () => {
  it("invokes a read-only Architect analysis with an explicit model, JSON, and stdin while forwarding controls", async () => {
    const h = harness([ok('{"response":"answer"}')]);
    const controller = new AbortController();
    const adapter = createGoogleGeminiAdapter(h.run);
    const result = await adapter.invoke({ role: "architect", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true, environment: { GEMINI_HOME: "C:/isolated" }, cancelSignal: controller.signal });
    expect(h.requests[0]).toEqual({ command: "gemini", args: ["--prompt", "", "--model", "gemini-3.5-flash", "--output-format", "json", "--approval-mode", "plan"], cwd: "C:/repo", input: "think", timeoutMs: 99, env: { GEMINI_HOME: "C:/isolated" }, cancelSignal: controller.signal });
    expect(result).toEqual({ provider: "google-gemini", role: "architect", modelId: "gemini-3.5-flash", state: "completed", output: "answer", usage: { inputTokens: 2, outputTokens: 2, totalTokens: 4, reporting: "partial-estimate" }, recovery: [] });
  });

  it("maps documented Gemini JSON token statistics without retaining provider metadata", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({
      "gemini-3.5-flash": { ...geminiModelStats, tokens: { ...geminiModelStats.tokens, credential: "must-not-leak" } }
    }) }))]);
    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });
    expect(result).toMatchObject({ state: "completed", usage: { inputTokens: 12, cachedInputTokens: 2, outputTokens: 4, totalTokens: 16, reporting: "exact" } });
    expect(JSON.stringify(result)).not.toMatch(/credential|must-not-leak/);
  });

  it("accepts omitted Gemini invocation stats while ignoring inherited malformed stats", async () => {
    const result = await withPollutedObjectPrototype({ stats: "inherited-stats-secret" }, () => {
      const h = harness([ok(JSON.stringify({ response: "answer" }))]);
      return createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });
    });

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "completed", output: "answer", usage: { inputTokens: 2, outputTokens: 2, totalTokens: 4, reporting: "partial-estimate" }, recovery: [] });
    expect(JSON.stringify(result)).not.toContain("inherited-stats-secret");
  });

  it.each([
    ["null", null],
    ["a primitive", "malformed-stats-secret"],
    ["an array", []],
    ["an empty record", {}],
    ["a record missing models", withoutOwn(geminiInvocationStats({ "gemini-3.5-flash": geminiModelStats }), "models")],
    ["an array models container", { ...geminiInvocationStats({}), models: [] }]
  ])("rejects present Gemini invocation stats with %s", async (_description, stats) => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats }))]);

    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain("malformed-stats-secret");
  });

  it("rejects present Gemini invocation stats whose models member is inherited", async () => {
    const stats = withoutOwn(geminiInvocationStats({ "gemini-3.5-flash": geminiModelStats }), "models");
    const result = await withPollutedObjectPrototype({ models: { "gemini-3.5-flash": geminiModelStats } }, () => {
      const h = harness([ok(JSON.stringify({ response: "answer", stats }))]);
      return createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });
    });

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it.each([
    ["tools", withoutOwn(geminiInvocationStats({ "gemini-3.5-flash": geminiModelStats }), "tools")],
    ["files", withoutOwn(geminiInvocationStats({ "gemini-3.5-flash": geminiModelStats }), "files")],
    ["complete tools", { ...geminiInvocationStats({ "gemini-3.5-flash": geminiModelStats }), tools: {} }],
    ["complete files", { ...geminiInvocationStats({ "gemini-3.5-flash": geminiModelStats }), files: {} }]
  ])("rejects present Gemini invocation stats without own %s telemetry", async (_description, stats) => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats }))]);

    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it("rejects malformed present Gemini 0.55 model error statistics", async () => {
    const stats = geminiInvocationStats({
      "gemini-3.5-flash": { ...geminiModelStats, api: { ...geminiModelStats.api, errorsByType: [] } }
    });
    const h = harness([ok(JSON.stringify({ response: "answer", stats }))]);

    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it("accepts unknown extension fields throughout complete Gemini invocation stats", async () => {
    const stats = geminiInvocationStats({
      "gemini-3.5-flash": {
        ...geminiModelStats,
        api: { ...geminiModelStats.api, errorsByType: { RateLimit: 1 }, producer_extension: { nested: true } },
        producer_extension: [1, true, null]
      }
    });
    stats.producer_extension = { opaque: true };
    const tools = stats.tools as Record<string, unknown>;
    tools.producer_extension = "opaque";
    tools.totalCalls = 1;
    tools.totalSuccess = 1;
    tools.totalDurationMs = 12;
    tools.byName = {
      read_file: {
        count: 1,
        success: 1,
        fail: 0,
        durationMs: 12,
        decisions: geminiDecisionStats,
        producer_extension: { nested: true }
      }
    };
    const files = stats.files as Record<string, unknown>;
    files.producer_extension = 7;
    const h = harness([ok(JSON.stringify({ response: "answer", stats }))]);

    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toMatchObject({ state: "completed", output: "answer", usage: { reporting: "exact" } });
  });

  it("rejects substitute-only Gemini statistics instead of estimating usage", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({ "gemini-2.5-flash": geminiModelStats }) }))]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
  });

  it("accepts selected Gemini statistics alongside documented auxiliary statistics", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({
      "gemini-3.5-flash": geminiModelStats,
      "gemini-2.5-flash": { ...geminiModelStats, tokens: { ...geminiModelStats.tokens, input: 98, prompt: 99, candidates: 99, total: 198, cached: 1 } }
    }) }))]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "completed", output: "answer", usage: { inputTokens: 12, cachedInputTokens: 2, outputTokens: 4, totalTokens: 16, reporting: "exact" }, recovery: [] });
  });

  it("rejects auxiliary Gemini statistics when the selected entry is invalid", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({ "gemini-3.5-flash": null, "gemini-2.5-flash": geminiModelStats }) }))]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
  });

  it("rejects selected top-level Gemini identity with substitute-only statistics", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", model: "gemini-3.5-flash", stats: geminiInvocationStats({ "gemini-2.5-flash": geminiModelStats }) }))]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
  });

  it("rejects substituted top-level Gemini identity with selected statistics", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", model: "gemini-2.5-flash", stats: geminiInvocationStats({ "gemini-3.5-flash": geminiModelStats }) }))]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
  });

  it.each([
    ["null", null],
    ["a primitive", "selected-stat-primitive-secret"],
    ["an array", []],
    ["an empty object", {}],
    ["a record missing roles", { api: geminiModelStats.api, tokens: geminiModelStats.tokens }]
  ])("rejects %s as the selected Gemini model-stat value", async (_description, selectedStats) => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({ "gemini-3.5-flash": selectedStats }) }))]);

    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain("selected-stat-primitive-secret");
  });

  it("rejects empty selected Gemini invocation statistics whose required layers exist only on Object.prototype", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({ "gemini-3.5-flash": {} }) }))]);

    const result = await withPollutedObjectPrototype({
      api: geminiModelStats.api,
      tokens: geminiModelStats.tokens,
      roles: geminiModelStats.roles
    }, () => createGoogleGeminiAdapter(h.run).invoke({
      role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false
    }));

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it("accepts every documented Gemini v0.51 LlmRole key with a valid RoleMetrics value", async () => {
    const roles = Object.fromEntries(documentedGeminiRoles.map(role => [role, geminiRoleStats]));
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({
      "gemini-3.5-flash": { ...geminiModelStats, roles }
    }) }))]);

    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toMatchObject({ state: "completed", output: "answer" });
  });

  it.each(["  ", "not-an-llm-role-secret"])("rejects undocumented Gemini RoleMetrics key %j", async role => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({
      "gemini-3.5-flash": { ...geminiModelStats, roles: { [role]: geminiRoleStats } }
    }) }))]);

    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain("not-an-llm-role-secret");
  });

  it.each([
    ["a blank key", "  ", geminiModelStats],
    ["null", "gemini-null-aux", null],
    ["a primitive", "gemini-primitive-aux", "auxiliary-stat-primitive-secret"],
    ["an array", "gemini-array-aux", []],
    ["an empty object", "gemini-empty-aux", {}],
    ["a record missing api", "gemini-incomplete-aux", { tokens: geminiModelStats.tokens, roles: {} }]
  ])("rejects Gemini model statistics containing auxiliary %s", async (_description, auxiliaryKey, auxiliaryStats) => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({
      "gemini-3.5-flash": geminiModelStats,
      [auxiliaryKey]: auxiliaryStats
    }) }))]);

    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/auxiliary-stat-primitive-secret|gemini-(null|primitive|array|empty|incomplete)-aux/);
  });

  it("keeps valid substitute Gemini statistics causal when an empty selected placeholder tries to mask them", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({
      "gemini-3.5-flash": {},
      "gemini-substitute-secret": geminiModelStats
    }) }))]);

    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toContain("substitute-secret");
  });

  it("rejects an empty selected Gemini placeholder masking a primitive substitute", async () => {
    const h = harness([ok(JSON.stringify({ response: "answer", stats: geminiInvocationStats({
      "gemini-3.5-flash": {},
      "gemini-substitute-secret": "substitute-primitive-secret"
    }) }))]);

    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });

    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/substitute-secret|primitive-secret/);
  });

  it("detects installed Gemini without making a billable auth probe", async () => {
    const h = harness([ok("gemini 0.51.0")]);
    // No `health` field: the Gemini CLI cannot report authentication, so the state is
    // undetermined rather than a definite "unavailable".
    await expect(createGoogleGeminiAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run, environment: { GEMINI_HOME: "C:/isolated" } })).resolves.toEqual({ provider: "google-gemini", installed: true, auth: "unknown", version: "0.51.0", recovery: ["authenticate"] });
    expect(h.requests).toEqual([{ command: "gemini", args: ["--version"], cwd: "C:/repo", timeoutMs: 5000, env: { GEMINI_HOME: "C:/isolated" } }]);
  });

  it.each([{ ...ok(), timedOut: true }, { ...ok(), canceled: true }])("prescribes retry when Gemini detection is interrupted", async processResult => {
    const h = harness([processResult]);
    await expect(createGoogleGeminiAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({ auth: "unknown", health: "unavailable", recovery: ["retry"] });
  });

  it.each(["", "   ", "--help", " -x "])("rejects invalid Gemini model validation before any process call", async modelId => {
    const h = harness([]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel(modelId, { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId, availability: "unavailable", recovery: ["choose-model"] });
    expect(h.requests).toEqual([]);
  });

  it("preserves normal Gemini model validation recovery", async () => {
    const h = harness([ok("gemini 0.51.0")]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["authenticate"] });
    expect(h.requests.map(request => request.args)).toEqual([["--version"]]);
  });

  it("verifies the supported Gemini model through an explicitly approved read-only probe", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.5-flash", { status: "success", stats: streamStats({ "gemini-3.5-flash": streamModelStats }) }))]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["--prompt", "", "--skip-trust", "--model", "gemini-3.5-flash", "--output-format", "stream-json", "--approval-mode", "plan"]]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(60_000);
  });

  it("verifies another documented Gemini version with the exact selected model", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.7-flash", { status: "success", stats: streamStats({ "gemini-3.7-flash": streamModelStats }) }))]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.7-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.7-flash", availability: "verified", recovery: [] });
    expect(h.requests.at(-1)?.args).toEqual(["--prompt", "", "--skip-trust", "--model", "gemini-3.7-flash", "--output-format", "stream-json", "--approval-mode", "plan"]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(60_000);
  });

  it("rejects substitute-only Gemini terminal model statistics", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.5-flash", { status: "success", stats: streamStats({ "gemini-2.5-flash": streamModelStats }) }))]);
    const result = await createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
    expect(JSON.stringify(result)).not.toContain("gemini-2.5-flash");
  });

  it("rejects a Gemini terminal success that owns error evidence without leaking it", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.5-flash", {
      status: "success",
      error: { type: "Denied", message: "denied-secret" },
      stats: streamStats({ "gemini-3.5-flash": streamModelStats })
    }))]);
    const result = await createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
    expect(JSON.stringify(result)).not.toMatch(/Denied|denied-secret/);
  });

  it("accepts real Gemini 0.51 terminal statistics for the selected model", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.5-flash", { status: "success", stats: streamStats({ "gemini-3.5-flash": streamModelStats }) }))]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
  });

  it("rejects empty selected Gemini access statistics whose required counters exist only on Object.prototype", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.5-flash", {
      status: "success",
      stats: streamStats({ "gemini-3.5-flash": {} })
    }))]);

    const result = await withPollutedObjectPrototype(streamModelStats, () => createGoogleGeminiAdapter(h.run).validateModel(
      "gemini-3.5-flash",
      { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }
    ));

    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("accepts real Gemini 0.51 terminal statistics with a valid auxiliary model", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.5-flash", {
      status: "success",
      stats: streamStats({ "gemini-3.5-flash": streamModelStats, "gemini-2.5-flash": { ...streamModelStats, total_tokens: 4, input_tokens: 3 } })
    }))]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
  });

  it.each([
    ["a malformed selected entry", { "gemini-3.5-flash": { total_tokens: 2, input_tokens: 1, output_tokens: 1, input: 1 } }],
    ["a malformed auxiliary entry", { "gemini-3.5-flash": streamModelStats, "gemini-2.5-flash": {} }],
    ["a blank auxiliary key", { "gemini-3.5-flash": streamModelStats, "  ": streamModelStats }]
  ])("rejects Gemini terminal statistics with %s", async (_description, models) => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.5-flash", { status: "success", stats: streamStats(models) }))]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("rejects incomplete Gemini 0.51 terminal aggregate statistics", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-3.5-flash", {
      status: "success",
      stats: { total_tokens: 2, input_tokens: 1, output_tokens: 1, cached: 0, input: 1, tool_calls: 0, models: { "gemini-3.5-flash": streamModelStats } }
    }))]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("rejects a result before initialization followed by a substituted message", async () => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = [records.result, records.init, { ...records.message, model: "gemini-2.5-flash" }]
      .map(record => JSON.stringify(record))
      .join("\n");
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("rejects the previously accepted truncated Gemini intermediate stream", async () => {
    const h = harness([ok("gemini 0.51.0"), ok('{"type":"init","model":"gemini-3.5-flash"}\n{"type":"message","model":"gemini-3.5-flash"}\n{"type":"tool_use"}\n{"type":"tool_result"}\n{"type":"result","status":"success"}')]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("accepts a real Gemini 0.51 message and tool lifecycle with opaque provider payloads", async () => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    records.message.delta = true;
    records.message.provider_extension = { opaque: [1, true, null] };
    records.tool_use.parameters = { path: "README.md", provider_extension: { nested: [1, true, null] } };
    records.tool_result.output = "opaque provider output";
    records.tool_result.provider_extension = { opaque: { nested: true } };
    const stream = [records.init, records.message, records.tool_use, records.tool_result, records.result]
      .map(record => JSON.stringify(record))
      .join("\n");
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
  });

  it.each([
    ["success", undefined],
    ["error", { type: "ProviderError", message: "opaque provider error" }]
  ] as const)("accepts a Gemini 0.51 %s tool result without optional output", async (status, error) => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const toolResult = withoutOwn({ ...records.tool_result, status, ...(error === undefined ? {} : { error }) }, "output");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "tool_result", toolResult);
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    const result = await createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
    expect(JSON.stringify(result)).not.toContain("opaque provider error");
  });

  it.each([true, false])("accepts an owned boolean Gemini message delta:%s", async delta => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "message", { ...records.message, delta });
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
  });

  it.each([null, "yes", 1, []])("rejects malformed owned Gemini message delta %#", async delta => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "message", { ...records.message, delta });
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it.each([null, 7, [], {}])("rejects malformed owned Gemini tool-result output %#", async output => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "tool_result", { ...records.tool_result, output });
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("rejects a contradictory Gemini tool-result success with owned error evidence without leaking it", async () => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "tool_result", {
      ...records.tool_result,
      error: { type: "ContradictoryProviderError", message: "contradictory-error-secret" }
    });
    const h = harness([ok("gemini 0.55.1"), ok(stream)]);

    const result = await createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });

    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
    expect(JSON.stringify(result)).not.toMatch(/ContradictoryProviderError|contradictory-error-secret/);
  });

  it("rejects a Gemini tool-result error without an owned error payload", async () => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const toolResult = withoutOwn({ ...records.tool_result, status: "error" }, "error");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "tool_result", toolResult);
    const h = harness([ok("gemini 0.55.1"), ok(stream)]);

    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("rejects a Gemini tool-result error whose error payload is inherited", async () => {
    const result = await withPollutedObjectPrototype({ error: { type: "InheritedProviderError", message: "inherited-error-secret" } }, () => {
      const records = validGeminiAccessRecords("gemini-3.5-flash");
      const toolResult = withoutOwn({ ...records.tool_result, status: "error" }, "error");
      const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "tool_result", toolResult);
      const h = harness([ok("gemini 0.55.1"), ok(stream)]);
      return createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    });

    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
    expect(JSON.stringify(result)).not.toMatch(/InheritedProviderError|inherited-error-secret/);
  });

  it("accepts an owned Gemini tool-result error with own opaque string fields", async () => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "tool_result", {
      ...records.tool_result,
      status: "error",
      error: { type: "OpaqueProviderError", message: "opaque provider message", provider_extension: { nested: true } }
    });
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    const result = await createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
    expect(JSON.stringify(result)).not.toMatch(/OpaqueProviderError|opaque provider message/);
  });

  it.each([
    ["null", null],
    ["primitive", 7],
    ["array", []],
    ["missing nested fields", {}],
    ["missing nested type", { message: "provider message" }],
    ["missing nested message", { type: "ProviderError" }],
    ["non-string nested type", { type: 7, message: "provider message" }],
    ["non-string nested message", { type: "ProviderError", message: [] }]
  ])("rejects a Gemini tool-result error with %s", async (_description, error) => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "tool_result", { ...records.tool_result, status: "error", error });
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it.each([["type", "ProviderError"], ["message", "provider message"]] as const)("rejects a Gemini tool-result error whose nested %s is inherited", async (field, inheritedValue) => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const error = withoutOwn({ type: "ProviderError", message: "provider message" }, field);
    const result = await withPollutedObjectPrototype({ [field]: inheritedValue }, () => {
      const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", "tool_result", { ...records.tool_result, status: "error", error });
      const h = harness([ok("gemini 0.51.0"), ok(stream)]);
      return createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("ignores inherited optional message and tool-result fields", async () => {
    const result = await withPollutedObjectPrototype({ delta: "invalid", output: 7, error: 7 }, () => {
      const records = validGeminiAccessRecords("gemini-3.5-flash");
      const message = withoutOwn(records.message, "delta");
      const toolResult = withoutOwn(withoutOwn(records.tool_result, "output"), "error");
      const stream = [records.init, message, toolResult, records.result].map(record => JSON.stringify(record)).join("\n");
      const h = harness([ok("gemini 0.51.0"), ok(stream)]);
      return createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
  });

  it.each(geminiAccessRequiredFields)("rejects a %s record missing own %s", async (kind, field) => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", kind, withoutOwn(records[kind], field));
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  for (const [description, invalidValue] of [["null", null], ["primitive", 7], ["wrong-container", []]] as const) {
    it.each(geminiAccessRequiredFields)(`rejects a %s record with ${description} %s`, async (kind, field) => {
      const records = validGeminiAccessRecords("gemini-3.5-flash");
      const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", kind, { ...records[kind], [field]: invalidValue });
      const h = harness([ok("gemini 0.51.0"), ok(stream)]);
      await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
        .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
    });
  }

  it.each(geminiAccessRequiredFields)("rejects a %s record whose required %s is inherited", async (kind, field, inheritedValue) => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const record = withoutOwn(records[kind], field);
    const result = await withPollutedObjectPrototype({ [field]: inheritedValue }, () => {
      const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", kind, record);
      const h = harness([ok("gemini 0.51.0"), ok(stream)]);
      return createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it.each([
    ["message role", "message", { role: "system" }],
    ["tool-result status", "tool_result", { status: "pending" }],
    ["result status", "result", { status: "pending" }]
  ] as const)("rejects an out-of-domain Gemini %s", async (_description, kind, replacement) => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", kind, { ...records[kind], ...replacement });
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("ignores inherited optional model evidence on valid post-init records", async () => {
    const result = await withPollutedObjectPrototype({ model: "gemini-substitute-secret" }, () => {
      const records = validGeminiAccessRecords("gemini-3.5-flash");
      const stream = [records.init, records.message, records.result].map(record => JSON.stringify(record)).join("\n");
      const h = harness([ok("gemini 0.51.0"), ok(stream)]);
      return createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "verified", recovery: [] });
    expect(JSON.stringify(result)).not.toContain("substitute-secret");
  });

  it.each(["message", "tool_use", "tool_result", "result"] as const)("rejects substituted own model evidence on a %s record without leaking it", async kind => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = geminiProbeStreamWithRecord("gemini-3.5-flash", kind, { ...records[kind], model: "gemini-substitute-secret" });
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    const result = await createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } });
    expect(result).toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
    expect(JSON.stringify(result)).not.toContain("substitute-secret");
  });

  it.each([
    ["an initialization", validGeminiAccessRecords("gemini-3.5-flash").init],
    ["a message", validGeminiAccessRecords("gemini-3.5-flash").message],
    ["a tool use", validGeminiAccessRecords("gemini-3.5-flash").tool_use],
    ["a tool result", validGeminiAccessRecords("gemini-3.5-flash").tool_result],
    ["an error", { type: "error", timestamp: probeTimestamp, severity: "error", message: "denied" }],
    ["a second result", validGeminiAccessRecords("gemini-3.5-flash").result]
  ])("rejects a post-result %s record", async (_description, postResult) => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = [records.init, records.result, postResult].map(record => JSON.stringify(record)).join("\n");
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it.each([
    ["an array", "[]"],
    ["a typeless object", "{}"],
    ["an unknown record", '{"type":"progress"}']
  ])("rejects %s in a Gemini probe stream", async (_description, invalidRecord) => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const stream = [JSON.stringify(records.init), invalidRecord, JSON.stringify(records.result)].join("\n");
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it.each(["duplicate initialization", "late initialization", "an unsuccessful terminal result", "a substituted intermediate model"])("rejects Gemini probe streams with %s", async description => {
    const records = validGeminiAccessRecords("gemini-3.5-flash");
    const events = description === "duplicate initialization"
      ? [records.init, records.init, records.result]
      : description === "late initialization"
        ? [records.message, records.init, records.result]
        : description === "an unsuccessful terminal result"
          ? [records.init, { ...records.result, status: "error", error: { type: "Denied", message: "denied-secret" } }]
          : [records.init, { ...records.message, model: "gemini-2.5-flash" }, records.result];
    const stream = events.map(record => JSON.stringify(record)).join("\n");
    const h = harness([ok("gemini 0.51.0"), ok(stream)]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("rejects blank Gemini models without running a process", async () => {
    const h = harness([]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "  ", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true })).resolves.toMatchObject({ state: "failed", recovery: ["choose-model"] });
    expect(h.requests).toEqual([]);
  });

  it("rejects option-shaped Gemini models without running a process", async () => {
    const h = harness([]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "--help", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true })).resolves.toMatchObject({ state: "failed", recovery: ["choose-model"] });
    expect(h.requests).toEqual([]);
  });

  it("preserves completed Gemini response whitespace", async () => {
    const h = harness([ok('{"response":"  answer\\n"}')]);
    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false });
    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "completed", output: "  answer\n", usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, reporting: "partial-estimate" }, recovery: [] });
  });

  it("accepts an identity-free documented Gemini JSON response", async () => {
    const h = harness([ok('{"response":"answer"}')]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-3.5-flash", state: "completed", output: "answer", usage: { inputTokens: 2, outputTokens: 2, totalTokens: 4, reporting: "partial-estimate" }, recovery: [] });
  });

  it("rejects a Gemini probe when stream metadata reports a different model", async () => {
    const h = harness([ok("gemini 0.51.0"), ok(geminiProbeStream("gemini-2.5-flash", { status: "success" }))]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("preserves the authentication recovery when a Gemini probe fails", async () => {
    const h = harness([ok("gemini 0.51.0"), { ...ok(), exitCode: 1 }]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["authenticate"] });
  });

  it.each([
    ["times out", { ...ok("must-not-leak"), stderr: "timeout-secret", exitCode: 1, timedOut: true }],
    ["is canceled", { ...ok("must-not-leak"), stderr: "cancel-secret", exitCode: 1, canceled: true }]
  ] as const)("prescribes retry when the Gemini access probe %s", async (_description, processResult) => {
    const h = harness([ok("gemini 0.51.0"), processResult]);
    await expect(createGoogleGeminiAdapter(h.run).validateModel("gemini-3.5-flash", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gemini-3.5-flash", availability: "unavailable", recovery: ["retry"] });
  });

  it("rejects Gemini error envelopes even when they contain a response", async () => {
    const h = harness([ok('{"response":"partial","error":{"message":"denied"}}')]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false })).resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  // Regression for the live Auditor failure: the Gemini CLI started, hit a terminal error
  // before any model event, and exited nonzero, which surfaced only as the generic
  // provider-invocation-failed. The CLI names the failure class on stderr (captured live:
  // "TerminalQuotaError: You have exhausted your daily quota on this model."), so the exit is
  // classified into a fixed allowlisted code. Raw stderr, stdout, and prompts are never
  // persisted -- the classification is the only thing that leaves the adapter.
  describe("classifies nonzero Gemini exits into safe diagnostic codes", () => {
    const invoke = (processResult: ProcessResult) => {
      const h = harness([processResult]);
      return createGoogleGeminiAdapter(h.run).invoke({ role: "auditor", modelId: "gemini-3.5-flash", cwd: "C:/repo", prompt: "audit-prompt-must-not-leak", timeoutMs: 99, readOnly: true });
    };

    it.each([
      ["daily quota exhaustion", "Error when talking to Gemini API Full report available at: C:\\Users\\u\\AppData\\Local\\Temp\\gemini-client-error-x.json TerminalQuotaError: You have exhausted your daily quota on this model.", "gemini-exit-quota"],
      ["rate-limit quota text", "RESOURCE_EXHAUSTED: Quota exceeded for quota metric", "gemini-exit-quota"],
      ["a sign-in failure", "Error: You are not authenticated. Please sign in to continue.", "gemini-exit-auth"],
      ["a retired or unknown model", "ModelNotFoundError: This model models/gemini-x is no longer available to new users.", "gemini-exit-model-unavailable"],
      ["a command usage error", "No input provided via stdin. Input can be provided by piping data into gemini or using the --prompt option.", "gemini-exit-usage"],
      ["an unknown argument error", "Unknown argument: frobnicate", "gemini-exit-usage"],
      ["an untrusted workspace", "Gemini CLI is not running in a trusted directory. To proceed, trust this directory in interactive mode.", "gemini-exit-untrusted-workspace"],
      // The next three were captured verbatim from Gemini CLI 0.55.1 on 2026-08-26 (the 502
      // row's embedded Google HTML error page is shortened). The CLI retries with backoff and
      // exits nonzero; classifyGeminiExit must name the server-unavailability and transport
      // classes instead of falling through to the generic invocation diagnostic.
      ["a server 503 high-demand failure", 'Attempt 1 failed with status 503. Retrying with backoff... _ApiError: {"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 503,\\n    \\"message\\": \\"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.\\",\\n    \\"status\\": \\"UNAVAILABLE\\"\\n  }\\n}\\n","code":503,"status":"Service Unavailable"}}', "gemini-exit-unavailable"],
      ["a server 502 failure", 'Attempt 2 failed with status 502. Retrying with backoff... _ApiError: {"error":{"message":"<!DOCTYPE html>\\n<html lang=en>\\n  <title>Error 502 (Server Error)!!1</title>\\n  <p><b>502.</b> <ins>That\u2019s an error.</ins>\\n  <p>The server encountered a temporary error and could not complete your request.<p>Please try again in 30 seconds.","code":502,"status":"Bad Gateway"}}', "gemini-exit-unavailable"],
      ["a network transport failure", "Attempt 1 failed. Retrying with backoff... Error: exception TypeError: fetch failed sending request\n    at file:///C:/Users/u/AppData/Roaming/npm/node_modules/@google/gemini-cli/bundle/chunk-32XQ54AJ.js:267078:13", "gemini-exit-network"]
    ] as const)("classifies %s without persisting output", async (_label, stderr, expected) => {
      const result = await invoke({ ...ok("stdout-must-not-leak"), stderr, exitCode: 1 });
      const recovery = expected === "gemini-exit-quota" ? ["stop", "reconfigure-role"]
        : expected === "gemini-exit-auth" ? ["authenticate"]
        : expected === "gemini-exit-model-unavailable" ? ["choose-model"]
        : expected === "gemini-exit-usage" || expected === "gemini-exit-untrusted-workspace" ? ["stop"] : ["retry"];
      expect(result).toEqual({ provider: "google-gemini", role: "auditor", modelId: "gemini-3.5-flash", state: "failed", diagnostics: expected, recovery });
      expect(JSON.stringify(result)).not.toMatch(/must-not-leak|TerminalQuotaError|exhausted|authenticated|ModelNotFoundError|stdin|frobnicate|gemini-client-error|fetch failed|Bad Gateway|high demand|Retrying|_ApiError/);
    });

    it("leaves an unclassifiable nonzero exit on the generic invocation diagnostic", async () => {
      const result = await invoke({ ...ok("stdout-must-not-leak"), stderr: "segfault-like-noise", exitCode: 134 });
      expect(result).toEqual({ provider: "google-gemini", role: "auditor", modelId: "gemini-3.5-flash", state: "failed", recovery: ["retry"] });
      expect(JSON.stringify(result)).not.toMatch(/must-not-leak|segfault/);
    });

    it("classifies from stdout when the CLI reports the failure there", async () => {
      const result = await invoke({ ...ok("TerminalQuotaError: You have exhausted your daily quota on this model."), exitCode: 1 });
      expect(result).toMatchObject({ state: "failed", diagnostics: "gemini-exit-quota" });
    });

    it("does not classify timeouts or cancellations, which keep their own states", async () => {
      await expect(invoke({ ...ok(), stderr: "TerminalQuotaError: irrelevant", exitCode: 1, timedOut: true }))
        .resolves.toEqual({ provider: "google-gemini", role: "auditor", modelId: "gemini-3.5-flash", state: "timed-out", recovery: ["retry"] });
      await expect(invoke({ ...ok(), stderr: "TerminalQuotaError: irrelevant", exitCode: 1, canceled: true }))
        .resolves.toEqual({ provider: "google-gemini", role: "auditor", modelId: "gemini-3.5-flash", state: "canceled", recovery: ["retry"] });
    });
  });

  // Captured verbatim from a live Gemini CLI 0.55.1 `--output-format json` run on 2026-08-26
  // (gemini-3.5-flash-lite, api-key auth, Windows). Pins the invoke parse path to real CLI
  // output: envelope shape, identity inspection, response extraction, and exact usage. The
  // 15,275 input tokens for a ~90-byte prompt are real: the user's global lean-ctx layer
  // injects its instruction blob into every Gemini session on this machine.
  const capturedGeminiJsonEnvelope = `{
  "session_id": "8599938e-35dc-4b3f-983c-b9ceb0656b73",
  "response": "{\\"role\\":\\"auditor\\",\\"status\\":\\"ok\\"}",
  "stats": {
    "models": {
      "gemini-3.5-flash-lite": {
        "api": {
          "totalRequests": 1,
          "totalErrors": 0,
          "totalLatencyMs": 1018,
          "errorsByType": {}
        },
        "tokens": {
          "input": 15275,
          "prompt": 15275,
          "candidates": 10,
          "total": 15285,
          "cached": 0,
          "thoughts": 0,
          "tool": 0
        },
        "roles": {
          "main": {
            "totalRequests": 1,
            "totalErrors": 0,
            "totalLatencyMs": 1018,
            "tokens": {
              "input": 15275,
              "prompt": 15275,
              "candidates": 10,
              "total": 15285,
              "cached": 0,
              "thoughts": 0,
              "tool": 0
            }
          }
        }
      }
    },
    "tools": {
      "totalCalls": 0,
      "totalSuccess": 0,
      "totalFail": 0,
      "totalDurationMs": 0,
      "totalDecisions": {
        "accept": 0,
        "reject": 0,
        "modify": 0,
        "auto_accept": 0
      },
      "byName": {}
    },
    "files": {
      "totalLinesAdded": 0,
      "totalLinesRemoved": 0
    }
  }
}`;

  it("completes a real captured Gemini CLI 0.55.1 json envelope", async () => {
    const h = harness([ok(capturedGeminiJsonEnvelope)]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "auditor", modelId: "gemini-3.5-flash-lite", cwd: "C:/repo", prompt: 'Respond with only this exact JSON object and nothing else: {"role":"auditor","status":"ok"}', timeoutMs: 120_000, readOnly: true }))
      .resolves.toEqual({
        provider: "google-gemini",
        role: "auditor",
        modelId: "gemini-3.5-flash-lite",
        state: "completed",
        output: '{"role":"auditor","status":"ok"}',
        usage: { inputTokens: 15275, cachedInputTokens: 0, outputTokens: 10, totalTokens: 15285, reporting: "exact" },
        recovery: []
      });
  });

  it.each([
    ["a primitive", '"not-an-envelope"'],
    ["an array", '[]'],
    ["an empty object", '{}']
  ])("rejects Gemini %s envelopes with an output diagnostic", async (_description, stdout) => {
    const h = harness([ok(stdout)]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it.each([
    ["blank", ""],
    ["whitespace-only", " \t\n"]
  ])("rejects a %s Gemini response without retaining output or usage", async (_description, response) => {
    const h = harness([ok(JSON.stringify({ response }))]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });

  it("retains an identity mismatch only for a contradictory Gemini identity", async () => {
    const h = harness([ok('{"response":"answer","model":"gemini-substituted"}')]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] });
  });

  it("accepts a Gemini response with an explicit selected identity", async () => {
    const h = harness([ok('{"response":"answer","model":"gemini-explicit"}')]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: false }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state: "completed", output: "answer", usage: { inputTokens: 2, outputTokens: 2, totalTokens: 4, reporting: "partial-estimate" }, recovery: [] });
  });

  it("accepts the JSON envelope after Gemini CLI terminal warnings", async () => {
    const stdout = [
      "Warning: Basic terminal detected (TERM=dumb). Visual rendering will be limited.",
      "Warning: 256-color support not detected. Using a terminal with at least 256-color support is recommended for a better visual experience.",
      "Ripgrep is not available. Falling back to GrepTool.",
      '{"response":"answer","model":"gemini-explicit"}'
    ].join("\n");
    const h = harness([ok(stdout)]);

    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state: "completed", output: "answer", usage: { inputTokens: 2, outputTokens: 2, totalTokens: 4, reporting: "partial-estimate" }, recovery: [] });
  });

  it.each([
    [{ ...ok(), timedOut: true }, "timed-out"],
    [{ ...ok(), canceled: true }, "canceled"],
    [{ ...ok(), exitCode: 2 }, "failed"]
  ] as const)("normalizes Gemini failures without leaking output", async (processResult, state) => {
    const h = harness([processResult]);
    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true });
    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state, recovery: ["retry"] });
  });

  it("maps invalid Gemini JSON to the safe output diagnostic without raw text", async () => {
    const h = harness([ok("not-json")]);
    await expect(createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true }))
      .resolves.toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] });
  });
});
