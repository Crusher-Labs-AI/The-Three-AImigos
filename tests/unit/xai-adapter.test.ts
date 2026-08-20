import { describe, expect, it } from "vitest";

import { createDefaultProviderRegistry, requiredProvidersHealthy } from "../../src/providers/registry.js";
import { createXAIAdapter } from "../../src/providers/xai.js";
import type { ProviderInvocation, ProviderProcessRunner } from "../../src/providers/types.js";
import type { ProcessRequest, ProcessResult } from "../../src/runtime/process-runner.js";

const ok = (stdout = ""): ProcessResult => ({ exitCode: 0, stdout, stderr: "", timedOut: false, canceled: false });
function harness(results: ProcessResult[]) { const requests: ProcessRequest[] = []; const run: ProviderProcessRunner = request => { requests.push(request); return Promise.resolve(results.shift() ?? ok()); }; return { requests, run }; }

const grokHelp = [
  "Grok Build TUI",
  "Usage: grok [OPTIONS] [PROMPT] [COMMAND]",
  "",
  "Options:",
  "  -p, --single <PROMPT>                 Single-turn prompt",
  "  -m, --model <MODEL>                   Model ID to use",
  "      --output-format <OUTPUT_FORMAT>   Output format for headless mode",
  "      --json-schema <SCHEMA>            Constrain the final response",
  "      --always-approve                  Auto-approve tool executions",
  "      --permission-mode <MODE>          Permission mode",
  "      --sandbox <PROFILE>               Sandbox profile",
  "      --tools <TOOLS>                   Built-in tools to allow",
  "      --disallowed-tools <TOOLS>        Tools to deny",
  "      --no-subagents                    Disable subagent spawning",
  "      --disable-web-search              Disable web search and web fetch tools",
  "      --verbatim                        Disable custom instructions and skills",
  "",
  "Commands:",
  "  models  List available models and exit"
].join("\n");

function grokModels(
  authLine = "You are logged in with https://api.x.ai.",
  modelIds = ["grok-4.6", "grok-4.3"],
  defaultModel = "grok-4.6"
): string {
  const entries = modelIds.map(modelId => modelId === defaultModel ? `  * ${modelId} (default)` : `  - ${modelId}`);
  return [authLine, "", `Default model: ${defaultModel}`, "", "Available models:", ...entries, ""].join("\n");
}

function grokStream(modelId = "grok-4.6", output = "answer", structuredOutput?: unknown): string {
  return [
    { type: "system", subtype: "init", session_id: "session", apiKeySource: "oauth", model: modelId, cwd: "C:/repo", permissionMode: "dontAsk", tools: [], slash_commands: [], mcp_servers: [], skills: [], uuid: "init" },
    { type: "assistant", message: { id: "message", type: "message", role: "assistant", model: modelId, content: [{ type: "text", text: output }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2, cache_creation_input_tokens: 0 } }, parent_tool_use_id: null, session_id: "session", uuid: "assistant" },
    { type: "result", subtype: "success", is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: output, stop_reason: "end_turn", total_cost_usd: 0, usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2, cache_creation_input_tokens: 0 }, modelUsage: { [modelId]: { inputTokens: 10, outputTokens: 4 } }, ...(structuredOutput === undefined ? {} : { structured_output: structuredOutput }), session_id: "session", uuid: "result" }
  ].map(value => JSON.stringify(value)).join("\n");
}

