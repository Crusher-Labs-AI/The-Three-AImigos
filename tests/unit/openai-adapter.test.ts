import { describe, expect, it } from "vitest";

import { createOpenAIAdapter } from "../../src/providers/openai.js";
import type { ProviderProcessRunner } from "../../src/providers/types.js";
import type { ProcessRequest, ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });
function harness(results: ProcessResult[]) {
  const requests: ProcessRequest[] = [];
  const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); };
  return { adapter: createOpenAIAdapter(run), requests, run };
}

describe("OpenAI adapter", () => {
  it("detects version then safe auth and redacts identity-shaped fields", async () => {
    const h = harness([ok("codex-cli 2.4.6"), ok("Logged in as person@example.com\nOrganization: secret")]);
    const status = await h.adapter.detect({ cwd: "C:/repo", runProcess: h.run });
    expect(h.requests.map(r => r.args)).toEqual([["--version"], ["login", "status"]]);
    expect(status).toEqual({ provider: "openai", installed: true, auth: "authenticated", version: "2.4.6", recovery: [] });
    expect(JSON.stringify(status)).not.toMatch(/example\.com|organization|secret/i);
  });

  it("uses read-only for Auditor and workspace-write for Architect with stdin and no fallback", async () => {
    const h = harness([ok('{"type":"item.completed","item":{"type":"agent_message","text":"audit result"}}'), ok('{"type":"item.completed","item":{"type":"agent_message","text":"design result"}}')]);
    await h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 500, readOnly: true });
    await h.adapter.invoke({ role: "architect", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "design", timeoutMs: 600, readOnly: false });
    expect(h.requests[0]).toMatchObject({ command: "codex", args: ["exec", "--model", "gpt-explicit", "--sandbox", "read-only", "--json", "-"], input: "audit" });
    expect(h.requests[1]).toMatchObject({ command: "codex", args: ["exec", "--model", "gpt-explicit", "--sandbox", "workspace-write", "--json", "-"], input: "design" });
    expect(h.requests.flatMap(r => r.args)).not.toContain("fallback");
  });

  it("returns empty discovery and unavailable validation when safe evidence fails", async () => {
    const h = harness([{ ...ok(), exitCode: 1 }]);
    await expect(h.adapter.discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
    await expect(h.adapter.validateModel("gpt-explicit", { allowBillableProbe: false, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "gpt-explicit", availability: "unavailable", recovery: ["install-provider"] });
  });

  it.each([
    [{ ...ok(), exitCode: 3, stderr: "token=secret" }, "failed"],
    [{ ...ok(), timedOut: true }, "timed-out"],
    [{ ...ok(), canceled: true }, "canceled"],
    [ok("{broken"), "malformed-response"]
  ] as const)("normalizes process and malformed outcomes", async (processResult, state) => {
    const h = harness([processResult]);
    const result = await h.adapter.invoke({ role: "auditor", modelId: "gpt-explicit", cwd: "C:/repo", prompt: "audit", timeoutMs: 100, readOnly: true });
    expect(result).toEqual({ provider: "openai", role: "auditor", modelId: "gpt-explicit", state, recovery: ["retry"] });
    expect(JSON.stringify(result)).not.toMatch(/secret|broken/);
  });
});
