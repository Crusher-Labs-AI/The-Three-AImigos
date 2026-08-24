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
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      if (record.loggedIn === true || record.authenticated === true) return "authenticated";
      if (record.loggedIn === false || record.authenticated === false) return "unauthenticated";
    }
  } catch {
    // Some CLI versions expose a short human-readable status.
  }
  if (/\b(not logged in|unauthenticated)\b/i.test(value)) return "unauthenticated";
  if (/\b(logged in|authenticated)\b/i.test(value)) return "authenticated";
  return "unknown";
}

function observedAnthropicModel(envelope: Record<string, unknown>, requestedModelId: string): string | undefined {
  const hasModel = Object.prototype.hasOwnProperty.call(envelope, "model");
  const hasModelUsage = Object.prototype.hasOwnProperty.call(envelope, "modelUsage");
  if (!hasModel && !hasModelUsage) return undefined;
  if (hasModel && (typeof envelope.model !== "string" || envelope.model.trim() === "" || envelope.model !== requestedModelId)) return undefined;
  if (hasModelUsage) {
    const modelUsage = envelope.modelUsage;
    if (!modelUsage || typeof modelUsage !== "object" || Array.isArray(modelUsage)) return undefined;
    const requestedUsage = (modelUsage as Record<string, unknown>)[requestedModelId];
    if (requestedUsage === null || typeof requestedUsage !== "object" || Array.isArray(requestedUsage)) return undefined;
  }
  return requestedModelId;
}

function processState(result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderInvocationResult["state"] | undefined {
  if (result.canceled) return "canceled";
  if (result.timedOut) return "timed-out";
  if (result.exitCode !== 0) return "failed";
  return undefined;
}

function structuredOutput(envelope: Record<string, unknown>): string | undefined {
  const value = envelope.structured_output;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  try { return JSON.stringify(value); } catch { return undefined; }
}

export function createAnthropicAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    const versionResult = await context.runProcess({ command: "claude", args: ["--version"], cwd: context.cwd, timeoutMs: detectionTimeoutMs, ...(context.environment === undefined ? {} : { env: context.environment }) });
    if (versionResult.exitCode !== 0 || versionResult.timedOut || versionResult.canceled) {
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
      try {
        const parsed: unknown = JSON.parse(result.stdout);
        const envelope = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : undefined;
        const success = envelope?.type === "result" && envelope.subtype === "success" && envelope.is_error === false;
        const output = !success
          ? undefined
          : request.outputSchema === undefined
            ? typeof envelope.result === "string" && envelope.result.trim() !== "" ? envelope.result : undefined
            : structuredOutput(envelope);
        // Claude Code 2.1.232 reports the selected model through `modelUsage`; auxiliary
        // models may also appear, so require the requested id rather than requiring one key.
        const observedModelId = envelope === undefined ? undefined : observedAnthropicModel(envelope, request.modelId);
        if (output === undefined || observedModelId === undefined) throw new Error("missing result");
        return { ...base, observedModelId, state: "completed", output, usage: parseTokenUsage(envelope?.usage) ?? estimateVisibleTextUsage(request.prompt, output), recovery: [] };
      } catch {
        return { ...base, state: "malformed-response", recovery: ["retry"] };
      }
  }

  async function validateModel(modelId: string, options: { allowBillableProbe: boolean; context: ProviderContext }): Promise<ModelAccess> {
    if (modelId.trim() === "") return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const status = await detect(options.context);
    if (!status.installed) return { modelId, availability: "unavailable", recovery: ["install-provider"] };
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