describe("xAI adapter and default registry", () => {
  it("reports missing xAI as optional-unavailable", async () => {
    const h = harness([{ ...ok(), exitCode: 1 }]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({ installed: false, health: "optional-unavailable" });
  });

  it("does not include optional xAI in required-provider health", async () => {
    const healthy = await requiredProvidersHealthy({ anthropic: true, openai: true, google: true, xai: false });
    expect(healthy).toBe(true);
  });

  it("lists models from the official Grok Build command output", async () => {
    const h = harness([ok(grokHelp), ok(grokModels())]);
    const models = await createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run });
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["models"]]);
    expect(models).toEqual([
      { provider: "xai", id: "grok-4.6", displayName: "grok-4.6", availability: "known", capabilities: ["default"] },
      { provider: "xai", id: "grok-4.3", displayName: "grok-4.3", availability: "known", capabilities: [] }
    ]);
  });

  it("detects an installed and authenticated Grok Build CLI", async () => {
    const h = harness([ok("grok 0.1.150"), ok(grokModels())]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual({
      provider: "xai",
      installed: true,
      auth: "authenticated",
      version: "0.1.150",
      health: "healthy",
      recovery: []
    });
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["models"]]);
  });

  it("reports the official unauthenticated state with authentication recovery", async () => {
    const h = harness([ok("grok 0.1.150"), ok(grokModels("You are not authenticated."))]);
    await expect(createXAIAdapter(h.run).detect({ cwd: "C:/repo", runProcess: h.run })).resolves.toMatchObject({
      installed: true,
      auth: "unauthenticated",
      health: "unavailable",
      recovery: ["authenticate"]
    });
  });

  it.each([
    "Authenticated.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n",
    "You are logged in with https://api.x.ai.\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n",
    "You are logged in with https://api.x.ai.\n\nDefault model: grok-4.6\n\nAvailable models:\n  - grok-4.6\n",
    "You are logged in with https://api.x.ai.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\nextra\n",
    "You are logged in with https://api.x.ai.\n\nDefault model: --help\n\nAvailable models:\n  * --help (default)\n"
  ])("rejects malformed or spoofed Grok model output", async output => {
    const h = harness([ok(grokHelp), ok(output)]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toEqual([]);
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
    const h = harness([ok("Commands:\n  chat  Start chat\n  models  List models"), ok(grokModels())]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toHaveLength(2);
    expect(h.requests.map(request => request.args)).toEqual([["--help"], ["models"]]);
  });

  it("accepts only an exact models signature with a nonblank description", async () => {
    const h = harness([ok("Commands:\n\tmodels\tList models"), ok(grokModels())]);
    await expect(createXAIAdapter(h.run).discoverModels({ cwd: "C:/repo", runProcess: h.run })).resolves.toHaveLength(2);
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

  it("verifies a documented xAI model with an authenticated billable probe", async () => {
    const h = harness([
      ok("grok 0.1.150"),
      ok(grokModels()),
      ok(grokHelp),
      ok(grokStream("grok-4.6", "OK"))
    ]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "verified", recovery: [] });
    expect(h.requests.map(request => request.args)).toEqual([
      ["--version"],
      ["models"],
      ["--help"],
      ["--no-auto-update", "--verbatim", "-p", "Reply with exactly OK.", "-m", "grok-4.6", "--output-format", "streaming-messages-json", "--permission-mode", "dontAsk", "--no-subagents", "--no-memory", "--disallowed-tools", "search_tool,use_tool", "--disable-web-search", "--sandbox", "read-only", "--tools", "read_file,grep,list_dir"]
    ]);
  });

  it("does not bill or verify a Grok model when authentication is missing", async () => {
    const h = harness([ok("grok 0.1.150"), ok(grokModels("You are not authenticated."))]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "unavailable", recovery: ["authenticate"] });
    expect(h.requests.map(request => request.args)).toEqual([["--version"], ["models"]]);
  });

  it("requires installation when a selected Grok model has no CLI", async () => {
    const h = harness([{ ...ok(), exitCode: 1 }]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "unavailable", recovery: ["install-provider"] });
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

  it("runs read-only requests with the Grok sandbox and a read-tool allowlist", async () => {
    const h = harness([ok(grokHelp), ok(grokStream())]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(h.requests[1]).toMatchObject({
      args: ["--no-auto-update", "--verbatim", "-p", "think", "-m", "grok-4.6", "--output-format", "streaming-messages-json", "--permission-mode", "dontAsk", "--no-subagents", "--no-memory", "--disallowed-tools", "search_tool,use_tool", "--sandbox", "read-only", "--tools", "read_file,grep,list_dir,web_search,web_fetch"]
    });
    expect(h.requests[1]).not.toHaveProperty("input");
    expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it("keeps Grok on the streaming contract when a workflow schema is present", async () => {
    const finalOutput = '{"role":"visionary","result":"meaningful"}';
    const h = harness([ok(grokHelp), ok(grokStream("grok-4.6", finalOutput))]);
    const outputSchema = '{"type":"object","required":["role"]}';
    const invocation = {
      role: "visionary",
      modelId: "grok-4.6",
      cwd: "C:/repo",
      prompt: "think",
      timeoutMs: 50,
      readOnly: true,
      outputSchema
    } as ProviderInvocation & { outputSchema: string };

    const result = await createXAIAdapter(h.run).invoke(invocation);

    expect(h.requests[1]?.args).toEqual([
      "--no-auto-update", "--verbatim", "-p", "think", "-m", "grok-4.6",
      "--output-format", "streaming-messages-json",
      "--permission-mode", "dontAsk", "--no-subagents", "--no-memory",
      "--disallowed-tools", "search_tool,use_tool",
      "--sandbox", "read-only", "--tools", "read_file,grep,list_dir,web_search,web_fetch"
    ]);
    expect(result).toMatchObject({ state: "completed", output: finalOutput });
  });

  it("returns Grok terminal text for downstream workflow-schema validation", async () => {
    const h = harness([ok(grokHelp), ok(grokStream("grok-4.6", "Unvalidated prose"))]);
    const invocation = {
      role: "visionary",
      modelId: "grok-4.6",
      cwd: "C:/repo",
      prompt: "think",
      timeoutMs: 50,
      readOnly: true,
      outputSchema: '{"type":"object"}'
    } as ProviderInvocation & { outputSchema: string };

    await expect(createXAIAdapter(h.run).invoke(invocation)).resolves.toMatchObject({
      state: "completed",
      output: "Unvalidated prose"
    });
  });

  it("uses Grok's explicit headless model surface for write-capable requests", async () => {
    const h = harness([ok(grokHelp), ok(grokStream())]);
    const result = await createXAIAdapter(h.run).invoke({ role: "architect", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: false });
    expect(h.requests.map(request => request.args)).toEqual([
      ["--help"],
      ["--no-auto-update", "--verbatim", "-p", "think", "-m", "grok-4.6", "--output-format", "streaming-messages-json", "--always-approve", "--no-subagents", "--no-memory", "--disallowed-tools", "search_tool,use_tool"]
    ]);
    expect(result).toMatchObject({ state: "completed", output: "answer", observedModelId: "grok-4.6" });
  });

  it("maps structured xAI usage without retaining provider metadata", async () => {
    const stream = grokStream().replace('"cache_creation_input_tokens":0', '"cache_creation_input_tokens":0,"api_key":"must-not-leak"');
    const h = harness([ok(grokHelp), ok(stream)]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(result).toMatchObject({ state: "completed", usage: { inputTokens: 10, cachedInputTokens: 2, outputTokens: 4, reporting: "exact" } });
    expect(JSON.stringify(result)).not.toMatch(/api_key|must-not-leak|session|uuid/);
  });

  it("omits usage from failed xAI invocations", async () => {
    const h = harness([ok(grokHelp), { ...ok(), exitCode: 1 }]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(result).not.toHaveProperty("usage");
  });

  it("preserves completed xAI response whitespace", async () => {
    const h = harness([ok(grokHelp), ok(grokStream("grok-4.6", "  answer\n"))]);
    const result = await createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true });
    expect(result).toMatchObject({ state: "completed", output: "  answer\n", observedModelId: "grok-4.6" });
  });

  it("fails closed when Grok reports a different model", async () => {
    const h = harness([ok(grokHelp), ok(grokStream("grok-4.3"))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response" });
  });

  it("fails closed on duplicate terminal assistant frames", async () => {
    const [init, assistant, result] = grokStream().split("\n");
    const h = harness([ok(grokHelp), ok([init, assistant, assistant, result].join("\n"))]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", recovery: ["retry"] });
  });

  it.each([
    "not-json",
    JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "answer", stop_reason: "end_turn" }),
    `${grokStream()}\n${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "duplicate", stop_reason: "end_turn" })}`,
    grokStream().replace('"subtype":"success","is_error":false', '"subtype":"error_during_execution","is_error":true'),
    grokStream().replace('"stop_reason":"end_turn"', '"stop_reason":"refusal"')
  ])("fails closed on malformed or unsuccessful Grok streams", async stdout => {
    const h = harness([ok(grokHelp), ok(stdout)]);
    await expect(createXAIAdapter(h.run).invoke({ role: "visionary", modelId: "grok-4.6", cwd: "C:/repo", prompt: "think", timeoutMs: 50, readOnly: true }))
      .resolves.toMatchObject({ state: "malformed-response", recovery: ["retry"] });
  });

  it("builds the complete default registry and still rejects duplicates", () => {
    const registry = createDefaultProviderRegistry();
    expect(registry.all().map(adapter => adapter.id)).toEqual(["anthropic", "openai", "google-antigravity", "google-gemini", "xai"]);
    expect(() => createDefaultProviderRegistry([createXAIAdapter(), createXAIAdapter()])).toThrow(/duplicate/i);
  });

  // Captured verbatim from a live Grok Build 1.0.5 probe on Windows (grok-4.6, OAuth sign-in),
  // with only the init record's plugin-derived lists shortened. The details that differ from the
  // synthetic fixtures and must keep parsing: a `thinking` content block with a `signature`
  // field ahead of the text block, a `server_tool_use` object inside the result usage, and a
  // `modelUsage` map keyed "grok-4.6-build" rather than the requested model id.
  const capturedGrok105Stream = [
    '{"type":"system","subtype":"init","session_id":"01a01f65-15f1-77e2-a815-10db46c3c54c","apiKeySource":"oauth","model":"grok-4.6","cwd":"C:\\\\Users\\\\user\\\\AppData\\\\Local\\\\Temp\\\\aimigos-xai-probe-f6TbEE","permissionMode":"dontAsk","tools":["read_file","list_dir","grep"],"slash_commands":["compact","always-approve"],"mcp_servers":[{"name":"lean-ctx","status":"connected"}],"skills":["greybeard"],"uuid":"2e40c502-5fa2-47bc-a6f7-57a483d9f6fc"}',
    '{"type":"assistant","message":{"id":"msg_0","type":"message","role":"assistant","model":"grok-4.6","content":[{"type":"thinking","thinking":"The user wants me to reply with exactly \\"OK\\". This is a simple instruction - I should just respond with \\"OK\\" and nothing else.","signature":"1CEbNBgb1hvmPVUNIrtL2YqdEmgKyaoO5FKEq1xZdNxkAVXrJqCCoKSNkvWpeWRk7ivRxz5g3I10Rj5xzgwUGjrFmWN/eRMaWWsVCSVcj7xW0L2qfPblYbDr9HDp+VihO8QLQT2rQUk/rYBQ2UgHzuEZQN/hhMA5v8FX+J7FiakERJSvUNULMe8O1CVYZGqzfXZvC0KQqmcDyA"},{"type":"text","text":"OK"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":8659,"output_tokens":30,"cache_read_input_tokens":1152,"cache_creation_input_tokens":0}},"parent_tool_use_id":null,"session_id":"01a01f65-15f1-77e2-a815-10db46c3c54c","uuid":"8cc928aa-2981-4c07-a824-91ee9dbc778e"}',
    '{"type":"result","subtype":"success","is_error":false,"duration_ms":4231,"duration_api_ms":1579,"num_turns":1,"result":"OK","stop_reason":"end_turn","total_cost_usd":0.00307258,"usage":{"input_tokens":8659,"output_tokens":30,"cache_read_input_tokens":1152,"cache_creation_input_tokens":0,"server_tool_use":{"web_search_requests":0}},"modelUsage":{"grok-4.6-build":{"inputTokens":8659,"outputTokens":30,"cacheReadInputTokens":1152,"cacheCreationInputTokens":0,"webSearchRequests":0,"costUSD":0.00307258}},"session_id":"01a01f65-15f1-77e2-a815-10db46c3c54c","uuid":"1cdfe1ed-7992-4afc-b2a0-8fa0b0cb5dad"}',
    ''
  ].join("\n");

  it("completes a real captured Grok Build 1.0.5 probe stream", async () => {
    const h = harness([ok(grokHelp), ok(capturedGrok105Stream)]);
    await expect(createXAIAdapter(h.run).invoke({ role: "auditor", modelId: "grok-4.6", cwd: "C:/repo", prompt: "Reply with exactly OK.", timeoutMs: 120_000, readOnly: true }))
      .resolves.toMatchObject({ state: "completed", output: "OK", observedModelId: "grok-4.6" });
  });

  it("verifies grok-4.6 end to end from real captured listing and stream", async () => {
    const realListing = "You are logged in with grok.com.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-4.5\n";
    const h = harness([ok("grok 1.0.5 (5115b46bc9) [stable]"), ok(realListing), ok(grokHelp), ok(capturedGrok105Stream)]);
    await expect(createXAIAdapter(h.run).validateModel("grok-4.6", { allowBillableProbe: true, context: { cwd: "C:/repo", runProcess: h.run } }))
      .resolves.toEqual({ modelId: "grok-4.6", availability: "verified", recovery: [] });
  });
});
