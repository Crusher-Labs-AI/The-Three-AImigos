import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import { isOfficialModel } from "../catalog/official-models.js";
import { estimateVisibleTextUsage, parseTokenUsage, type ProviderTokenUsage } from "./token-usage.js";
import type { ModelAccess, ProviderAdapter, ProviderContext, ProviderInvocation, ProviderInvocationResult, ProviderProcessRunner, ProviderStatus } from "./types.js";

const timeoutMs = 5_000;
const verificationTimeoutMs = 60_000;
const verificationPrompt = "Reply with exactly OK.";
const versionFrom = (value: string): string | undefined => value.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)?.[0];
const requestOptions = (context: ProviderContext) => ({ cwd: context.cwd, timeoutMs, ...(context.environment === undefined ? {} : { env: { ...context.environment } }) });
const invocationState = (result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderInvocationResult["state"] | undefined => result.canceled ? "canceled" : result.timedOut ? "timed-out" : result.exitCode !== 0 ? "failed" : undefined;
const hasOwn = (value: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(value, key);
const isPlainRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const isStatNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const modelStreamStatFields = ["total_tokens", "input_tokens", "output_tokens", "cached", "input"] as const;

function isGeminiModelStreamStats(value: unknown): boolean {
  return isPlainRecord(value) && modelStreamStatFields.every(field => isStatNumber(value[field]));
}

function isGeminiStreamStats(value: unknown, modelId: string): boolean {
  if (!isPlainRecord(value)) return false;
  if (![...modelStreamStatFields, "duration_ms", "tool_calls"].every(field => isStatNumber(value[field]))) return false;
  const models = value.models;
  if (!isPlainRecord(models) || !hasOwn(models, modelId)) return false;
  return Object.entries(models).every(([key, stats]) => key.trim() !== "" && isGeminiModelStreamStats(stats));
}

function geminiUsage(value: unknown, modelId: string): ProviderTokenUsage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const stats = (value as Record<string, unknown>).stats;
  if (!stats || typeof stats !== "object") return undefined;
  const models = (stats as Record<string, unknown>).models;
  if (!models || typeof models !== "object" || !Object.prototype.hasOwnProperty.call(models, modelId)) return undefined;
  const model = (models as Record<string, unknown>)[modelId];
  if (!model || typeof model !== "object") return undefined;
  const tokens = (model as Record<string, unknown>).tokens;
  if (!tokens || typeof tokens !== "object") return undefined;
  const record = tokens as Record<string, unknown>;
  return parseTokenUsage({ input_tokens: record.input, cached_input_tokens: record.cached, output_tokens: record.output, total_tokens: record.total });
}

function geminiIdentityMatches(value: Record<string, unknown>, modelId: string): boolean {
  if (Object.prototype.hasOwnProperty.call(value, "model") && value.model !== modelId) return false;
  const stats = value.stats;
  if (!stats || typeof stats !== "object" || !Object.prototype.hasOwnProperty.call(stats, "models")) return true;
  const models = (stats as Record<string, unknown>).models;
  if (!models || typeof models !== "object" || Array.isArray(models) || !Object.prototype.hasOwnProperty.call(models, modelId)) return false;
  const selected = (models as Record<string, unknown>)[modelId];
  return selected !== null && typeof selected === "object" && !Array.isArray(selected);
}

function exactStreamProbe(stdout: string, modelId: string): boolean {
  let state: "awaiting-init" | "streaming" | "completed" = "awaiting-init";
  try {
    for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
      const parsed: unknown = JSON.parse(line);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed) || Object.getPrototypeOf(parsed) !== Object.prototype) return false;
      const event = parsed as Record<string, unknown>;
      if (typeof event.type !== "string" || state === "completed") return false;
      if (state === "awaiting-init") {
        if (event.type !== "init" || event.model !== modelId) return false;
        state = "streaming";
        continue;
      }
      if (event.type === "result") {
        if (
          event.status !== "success"
          || hasOwn(event, "error")
          || (event.model !== undefined && event.model !== modelId)
          || (hasOwn(event, "stats") && !isGeminiStreamStats(event.stats, modelId))
        ) return false;
        state = "completed";
        continue;
      }
      if ((event.type !== "message" && event.type !== "tool_use" && event.type !== "tool_result") || (event.model !== undefined && event.model !== modelId)) return false;
    }
  } catch { return false; }
  return state === "completed";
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
      const state = invocationState(result); if (state !== undefined) return { ...base, state, recovery: ["retry"] };
      try {
        const parsed: unknown = JSON.parse(result.stdout);
        const record = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
          ? parsed as Record<string, unknown>
          : undefined;
        if (record === undefined || "error" in record) return { ...base, state: "malformed-response" as const, diagnostics: "provider-output-invalid", recovery: ["retry"] };
        if (!geminiIdentityMatches(record, request.modelId)) return { ...base, state: "malformed-response" as const, diagnostics: "provider-identity-mismatch", recovery: ["retry"] };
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
