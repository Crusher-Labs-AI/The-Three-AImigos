import { describe, expect, it } from "vitest";

import { createGoogleAntigravityAdapter } from "../../src/providers/google-antigravity.js";
import { createGoogleGeminiAdapter } from "../../src/providers/google-gemini.js";
import { createProviderRegistry, detectConfiguredGoogleBackend } from "../../src/providers/registry.js";
import type { ProviderProcessRunner } from "../../src/providers/types.js";
import type { ProcessRequest, ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });
function harness(results: ProcessResult[]) {
  const requests: ProcessRequest[] = [];
  const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); };
  return { requests, run };
}

describe("Google adapters", () => {
  it("invokes Gemini with an explicit model, JSON, and stdin while forwarding controls", async () => {
    const h = harness([ok('{"response":"answer"}')]);
    const controller = new AbortController();
    const adapter = createGoogleGeminiAdapter(h.run);
    const result = await adapter.invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true, environment: { GEMINI_HOME: "C:/isolated" }, cancelSignal: controller.signal });
    expect(h.requests[0]).toEqual({ command: "gemini", args: ["--model", "gemini-explicit", "--output-format", "json"], cwd: "C:/repo", input: "think", timeoutMs: 99, env: { GEMINI_HOME: "C:/isolated" }, cancelSignal: controller.signal });
    expect(result).toMatchObject({ state: "completed", output: "answer" });
  });

  it("fails closed for Antigravity invocation when help has no confirmed surface", async () => {
    const h = harness([ok("agy 1.2.3"), ok("Usage: agy [command]")]);
    const adapter = createGoogleAntigravityAdapter(h.run);
    await expect(adapter.invoke({ role: "visionary", modelId: "agy-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true }))
      .resolves.toMatchObject({ state: "unsupported-command-surface", recovery: ["reconfigure-google-backend"] });
    expect(h.requests.map(request => request.args)).toEqual([["--help"]]);
  });

  it("never substitutes Gemini for configured Antigravity", async () => {
    const agy = harness([{ ...ok(), exitCode: 1 }]);
    const gemini = harness([ok("gemini 0.51.0"), ok("Authenticated")]);
    const registry = createProviderRegistry([createGoogleAntigravityAdapter(agy.run), createGoogleGeminiAdapter(gemini.run)]);
    const result = await detectConfiguredGoogleBackend("google-antigravity", { cwd: "C:/repo", runProcess: agy.run }, registry);
    expect(result.health).toBe("unavailable");
    expect(result.recovery).toContain("reconfigure-google-backend");
    expect(gemini.requests).toEqual([]);
  });

  it.each([
    [{ ...ok(), timedOut: true }, "timed-out"],
    [{ ...ok(), canceled: true }, "canceled"],
    [{ ...ok(), exitCode: 2 }, "failed"],
    [ok("not-json"), "malformed-response"]
  ] as const)("normalizes Gemini failures without leaking output", async (processResult, state) => {
    const h = harness([processResult]);
    const result = await createGoogleGeminiAdapter(h.run).invoke({ role: "visionary", modelId: "gemini-explicit", cwd: "C:/repo", prompt: "think", timeoutMs: 99, readOnly: true });
    expect(result).toEqual({ provider: "google-gemini", role: "visionary", modelId: "gemini-explicit", state, recovery: ["retry"] });
  });
});
