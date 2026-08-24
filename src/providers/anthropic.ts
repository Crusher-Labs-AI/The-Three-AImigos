import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import { isOfficialModel } from "../catalog/official-models.js";
import { estimateVisibleTextUsage, parseTokenUsage } from "./token-usage.js";
import type {
  ModelAccess,
  ProviderAdapter,
  ProviderAuthentication,
  ProviderContext,
  ProviderInvocation,
  ProviderInvocationResult,
  ProviderProcessRunner,
  ProviderStatus
} from "./types.js";

const detectionTimeoutMs = 5_000;
const verificationTimeoutMs = 60_000;
const verificationPrompt = "Reply with exactly OK.";

function versionFrom(value: string): string | undefined {
  return value.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)?.[0];
}

function anthropicAuth(value: string): ProviderAuthentication {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isPlainRecord(parsed)) return "unknown";
    const hasLoggedIn = hasOwn(parsed, "loggedIn");
    const hasAuthenticated = hasOwn(parsed, "authenticated");
    if (!hasLoggedIn && !hasAuthenticated) return "unknown";
    if ((hasLoggedIn && typeof parsed.loggedIn !== "boolean")
      || (hasAuthenticated && typeof parsed.authenticated !== "boolean")) return "unknown";
    if (hasLoggedIn && hasAuthenticated && parsed.loggedIn !== parsed.authenticated) return "unknown";
    return (hasLoggedIn ? parsed.loggedIn : parsed.authenticated) === true ? "authenticated" : "unauthenticated";
  } catch {
    // Some CLI versions expose a short human-readable status.
  }
  if (/\b(not logged in|unauthenticated)\b/i.test(value)) return "unauthenticated";
  if (/\b(logged in|authenticated)\b/i.test(value)) return "authenticated";
  return "unknown";
}

type AnthropicIdentityInspection = "selected" | "absent-or-invalid" | "contradiction";
type AnthropicIdentityEvidence = "absent" | "invalid" | "selected" | "contradiction";

const anthropicModelUsageFields = [
  "inputTokens",
  "outputTokens",
  "cacheReadInputTokens",
  "cacheCreationInputTokens",
  "webSearchRequests",
  "costUSD",
  "contextWindow",
  "maxOutputTokens"
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function hasOwn(record: Record<string, unknown>, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, field);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return isNonNegativeFiniteNumber(value) && Number.isSafeInteger(value);
}

function hasOwnNonNegativeSafeInteger(record: Record<string, unknown>, field: string): boolean {
  return hasOwn(record, field) && isNonNegativeSafeInteger(record[field]);
}

function isAnthropicCacheCreation(value: unknown): boolean {
  return isPlainRecord(value)
    && hasOwnNonNegativeSafeInteger(value, "ephemeral_1h_input_tokens")
    && hasOwnNonNegativeSafeInteger(value, "ephemeral_5m_input_tokens");
}

function isAnthropicUsageIteration(value: unknown): boolean {
  if (!isPlainRecord(value)
    || !hasOwn(value, "type")
    || !hasOwn(value, "cache_creation")
    || !(value.cache_creation === null || isAnthropicCacheCreation(value.cache_creation))
    || !hasOwnNonNegativeSafeInteger(value, "cache_creation_input_tokens")
    || !hasOwnNonNegativeSafeInteger(value, "cache_read_input_tokens")
    || !hasOwnNonNegativeSafeInteger(value, "input_tokens")
    || !hasOwnNonNegativeSafeInteger(value, "output_tokens")) return false;
  if (value.type === "compaction") return true;
  return (value.type === "message" || value.type === "advisor_message" || value.type === "fallback_message")
    && hasOwn(value, "model")
    && isNonBlankString(value.model);
}

