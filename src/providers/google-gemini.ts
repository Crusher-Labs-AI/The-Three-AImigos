import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import { isOfficialModel } from "../catalog/official-models.js";
import { estimateVisibleTextUsage, parseTokenUsage, type ProviderTokenUsage } from "./token-usage.js";
import type { ProviderDiagnosticCode } from "./diagnostics.js";
import type { ModelAccess, ProviderAdapter, ProviderContext, ProviderInvocation, ProviderInvocationResult, ProviderProcessRunner, ProviderStatus, RecoveryState } from "./types.js";

const timeoutMs = 5_000;
const verificationTimeoutMs = 60_000;
const verificationPrompt = "Reply with exactly OK.";
const versionFrom = (value: string): string | undefined => value.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)?.[0];
const requestOptions = (context: ProviderContext) => ({ cwd: context.cwd, timeoutMs, ...(context.environment === undefined ? {} : { env: { ...context.environment } }) });
const invocationState = (result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderInvocationResult["state"] | undefined => result.canceled ? "canceled" : result.timedOut ? "timed-out" : result.exitCode !== 0 ? "failed" : undefined;

// The Gemini CLI dies before producing any parseable output when its API call fails, naming
// the failure class in its process output (captured live: "TerminalQuotaError: You have
// exhausted your daily quota on this model."). Classify that exit into a fixed allowlisted
// code so the retained diagnostics reveal the actionable category. The raw text is matched
// here and discarded; only the code leaves the adapter. Patterns are anchored to failure
// classes observed from real Gemini CLI runs, and an unmatched exit stays on the generic
// invocation diagnostic rather than guessing.
const geminiExitClasses: readonly { code: ProviderDiagnosticCode; pattern: RegExp }[] = [
  { code: "gemini-exit-untrusted-workspace", pattern: /Gemini CLI is not running in a trusted directory|FatalUntrustedWorkspaceError/i },
  { code: "gemini-exit-quota", pattern: /TerminalQuotaError|exhausted your daily quota|RESOURCE_EXHAUSTED|Quota exceeded/i },
  { code: "gemini-exit-auth", pattern: /not authenticated|please sign in|login required|credentials have expired/i },
  { code: "gemini-exit-model-unavailable", pattern: /ModelNotFoundError|no longer available|is not found for API version/i },
  { code: "gemini-exit-usage", pattern: /No input provided via stdin|Unknown argument|Invalid values:|Missing required argument/i },
  // Captured 2026-08-26 from Gemini CLI 0.55.1 against a live outage: Google answers 502/503
  // with an _ApiError naming the outage ("Bad Gateway", "Service Unavailable", "high demand")
  // and the CLI retries with backoff before exiting nonzero. Quota stays ahead of these in
  // the list so a run that ends in daily-quota exhaustion classifies as quota, not outage.
  { code: "gemini-exit-unavailable", pattern: /failed with status 50\d|"Bad Gateway"|"Service Unavailable"|experiencing high demand/i },
  // Captured the same day: undici transport failures ("fetch failed") never reach the API.
  { code: "gemini-exit-network", pattern: /fetch failed/i }
];

function classifyGeminiExit(result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderDiagnosticCode | undefined {
  const evidence = `${result.stderr}\n${result.stdout}`;
  return geminiExitClasses.find(entry => entry.pattern.test(evidence))?.code;
}

function geminiExitRecovery(code: ProviderDiagnosticCode | undefined): readonly RecoveryState[] {
  switch (code) {
    case "gemini-exit-quota": return ["stop", "reconfigure-role"];
    case "gemini-exit-auth": return ["authenticate"];
    case "gemini-exit-model-unavailable": return ["choose-model"];
    case "gemini-exit-usage": return ["stop"];
    case "gemini-exit-untrusted-workspace": return ["stop"];
    default: return ["retry"];
  }
}
const hasOwn = (value: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(value, key);
const isPlainRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const isStatNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const modelStreamStatFields = ["total_tokens", "input_tokens", "output_tokens", "cached", "input"] as const;
const modelMetricApiFields = ["totalRequests", "totalErrors", "totalLatencyMs"] as const;
const modelMetricTokenFields = ["input", "prompt", "candidates", "total", "cached", "thoughts", "tool"] as const;
const toolMetricFields = ["count", "success", "fail", "durationMs"] as const;
const toolAggregateFields = ["totalCalls", "totalSuccess", "totalFail", "totalDurationMs"] as const;
const toolDecisionFields = ["accept", "reject", "modify", "auto_accept"] as const;
const fileMetricFields = ["totalLinesAdded", "totalLinesRemoved"] as const;
const geminiLlmRoles: ReadonlySet<string> = new Set([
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
]);
type GeminiIdentityInspection = "absent" | "invalid" | "selected" | "contradiction";
type GeminiModelMetrics = Record<string, unknown> & { tokens: Record<string, unknown> };
type GeminiInvocationStats = Record<string, unknown> & { models: Record<string, unknown> };

function hasStatNumbers(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return isPlainRecord(value) && fields.every(field => hasOwn(value, field) && isStatNumber(value[field]));
}

function isGeminiModelStreamStats(value: unknown): boolean {
  return hasStatNumbers(value, modelStreamStatFields);
}

function isGeminiRoleMetrics(value: unknown): boolean {
  return isPlainRecord(value)
    && hasStatNumbers(value, modelMetricApiFields)
    && hasOwn(value, "tokens")
    && hasStatNumbers(value.tokens, modelMetricTokenFields);
}

function isGeminiStatMap(value: unknown): boolean {
  return isPlainRecord(value) && Object.values(value).every(isStatNumber);
}

function isGeminiToolMetrics(value: unknown): boolean {
  return hasStatNumbers(value, toolMetricFields)
    && hasOwn(value, "decisions")
    && hasStatNumbers(value.decisions, toolDecisionFields);
}

function isGeminiToolAggregate(value: unknown): boolean {
  return hasStatNumbers(value, toolAggregateFields)
    && hasOwn(value, "totalDecisions")
    && hasStatNumbers(value.totalDecisions, toolDecisionFields)
    && hasOwn(value, "byName")
    && isPlainRecord(value.byName)
    && Object.values(value.byName).every(isGeminiToolMetrics);
}

function isGeminiInvocationStats(value: unknown): value is GeminiInvocationStats {
  return isPlainRecord(value)
    && hasOwn(value, "models")
    && isPlainRecord(value.models)
    && hasOwn(value, "tools")
    && isGeminiToolAggregate(value.tools)
    && hasOwn(value, "files")
    && hasStatNumbers(value.files, fileMetricFields);
}

function isGeminiModelMetrics(value: unknown): value is GeminiModelMetrics {
  if (
    !isPlainRecord(value)
    || !hasOwn(value, "api")
    || !hasStatNumbers(value.api, modelMetricApiFields)
    || (hasOwn(value.api, "errorsByType") && !isGeminiStatMap(value.api.errorsByType))
    || !hasOwn(value, "tokens")
    || !hasStatNumbers(value.tokens, modelMetricTokenFields)
    || !hasOwn(value, "roles")
    || !isPlainRecord(value.roles)
  ) return false;
  return Object.entries(value.roles).every(([role, metrics]) => geminiLlmRoles.has(role) && isGeminiRoleMetrics(metrics));
}

function inspectGeminiModelMap(value: unknown, modelId: string, isModelStats: (candidate: unknown) => boolean): GeminiIdentityInspection {
  if (!isPlainRecord(value)) return "invalid";
  const entries = Object.entries(value);
  let selected = false;
  let validSubstitute = false;
  let invalid = entries.length === 0;
  for (const [key, stats] of entries) {
    if (key.trim() === "" || !isModelStats(stats)) {
      invalid = true;
      continue;
    }
    if (key === modelId) selected = true;
    else validSubstitute = true;
  }
  if (validSubstitute && !selected) return "contradiction";
  if (invalid) return "invalid";
  return selected ? "selected" : "invalid";
}

function isGeminiStreamStats(value: unknown, modelId: string): boolean {
  if (!hasStatNumbers(value, [...modelStreamStatFields, "duration_ms", "tool_calls"]) || !hasOwn(value, "models")) return false;
  return inspectGeminiModelMap(value.models, modelId, isGeminiModelStreamStats) === "selected";
}

function geminiUsage(value: unknown, modelId: string): ProviderTokenUsage | undefined {
  if (!isPlainRecord(value) || !hasOwn(value, "stats") || !isGeminiInvocationStats(value.stats)) return undefined;
  const model = value.stats.models[modelId];
  if (!isGeminiModelMetrics(model)) return undefined;
  return parseTokenUsage({ input_tokens: model.tokens.prompt, cached_input_tokens: model.tokens.cached, output_tokens: model.tokens.candidates, total_tokens: model.tokens.total });
}

function inspectGeminiIdentity(value: Record<string, unknown>, modelId: string): GeminiIdentityInspection {
  const topLevelIdentity = hasOwn(value, "model")
    ? value.model === modelId ? "selected" : "contradiction"
    : "absent";
  if (topLevelIdentity === "contradiction") return "contradiction";
  if (!hasOwn(value, "stats")) return topLevelIdentity;
  const stats = value.stats;
  if (!isGeminiInvocationStats(stats)) return "invalid";
  const usageIdentity = inspectGeminiModelMap(stats.models, modelId, isGeminiModelMetrics);
  if (usageIdentity === "contradiction") return "contradiction";
  if (usageIdentity === "invalid") return "invalid";
  return usageIdentity === "selected" || topLevelIdentity === "selected" ? "selected" : "absent";
}

function hasOwnString(value: Record<string, unknown>, field: string): boolean {
  return hasOwn(value, field) && typeof value[field] === "string";
}

function isGeminiAccessBase(event: Record<string, unknown>, type: string): boolean {
  return hasOwnString(event, "type")
    && event.type === type
    && hasOwnString(event, "timestamp");
}

function hasMatchingOptionalModel(event: Record<string, unknown>, modelId: string): boolean {
  return !hasOwn(event, "model") || event.model === modelId;
}

function isGeminiInitEvent(event: Record<string, unknown>, modelId: string): boolean {
  return isGeminiAccessBase(event, "init")
    && hasOwnString(event, "session_id")
    && hasOwnString(event, "model")
    && event.model === modelId;
}

function isGeminiMessageEvent(event: Record<string, unknown>, modelId: string): boolean {
  return isGeminiAccessBase(event, "message")
    && hasOwn(event, "role")
    && (event.role === "user" || event.role === "assistant")
    && hasOwnString(event, "content")
    && (!hasOwn(event, "delta") || typeof event.delta === "boolean")
    && hasMatchingOptionalModel(event, modelId);
}

function isGeminiToolUseEvent(event: Record<string, unknown>, modelId: string): boolean {
  return isGeminiAccessBase(event, "tool_use")
    && hasOwnString(event, "tool_name")
    && hasOwnString(event, "tool_id")
    && hasOwn(event, "parameters")
    && isPlainRecord(event.parameters)
    && hasMatchingOptionalModel(event, modelId);
}

function isGeminiToolResultEvent(event: Record<string, unknown>, modelId: string): boolean {
  if (!isGeminiAccessBase(event, "tool_result") || !hasOwnString(event, "tool_id")) return false;
  if (
    !hasOwn(event, "status")
    || (event.status !== "success" && event.status !== "error")
    || (hasOwn(event, "output") && typeof event.output !== "string")
    || !hasMatchingOptionalModel(event, modelId)
  ) return false;
  if (event.status === "success") return !hasOwn(event, "error");
  return hasOwn(event, "error")
    && isPlainRecord(event.error)
    && hasOwnString(event.error, "type")
    && hasOwnString(event.error, "message");
}

function isGeminiResultEvent(event: Record<string, unknown>, modelId: string): boolean {
  return isGeminiAccessBase(event, "result")
    && hasOwn(event, "status")
    && event.status === "success"
    && !hasOwn(event, "error")
    && hasMatchingOptionalModel(event, modelId)
    && (!hasOwn(event, "stats") || isGeminiStreamStats(event.stats, modelId));
}

function exactStreamProbe(stdout: string, modelId: string): boolean {
  let state: "awaiting-init" | "streaming" | "completed" = "awaiting-init";
  try {
    for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
      const parsed: unknown = JSON.parse(line);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed) || Object.getPrototypeOf(parsed) !== Object.prototype) return false;
      const event = parsed as Record<string, unknown>;
      if (state === "completed") return false;
      if (state === "awaiting-init") {
        if (!isGeminiInitEvent(event, modelId)) return false;
        state = "streaming";
        continue;
      }
      if (hasOwn(event, "type") && event.type === "result") {
        if (!isGeminiResultEvent(event, modelId)) return false;
        state = "completed";
        continue;
      }
      if (
        !isGeminiMessageEvent(event, modelId)
        && !isGeminiToolUseEvent(event, modelId)
        && !isGeminiToolResultEvent(event, modelId)
      ) return false;
    }
  } catch { return false; }
  return state === "completed";
}

