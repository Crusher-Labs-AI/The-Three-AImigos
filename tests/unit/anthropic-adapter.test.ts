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

// The exact field set Claude Code emits for `--print --output-format json`, taken from the CLI's
// own result schema. It reports the model only through `modelUsage` keys, never as a top-level
// `model` field, so an adapter that requires `model` can never verify a real Claude response.
const claudeCodeResult = (result: string, extra: Record<string, unknown> = {}): string => JSON.stringify({
  type: "result",
  subtype: "success",
  duration_ms: 3120,
  duration_api_ms: 2860,
  is_error: false,
  num_turns: 1,
  result,
  stop_reason: "end_turn",
  total_cost_usd: 0.0009,
  usage: { input_tokens: 11, cache_read_input_tokens: 0, output_tokens: 1 },
  modelUsage: { "claude-fable-5": claudeModelUsage },
  permission_denials: [],
  uuid: "6c9d1f6e-63ec-4b2e-93a2-9d1a2fd4d1bb",
  session_id: "a0f1c8f4-0a2f-4c53-9f4c-2c0a1f7b6d31",
  ...extra
});

describe("Anthropic adapter", () => {
  it("detects version then auth while exposing no account fields", async () => {
    const h = harness([ok("Claude Code 1.2.3"), ok('{"loggedIn":true,"email":"person@example.com","orgId":"secret","token":"value"}')]);
    const status = await h.adapter.detect({ cwd: "C:/repo", runProcess: h.run });
    expect(h.requests.map(r => r.args)).toEqual([["--version"], ["auth", "status"]]);
    expect(status).toEqual({ provider: "anthropic", installed: true, auth: "authenticated", version: "1.2.3", recovery: [] });
    expect(JSON.stringify(status)).not.toMatch(/email|orgId|token|example\.com|secret/i);
  });

  it("returns no invented models and safely validates without a billable probe", async () => {
    const h = harness([ok("1.0.0"), ok('{"loggedIn":true}')]);
    await expect(h.adapter.discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    await expect(h.adapter.validateModel("definitely-not-a-model", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "definitely-not-a-model", availability: "unavailable", recovery: ["choose-model"] });
  });

  it("verifies the supported model only through an explicitly approved read-only probe", async () => {
    const h = harness([ok("1.0.0"), ok('{"loggedIn":true}'), ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-opus-4-8","result":"OK"}')]);
    await expect(h.adapter.validateModel("claude-opus-4-8", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-opus-4-8", availability: "verified", recovery: [] });
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["auth", "status"], ["--print", "--model", "claude-opus-4-8", "--output-format", "json", "--setting-sources", "", "--strict-mcp-config", "--tools", "Read,Glob,Grep", "--permission-mode", "plan"]]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(60_000);
  });

  it("verifies another documented Claude version with the exact selected model", async () => {
    const h = harness([ok("1.0.0"), ok('{"loggedIn":true}'), ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-sonnet-5","result":"OK"}')]);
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
    const h = harness(Array.from({ length: 3 }, () => ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-explicit","result":"normalized answer","email":"must-not-leak@example.com"}')));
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
    expect(results).toEqual(roles.map(role => ({ provider: "anthropic", role, modelId: "claude-explicit", observedModelId: "claude-explicit", state: "completed", output: "normalized answer", usage: { inputTokens: 2, outputTokens: 5, totalTokens: 7, reporting: "partial-estimate" }, recovery: [] })));
  });

  it("maps only Anthropic's structured usage fields without retaining the envelope", async () => {
    const h = harness([ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-explicit","result":"answer","usage":{"input_tokens":10,"cache_read_input_tokens":3,"output_tokens":4,"total_tokens":14,"api_key":"must-not-leak"}}')]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result).toMatchObject({ state: "completed", usage: { inputTokens: 10, cachedInputTokens: 3, outputTokens: 4, totalTokens: 14, reporting: "exact" } });
    expect(JSON.stringify(result)).not.toMatch(/api_key|must-not-leak/);
  });

  it("forwards a copied explicit invocation environment", async () => {
    const environment = { ANTHROPIC_CONFIG_DIR: "C:/isolated" };
    const h = harness([ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-explicit","result":"answer"}')]);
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
    const h = harness([ok(JSON.stringify({
      type: "result", subtype: "success", is_error: false, model: substitute, result: "answer",
      modelUsage: { "claude-explicit": claudeModelUsage }
    }))]);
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
    const h = harness([ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-explicit","result":"   "}')]);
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
