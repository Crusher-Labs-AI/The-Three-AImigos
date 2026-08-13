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
    await expect(h.adapter.validateModel("claude-explicit", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "claude-explicit", availability: "known", recovery: [] });
  });

  it("uses the exact tool-free Auditor arguments and forwards prompt, timeout, and cancellation", async () => {
    const h = harness([ok('{"result":"normalized answer","email":"must-not-leak@example.com"}')]);
    const controller = new AbortController();
    const result = await h.adapter.invoke({ role: "auditor", modelId: "claude-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 1234, readOnly: true, cancelSignal: controller.signal });
    expect(h.requests[0]).toEqual({ command: "claude", args: ["--print", "--model", "claude-explicit", "--output-format", "json", "--permission-mode", "plan", "--tools", ""], cwd: "C:/repo", input: "audit", timeoutMs: 1234, cancelSignal: controller.signal });
    expect(result).toEqual({ provider: "anthropic", role: "auditor", modelId: "claude-explicit", state: "completed", output: "normalized answer", recovery: [] });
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