function parseGeminiJsonEnvelope(stdout: string): unknown {
  const lines = stdout.split(/\r?\n/);
  const start = lines.findIndex(line => line.trimStart().startsWith("{"));
  if (start < 0) throw new Error("Gemini JSON envelope missing");
  return JSON.parse(lines.slice(start).join("\n"));
}

export function createGoogleGeminiAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    const version = await context.runProcess({ command: "gemini", args: ["--version"], ...requestOptions(context) });
    if (version.timedOut || version.canceled) return { provider: "google-gemini", installed: false, auth: "unknown", health: "unavailable", recovery: ["retry"] };
    if (version.exitCode !== 0) return { provider: "google-gemini", installed: false, auth: "unknown", health: "unavailable", recovery: ["install-provider"] };
    const parsedVersion = versionFrom(version.stdout);
    // The Gemini CLI exposes no auth-status command, so authentication cannot be determined
    // without a billable model call. Report the installed CLI as undetermined rather than
    // unavailable: "unavailable" paired with "authenticate" is not a combination the health
    // report accepts, and claiming a definite unavailable state would also be untrue.
    return { provider: "google-gemini", installed: true, auth: "unknown", ...(parsedVersion === undefined ? {} : { version: parsedVersion }), recovery: ["authenticate"] };
  }
  async function invoke(request: ProviderInvocation): Promise<ProviderInvocationResult> {
      const base = { provider: "google-gemini" as const, role: request.role, modelId: request.modelId };
      const modelId = request.modelId.trim();
      if (modelId === "" || modelId.startsWith("-")) return { ...base, state: "failed" as const, recovery: ["choose-model"] as const };
      const args = ["--prompt", "", "--model", request.modelId, "--output-format", "json", ...(request.readOnly ? ["--approval-mode", "plan"] : [])];
      const result = await invokeProcess({ command: "gemini", args, cwd: request.cwd, input: request.prompt, timeoutMs: request.timeoutMs, ...(request.environment === undefined ? {} : { env: { ...request.environment } }), ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }) });
      const state = invocationState(result);
      if (state !== undefined) {
        const exitClass = state === "failed" ? classifyGeminiExit(result) : undefined;
        return { ...base, state, ...(exitClass === undefined ? {} : { diagnostics: exitClass }), recovery: geminiExitRecovery(exitClass) };
      }
      try {
        const parsed = parseGeminiJsonEnvelope(result.stdout);
        const record = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
          ? parsed as Record<string, unknown>
          : undefined;
        if (record === undefined || "error" in record) return { ...base, state: "malformed-response" as const, diagnostics: "provider-output-invalid", recovery: ["retry"] };
        const identity = inspectGeminiIdentity(record, request.modelId);
        if (identity === "contradiction") return { ...base, state: "malformed-response" as const, diagnostics: "provider-identity-mismatch", recovery: ["retry"] };
        if (identity === "invalid") return { ...base, state: "malformed-response" as const, diagnostics: "provider-output-invalid", recovery: ["retry"] };
        const output = typeof record.response === "string" ? record.response : undefined;
        if (!output?.trim()) return { ...base, state: "malformed-response" as const, diagnostics: "provider-output-invalid", recovery: ["retry"] };
        return { ...base, state: "completed" as const, output, usage: geminiUsage(record, request.modelId) ?? estimateVisibleTextUsage(request.prompt, output), recovery: [] };
      } catch {
        return { ...base, state: "malformed-response" as const, diagnostics: "provider-output-invalid", recovery: ["retry"] };
      }
  }

  async function validateModel(modelId: string, options: { allowBillableProbe: boolean; context: ProviderContext }): Promise<ModelAccess> {
    const normalizedModelId = modelId.trim();
    if (normalizedModelId === "" || normalizedModelId.startsWith("-")) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const status = await detect(options.context);
    if (!status.installed) return { modelId, availability: "unavailable", recovery: status.recovery };
    if (!options.allowBillableProbe) return { modelId, availability: "unavailable", recovery: status.recovery };
    if (!isOfficialModel("google-gemini", modelId)) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const result = await invokeProcess({ command: "gemini", args: ["--prompt", "", "--skip-trust", "--model", modelId, "--output-format", "stream-json", "--approval-mode", "plan"], cwd: options.context.cwd, input: verificationPrompt, timeoutMs: verificationTimeoutMs, ...(options.context.environment === undefined ? {} : { env: { ...options.context.environment } }) });
    const state = invocationState(result);
    if (state === "timed-out" || state === "canceled") return { modelId, availability: "unavailable", recovery: ["retry"] };
    if (state !== undefined) return { modelId, availability: "unavailable", recovery: status.recovery.length === 0 ? ["retry"] : status.recovery };
    return exactStreamProbe(result.stdout, modelId)
      ? { modelId, availability: "verified", recovery: [] }
      : { modelId, availability: "unavailable", recovery: ["choose-model"] };
  }

  return { id: "google-gemini", displayName: "Google Gemini", detect, discoverModels() { return Promise.resolve([]); }, validateModel, invoke };
}
export const googleGeminiAdapter = createGoogleGeminiAdapter();