function isAnthropicUsage(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)
    || !hasOwn(value, "cache_creation")
    || !isAnthropicCacheCreation(value.cache_creation)
    || !hasOwnNonNegativeSafeInteger(value, "cache_creation_input_tokens")
    || !hasOwnNonNegativeSafeInteger(value, "cache_read_input_tokens")
    || !hasOwn(value, "inference_geo")
    || typeof value.inference_geo !== "string"
    || !hasOwnNonNegativeSafeInteger(value, "input_tokens")
    || !hasOwn(value, "iterations")
    || !Array.isArray(value.iterations)
    || !value.iterations.every(isAnthropicUsageIteration)
    || !hasOwnNonNegativeSafeInteger(value, "output_tokens")
    || !hasOwn(value, "output_tokens_details")
    || !isPlainRecord(value.output_tokens_details)
    || !hasOwnNonNegativeSafeInteger(value.output_tokens_details, "thinking_tokens")
    || !hasOwn(value, "server_tool_use")
    || !isPlainRecord(value.server_tool_use)
    || !hasOwnNonNegativeSafeInteger(value.server_tool_use, "web_fetch_requests")
    || !hasOwnNonNegativeSafeInteger(value.server_tool_use, "web_search_requests")
    || !hasOwn(value, "service_tier")
    || (value.service_tier !== "standard" && value.service_tier !== "priority" && value.service_tier !== "batch")
    || !hasOwn(value, "speed")
    || (value.speed !== "standard" && value.speed !== "fast")) return false;
  const outputTokens = value.output_tokens;
  const thinkingTokens = value.output_tokens_details.thinking_tokens;
  return typeof outputTokens === "number" && typeof thinkingTokens === "number" && thinkingTokens <= outputTokens;
}

