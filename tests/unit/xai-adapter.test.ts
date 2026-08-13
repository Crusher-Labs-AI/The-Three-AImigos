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

  it("lists models only through grok models and marks aliases", async () => {
    const h = harness([ok('{"models":[{"id":"grok-4","name":"Grok 4"},{"id":"latest","alias":true}]}')]);
    const models = await createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run });
    expect(h.requests[0]?.args).toEqual(["models"]);
    expect(models).toEqual(expect.arrayContaining([expect.objectContaining({ id: "latest", capabilities: ["alias"] })]));
  });

  it("fails closed unless installed help exposes explicit model invocation", async () => {
    const h = harness([ok("Usage: grok")]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(h.requests[0]?.args).toEqual(["--help"]);
    expect(result).toMatchObject({ state: "unsupported-command-surface", recovery: ["continue-without-role"] });
  });

  it("uses the explicit model surface only when help confirms every required flag", async () => {
    const h = harness([ok("Usage: grok --model <id> --output-format json"), ok('{"response":"answer"}')]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["--model", "grok-explicit", "--output-format", "json"]]);
    expect(h.requests[1]?.input).toBe("think");
    expect(result).toMatchObject({ state: "completed", output: "answer" });
  });

  it("builds the complete default registry and still rejects duplicates", () => {
    const registry = createDefaultProviderRegistry();
    expect(registry.all().map(adapter => adapter.id)).toEqual(["anthropic", "openai", "google-antigravity", "google-gemini", "xai"]);
    expect(() => createDefaultProviderRegistry([createXAIAdapter(), createXAIAdapter()])).toThrow(/duplicate/i);
  });
});
