import { describe, expect, it } from "vitest";

import { createDefaultProviderRegistry, requiredProvidersHealthy } from "../../src/providers/registry.js";
import { createXAIAdapter } from "../../src/providers/xai.js";
import type { ProviderProcessRunner } from "../../src/providers/types.js";
import type { ProcessRequest, ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });
function harness(results: ProcessResult[]) { const requests: ProcessRequest[] = []; const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); }; return { requests, run }; }

describe("xAI adapter and default registry", () => {
  it("reports missing xAI as optional-unavailable", async () => {
    const h = harness([{ ...ok(), exitCode: 1 }]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({ installed: false, health: "optional-unavailable" });
  });

  it("does not include optional xAI in required-provider health", async () => {
    const healthy = await requiredProvidersHealthy({ anthropic: true, openai: true, google: true, xai: false });
    expect(healthy).toBe(true);
  });

  it("lists models only after help confirms the models subcommand and marks aliases", async () => {
    const h = harness([ok("Commands:\n  models  List models\nOptions:\n  --help  Show help"), ok('{"models":[{"id":"grok-4","name":"Grok 4"},{"id":"latest","alias":true}]}')]);
    const models = await createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run });
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["models"]]);
    expect(models).toEqual(expect.arrayContaining([expect.objectContaining({ id: "latest", capabilities: ["alias"] })]));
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
    const h = harness([ok("Commands:\n  chat  Start chat\n  models  List models"), ok('{"models":[]}')]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["models"]]);
  });

  it("accepts only an exact models signature with a nonblank description", async () => {
    const h = harness([ok("Commands:\n\tmodels\tList models"), ok('{"models":[]}')]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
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

  it.each([{ ...ok(), timedOut: true }, { ...ok(), canceled: true }])("prescribes retry when xAI detection is interrupted", async processResult => {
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

  it("verifies a documented xAI model through the installed CLI model list", async () => {
    const h = harness([
      ok("grok 1.0.0"),
      ok("Commands:\n  models  List models"),
      ok('{"models":[{"id":"grok-4.6","name":"Grok 4.6"}]}')
    ]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "verified", recovery: [] });
    expect(h.requests.map(request => request.args)).toEqual([
      ["--version"],
      ["--help"],
      ["models"]
    ]);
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

  it("fails closed for read-only xAI even when mutable invocation flags exist", async () => {
    const h = harness([ok("Usage: grok --model <id> --output-format json")]);
    const result = await createXAIAdapter(h.run).invoke({ role: "architect", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(h.requests).toHaveLength(1);
    expect(result).toMatchObject({ state: "unsupported-command-surface" });
  });

  it("uses the explicit model surface for mutable requests only when help confirms every required flag", async () => {
    const h = harness([ok("Usage: grok --model <id> --output-format json"), ok('{"model":"grok-explicit","response":"answer"}')]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false });
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["--model", "grok-explicit", "--output-format", "json"]]);
    expect(h.requests[1]?.input).toBe("think");
    expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-explicit" });
  });

  it("maps structured xAI usage without retaining provider metadata", async () => {
    const h = harness([ok("Usage: grok --model <id> --output-format json"), ok('{"model":"grok-explicit","response":"answer","usage":{"input_tokens":10,"cached_input_tokens":2,"output_tokens":4,"total_tokens":14,"api_key":"must-not-leak"}}')]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false });
    expect(result).toMatchObject({ state: "completed", usage: { inputTokens: 10, cachedInputTokens: 2, outputTokens: 4, totalTokens: 14, reporting: "exact" } });
    expect(JSON.stringify(result)).not.toMatch(/api_key|must-not-leak/);
  });

  it("omits usage from failed xAI invocations", async () => {
    const h = harness([ok("Usage: grok --model <id> --output-format json"), { ...ok(), exitCode: 1 }]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false });
    expect(result).not.toHaveProperty("usage");
  });

  it("preserves completed xAI response whitespace", async () => {
    const h = harness([ok("Usage: grok --model <id> --output-format json"), ok('{"model":"grok-explicit","response":"  answer\\n"}')]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false });
    expect(result).toMatchObject({ state: "completed", output: "  answer\n", observedModelId: "grok-explicit" });
  });

  it("fails closed when mutable xAI output does not observe a provider model", async () => {
    const h = harness([ok("Usage: grok --model <id> --output-format json"), ok('{"response":"answer"}')]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false }))
      .resolves.toMatchObject({ state: "malformed-response" });
  });

  it("builds the complete default registry and still rejects duplicates", () => {
    const registry = createDefaultProviderRegistry();
    expect(registry.all().map(adapter => adapter.id)).toEqual(["anthropic", "openai", "google-antigravity", "google-gemini", "xai"]);
    expect(() => createDefaultProviderRegistry([createXAIAdapter(), createXAIAdapter()])).toThrow(/duplicate/i);
  });
});
