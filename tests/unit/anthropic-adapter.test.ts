import { describe, expect, it } from "vitest";

import { createAnthropicAdapter } from "../../src/providers/anthropic.js";
import type { ProviderProcessRunner } from "../../src/providers/types.js";
import type { ProcessRequest, ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });

function harness(results: ProcessResult[]) {
  const requests: ProcessRequest[] = [];
  const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); };
  return { adapter: createAnthropicAdapter(run), requests, run };
}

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
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["auth", "status"], ["--print", "--model", "claude-opus-4-8", "--output-format", "json", "--permission-mode", "plan"]]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(60_000);
  });

  it("verifies another documented Claude version with the exact selected model", async () => {
    const h = harness([ok("1.0.0"), ok('{"loggedIn":true}'), ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-sonnet-5","result":"OK"}')]);
    await expect(h.adapter.validateModel("claude-sonnet-5", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-sonnet-5", availability: "verified", recovery: [] });
    expect(h.requests.at(-1)?.args).toEqual(["--print", "--model", "claude-sonnet-5", "--output-format", "json", "--permission-mode", "plan"]);
    expect(h.requests.at(-1)?.timeoutMs).toBe(60_000);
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

  it("uses Claude plan mode without disabling repository-read tools for every read-only role", async () => {
    const h = harness(Array.from({ length: 3 }, () => ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-explicit","result":"normalized answer","email":"must-not-leak@example.com"}')));
    const controller = new AbortController();
    const roles = ["architect", "visionary", "auditor"] as const;
    const results = await Promise.all(roles.map(role => h.adapter.invoke({ role, modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 1234, readOnly: true, cancelSignal: controller.signal })));
    expect(h.requests).toEqual(roles.map(() => ({ command: "claude", args: ["--print", "--model", "claude-explicit", "--output-format", "json", "--permission-mode", "plan"], cwd: "C:/repo", input: "audit", timeoutMs: 1234, cancelSignal: controller.signal })));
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
      .resolves.toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "malformed-response", recovery: ["retry"] });
  });

  it("fails closed when the provider response does not observe the configured model", async () => {
    const h = harness([ok('{"type":"result","subtype":"success","is_error":false,"result":"answer"}')]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response" });
  });

  it("rejects an empty Anthropic result", async () => {
    const h = harness([ok('{"type":"result","subtype":"success","is_error":false,"model":"claude-explicit","result":"   "}')]);
    await expect(h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response" });
  });

  it.each([
    [{ ...ok(), exitCode: 7, stderr: "token=secret" }, "failed"],
    [{ ...ok(), timedOut: true }, "timed-out"],
    [{ ...ok(), canceled: true }, "canceled"],
    [ok("not-json"), "malformed-response"]
  ] as const)("normalizes failures without raw output", async (processResult, state) => {
    const h = harness([processResult]);
    const result = await h.adapter.invoke({ role: "architect", modelId: "claude-explicit", cwd: "C:/repo", prompt: "design", timeoutMs: 100, readOnly: false });
    expect(result).toEqual({ provider: "anthropic", role: "architect", modelId: "claude-explicit", state, recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/secret|not-json/);
  });
});
