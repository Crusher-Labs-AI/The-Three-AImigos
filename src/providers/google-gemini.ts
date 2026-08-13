import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import type { ModelAccess, ProviderAdapter, ProviderContext, ProviderInvocationResult, ProviderProcessRunner, ProviderStatus } from "./types.js";

const timeoutMs = 5_000;
const versionFrom = (value: string): string | undefined => value.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)?.[0];
const requestOptions = (context: ProviderContext) => ({ cwd: context.cwd, timeoutMs, ...(context.environment === undefined ? {} : { env: { ...context.environment } }) });
const invocationState = (result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderInvocationResult["state"] | undefined => result.canceled ? "canceled" : result.timedOut ? "timed-out" : result.exitCode !== 0 ? "failed" : undefined;

export function createGoogleGeminiAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    const version = await context.runProcess({ command: "gemini", args: ["--version"], ...requestOptions(context) });
    if (version.timedOut || version.canceled) return { provider: "google-gemini", installed: false, auth: "unknown", health: "unavailable", recovery: ["retry"] };
    if (version.exitCode !== 0) return { provider: "google-gemini", installed: false, auth: "unknown", health: "unavailable", recovery: ["install-provider"] };
    const parsedVersion = versionFrom(version.stdout);
    return { provider: "google-gemini", installed: true, auth: "unknown", health: "unavailable", ...(parsedVersion === undefined ? {} : { version: parsedVersion }), recovery: ["authenticate"] };
  }
  return {
    id: "google-gemini", displayName: "Google Gemini", detect,
    discoverModels() { return Promise.resolve([]); },
    async validateModel(modelId, options): Promise<ModelAccess> { const normalizedModelId = modelId.trim(); if (normalizedModelId === "" || normalizedModelId.startsWith("-")) return { modelId, availability: "unavailable", recovery: ["choose-model"] }; const status = await detect(options.context); return status.health === "healthy" ? { modelId, availability: "known", recovery: [] } : { modelId, availability: "unavailable", recovery: status.recovery }; },
    async invoke(request) {
      const base = { provider: "google-gemini" as const, role: request.role, modelId: request.modelId };
      const modelId = request.modelId.trim();
      if (modelId === "" || modelId.startsWith("-")) return { ...base, state: "failed" as const, recovery: ["choose-model"] as const };
      const args = ["--prompt", "", "--model", request.modelId, "--output-format", "json", ...(request.readOnly ? ["--approval-mode", "plan"] : [])];
      const result = await invokeProcess({ command: "gemini", args, cwd: request.cwd, input: request.prompt, timeoutMs: request.timeoutMs, ...(request.environment === undefined ? {} : { env: { ...request.environment } }), ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }) });
      const state = invocationState(result); if (state !== undefined) return { ...base, state, recovery: ["retry"] };
      try { const parsed: unknown = JSON.parse(result.stdout); const record = parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : undefined; const output = typeof record?.response === "string" ? record.response : undefined; const observedModelId = typeof record?.model === "string" && record.model.trim() !== "" ? record.model : undefined; if (record === undefined || "error" in record || !output?.trim() || observedModelId === undefined) throw new Error(); return { ...base, observedModelId, state: "completed" as const, output, recovery: [] }; } catch { return { ...base, state: "malformed-response" as const, recovery: ["retry"] }; }
    }
  };
}
export const googleGeminiAdapter = createGoogleGeminiAdapter();