function isAnthropicModelUsage(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  if (!anthropicModelUsageFields.every(field => hasOwn(value, field))) return false;
  if (!["inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "webSearchRequests"]
    .every(field => isNonNegativeSafeInteger(value[field]))) return false;
  if (!isNonNegativeFiniteNumber(value.costUSD)
    || !isNonNegativeSafeInteger(value.contextWindow)
    || value.contextWindow === 0
    || !isNonNegativeSafeInteger(value.maxOutputTokens)
    || value.maxOutputTokens === 0) return false;
  return ["canonicalModel", "provider"].every(field => (
    !hasOwn(value, field)
    || (typeof value[field] === "string" && value[field].trim() !== "")
  ));
}

function inspectAnthropicModelUsage(value: unknown, requestedModelId: string): AnthropicIdentityEvidence {
  if (!isPlainRecord(value)) return "invalid";
  const entries = Object.entries(value);
  let selected = false;
  let validSubstitute = false;
  let invalid = entries.length === 0;
  for (const [modelId, usage] of entries) {
    if (modelId.trim() === "" || !isAnthropicModelUsage(usage)) {
      invalid = true;
      continue;
    }
    if (modelId === requestedModelId) selected = true;
    else validSubstitute = true;
  }
  if (validSubstitute && !selected) return "contradiction";
  if (invalid) return "invalid";
  return selected ? "selected" : "invalid";
}

function observedAnthropicModel(envelope: Record<string, unknown>, requestedModelId: string): AnthropicIdentityInspection {
  const hasModel = hasOwn(envelope, "model");
  const hasModelUsage = hasOwn(envelope, "modelUsage");
  let model: AnthropicIdentityEvidence = "absent";
  if (hasModel) {
    model = typeof envelope.model !== "string" || envelope.model.trim() === ""
      ? "invalid"
      : envelope.model === requestedModelId ? "selected" : "contradiction";
  }

  let modelUsage: AnthropicIdentityEvidence = "absent";
  if (hasModelUsage) {
    modelUsage = inspectAnthropicModelUsage(envelope.modelUsage, requestedModelId);
  }

  if (model === "contradiction" || modelUsage === "contradiction") return "contradiction";
  if (model === "invalid" || modelUsage === "invalid") return "absent-or-invalid";
  return model === "selected" || modelUsage === "selected" ? "selected" : "absent-or-invalid";
}

function isPermissionDenial(value: unknown): boolean {
  return isPlainRecord(value)
    && hasOwn(value, "tool_name")
    && isNonBlankString(value.tool_name)
    && hasOwn(value, "tool_use_id")
    && isNonBlankString(value.tool_use_id)
    && hasOwn(value, "tool_input")
    && isPlainRecord(value.tool_input);
}

const terminalReasons = new Set([
  "blocking_limit", "rapid_refill_breaker", "prompt_too_long", "image_error", "model_error", "api_error",
  "malformed_tool_use_exhausted", "aborted_streaming", "aborted_tools", "stop_hook_prevented", "hook_stopped",
  "tool_deferred", "max_turns", "background_requested", "completed", "budget_exhausted",
  "structured_output_retry_exhausted", "tool_deferred_unavailable", "turn_setup_failed"
]);
const fastModeStates = new Set(["off", "cooldown", "on"]);
const fastModeDisabledReasons = new Set([
  "free", "preference", "extra_usage_disabled", "network_error", "unknown", "not_first_party", "disabled_by_env",
  "model_not_allowed", "sdk_opt_in_required", "pending"
]);

function isOptionalString(record: Record<string, unknown>, field: string): boolean {
  return !hasOwn(record, field) || typeof record[field] === "string";
}

function isOptionalNonNegativeNumber(record: Record<string, unknown>, field: string): boolean {
  return !hasOwn(record, field) || isNonNegativeFiniteNumber(record[field]);
}

function isOptionalNonNegativeSafeInteger(record: Record<string, unknown>, field: string): boolean {
  return !hasOwn(record, field) || isNonNegativeSafeInteger(record[field]);
}

function isAnthropicOrigin(value: unknown): boolean {
  if (!isPlainRecord(value) || !hasOwn(value, "kind")) return false;
  switch (value.kind) {
    case "human":
    case "coordinator":
    case "auto-continuation":
    case "observer-activity":
      return true;
    case "channel":
      return hasOwn(value, "server") && isNonBlankString(value.server);
    case "peer":
      return hasOwn(value, "from")
        && isNonBlankString(value.from)
        && isOptionalString(value, "name")
        && isOptionalString(value, "fromSession")
        && isOptionalString(value, "senderTaskId")
        && isOptionalString(value, "body")
        && (!hasOwn(value, "verifiedPeerPid")
          || (isNonNegativeSafeInteger(value.verifiedPeerPid) && value.verifiedPeerPid > 0));
    case "task-notification":
      return !hasOwn(value, "subkind") || value.subkind === "scheduled-trigger";
    case "observer":
      return hasOwn(value, "from")
        && isNonBlankString(value.from)
        && hasOwn(value, "senderTaskId")
        && isNonBlankString(value.senderTaskId);
    default:
      return false;
  }
}

function isValidOptionalAnthropicSuccessFields(envelope: Record<string, unknown>): boolean {
  for (const field of [
    "ttft_ms", "ttft_stream_ms", "time_to_request_ms", "time_to_request_from_spawn_ms"
  ]) {
    if (!isOptionalNonNegativeSafeInteger(envelope, field)) return false;
  }
  for (const field of ["request_sent_wall_ms", "time_origin_ms"]) {
    if (!isOptionalNonNegativeNumber(envelope, field)) return false;
  }
  if (!isOptionalString(envelope, "user_message_uuid")) return false;
  if (hasOwn(envelope, "warm_spare_claimed") && typeof envelope.warm_spare_claimed !== "boolean") return false;
  if (hasOwn(envelope, "api_error_status") && envelope.api_error_status !== null) return false;
  if (hasOwn(envelope, "deferred_tool_use")) {
    const deferred = envelope.deferred_tool_use;
    if (!isPlainRecord(deferred)
      || !hasOwn(deferred, "id")
      || !isNonBlankString(deferred.id)
      || !hasOwn(deferred, "name")
      || !isNonBlankString(deferred.name)
      || !hasOwn(deferred, "input")
      || !isPlainRecord(deferred.input)) return false;
  }
  if (hasOwn(envelope, "terminal_reason")
    && (typeof envelope.terminal_reason !== "string" || !terminalReasons.has(envelope.terminal_reason))) return false;
  if (hasOwn(envelope, "fast_mode_state")
    && (typeof envelope.fast_mode_state !== "string" || !fastModeStates.has(envelope.fast_mode_state))) return false;
  if (hasOwn(envelope, "fast_mode_disabled_reason")
    && (typeof envelope.fast_mode_disabled_reason !== "string" || !fastModeDisabledReasons.has(envelope.fast_mode_disabled_reason))) return false;
  return !hasOwn(envelope, "origin") || isAnthropicOrigin(envelope.origin);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
}

function isAnthropicSuccessEnvelope(envelope: Record<string, unknown>): envelope is Record<string, unknown> & { result: string } {
  return hasOwn(envelope, "type")
    && envelope.type === "result"
    && hasOwn(envelope, "subtype")
    && envelope.subtype === "success"
    && hasOwn(envelope, "duration_ms")
    && isNonNegativeSafeInteger(envelope.duration_ms)
    && hasOwn(envelope, "duration_api_ms")
    && isNonNegativeSafeInteger(envelope.duration_api_ms)
    && hasOwn(envelope, "is_error")
    && envelope.is_error === false
    && hasOwn(envelope, "num_turns")
    && isNonNegativeSafeInteger(envelope.num_turns)
    && envelope.num_turns > 0
    && hasOwn(envelope, "result")
    && typeof envelope.result === "string"
    && hasOwn(envelope, "stop_reason")
    && (envelope.stop_reason === null || typeof envelope.stop_reason === "string")
    && hasOwn(envelope, "total_cost_usd")
    && isNonNegativeFiniteNumber(envelope.total_cost_usd)
    && hasOwn(envelope, "usage")
    && isAnthropicUsage(envelope.usage)
    && hasOwn(envelope, "modelUsage")
    && isPlainRecord(envelope.modelUsage)
    && Object.entries(envelope.modelUsage).length > 0
    && Object.entries(envelope.modelUsage).every(([modelId, usage]) => modelId.trim() !== "" && isAnthropicModelUsage(usage))
    && hasOwn(envelope, "permission_denials")
    && Array.isArray(envelope.permission_denials)
    && envelope.permission_denials.every(isPermissionDenial)
    && hasOwn(envelope, "uuid")
    && isUuid(envelope.uuid)
    && hasOwn(envelope, "session_id")
    && isNonBlankString(envelope.session_id)
    && isValidOptionalAnthropicSuccessFields(envelope);
}

function processState(result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderInvocationResult["state"] | undefined {
  if (result.canceled) return "canceled";
  if (result.timedOut) return "timed-out";
  if (result.exitCode !== 0) return "failed";
  return undefined;
}

function structuredOutput(envelope: Record<string, unknown>): string | undefined {
  if (!hasOwn(envelope, "structured_output")) return undefined;
  const value = envelope.structured_output;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  try { return JSON.stringify(value); } catch { return undefined; }
}

export function createAnthropicAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    const versionResult = await context.runProcess({ command: "claude", args: ["--version"], cwd: context.cwd, timeoutMs: detectionTimeoutMs, ...(context.environment === undefined ? {} : { env: context.environment }) });
    if (versionResult.timedOut || versionResult.canceled) {
      return { provider: "anthropic", installed: false, auth: "unknown", recovery: ["retry"] };
    }
    if (versionResult.exitCode !== 0) {
      return { provider: "anthropic", installed: false, auth: "unknown", recovery: ["install-provider"] };
    }
    const authResult = await context.runProcess({ command: "claude", args: ["auth", "status"], cwd: context.cwd, timeoutMs: detectionTimeoutMs, ...(context.environment === undefined ? {} : { env: context.environment }) });
    if (authResult.timedOut || authResult.canceled) {
      const version = versionFrom(versionResult.stdout);
      return { provider: "anthropic", installed: true, auth: "unknown", ...(version === undefined ? {} : { version }), recovery: ["retry"] };
    }
    const parsedAuth = anthropicAuth(authResult.stdout);
    const version = versionFrom(versionResult.stdout);
    if (authResult.exitCode !== 0 && parsedAuth !== "unauthenticated") {
      return { provider: "anthropic", installed: true, auth: "unknown", ...(version === undefined ? {} : { version }), recovery: ["retry"] };
    }
    const auth = parsedAuth;
    return {
      provider: "anthropic",
      installed: true,
      auth,
      ...(version === undefined ? {} : { version }),
      recovery: auth === "authenticated" ? [] : ["authenticate"]
    };
  }

  async function invoke(request: ProviderInvocation): Promise<ProviderInvocationResult> {
      const base = { provider: "anthropic" as const, role: request.role, modelId: request.modelId };
      if (request.modelId.trim() === "") return { ...base, state: "failed", recovery: ["choose-model"] };
      const args = ["--print", "--model", request.modelId, "--output-format", "json"];
      if (request.outputSchema !== undefined) args.push("--json-schema", request.outputSchema);
      const allowedTools = request.readOnly
        ? request.role === "visionary" ? "Read,Glob,Grep,WebSearch,WebFetch" : "Read,Glob,Grep"
        : "Read,Glob,Grep,Edit,Write,Bash";
      args.push("--setting-sources", "", "--strict-mcp-config", "--tools", allowedTools);
      if (request.readOnly) args.push("--permission-mode", "plan");
      const result = await invokeProcess({ command: "claude", args, cwd: request.cwd, input: request.prompt, timeoutMs: request.timeoutMs, ...(request.environment === undefined ? {} : { env: { ...request.environment } }), ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }) });
      const state = processState(result);
      if (state !== undefined) return { ...base, state, recovery: ["retry"] };
      let parsed: unknown;
      try { parsed = JSON.parse(result.stdout); } catch {
        return { ...base, state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] };
      }
      const envelope = isPlainRecord(parsed) ? parsed : undefined;
      if (envelope === undefined
        || !hasOwn(envelope, "type")
        || envelope.type !== "result"
        || !hasOwn(envelope, "subtype")
        || envelope.subtype !== "success"
        || !hasOwn(envelope, "is_error")
        || envelope.is_error !== false) {
        return { ...base, state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] };
      }
      const identity = observedAnthropicModel(envelope, request.modelId);
      if (identity === "contradiction") return { ...base, state: "malformed-response", diagnostics: "provider-identity-mismatch", recovery: ["retry"] };
      if (hasOwn(envelope, "error") || hasOwn(envelope, "errors") || !isAnthropicSuccessEnvelope(envelope)) {
        return { ...base, state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] };
      }
      const output = request.outputSchema === undefined
        ? envelope.result.trim() !== "" ? envelope.result : undefined
        : structuredOutput(envelope);
      if (identity !== "selected" || output === undefined) return { ...base, state: "malformed-response", diagnostics: "provider-output-invalid", recovery: ["retry"] };
      return { ...base, observedModelId: request.modelId, state: "completed", output, usage: parseTokenUsage(envelope.usage) ?? estimateVisibleTextUsage(request.prompt, output), recovery: [] };
  }

  async function validateModel(modelId: string, options: { allowBillableProbe: boolean; context: ProviderContext }): Promise<ModelAccess> {
    if (modelId.trim() === "") return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const status = await detect(options.context);
    if (!status.installed) return { modelId, availability: "unavailable", recovery: status.recovery };
    if (status.auth !== "authenticated") return { modelId, availability: "unavailable", recovery: status.recovery };
    if (!isOfficialModel("anthropic", modelId)) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    if (!options.allowBillableProbe) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const probe = await invoke({ role: "auditor", modelId, cwd: options.context.cwd, prompt: verificationPrompt, timeoutMs: verificationTimeoutMs, readOnly: true, ...(options.context.environment === undefined ? {} : { environment: options.context.environment }) });
    if (probe.state !== "completed") return { modelId, availability: "unavailable", recovery: probe.recovery.length === 0 ? ["retry"] : probe.recovery };
    if (probe.observedModelId !== undefined && probe.observedModelId !== modelId) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    return probe.output === "OK"
      ? { modelId, availability: "verified", recovery: [] }
      : { modelId, availability: "unavailable", recovery: ["retry"] };
  }

  return { id: "anthropic", displayName: "Anthropic", detect, discoverModels() { return Promise.resolve([]); }, validateModel, invoke };
}

export const anthropicAdapter = createAnthropicAdapter();
