import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import type { ModelAccess, ProviderAdapter, ProviderContext, ProviderInvocationResult, ProviderProcessRunner, ProviderStatus } from "./types.js";

const timeoutMs = 5_000;
const versionFrom = (value: string): string | undefined => value.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)?.[0];
const requestOptions = (context: ProviderContext) => ({ cwd: context.cwd, timeoutMs, ...(context.environment === undefined ? {} : { env: { ...context.environment } }) });
const invocationState = (result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderInvocationResult["state"] | undefined => result.canceled ? "canceled" : result.timedOut ? "timed-out" : result.exitCode !== 0 ? "failed" : undefined;

export function createGoogleGeminiAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    const version = await context.runProcess({ command: "gemini", args: ["--version"], ...requestOptions(context) });
    if (version.exitCode !== 0 || version.timedOut || version.canceled) return { provider: "google-gemini", installed: false, auth: "unknown", health: "unavailable", recovery: ["install-provider"] };
    const auth = await context.runProcess({ command: "gemini", args: ["auth", "status"], ...requestOptions(context) });
    const authenticated = auth.exitCode === 0 && !auth.timedOut && !auth.canceled && !/not\s+(?:logged|authenticated)|unauthenticated/i.test(auth.stdout);
    const parsedVersion = versionFrom(version.stdout);
    return { provider: "google-gemini", installed: true, auth: authenticated ? "authenticated" : "unauthenticated", health: authenticated ? "healthy" : "unavailable", ...(parsedVersion === undefined ? {} : { version: parsedVersion }), recovery: authenticated ? [] : ["authenticate"] };
  }
  return {
    id: "google-gemini", displayName: "Google Gemini", detect,
    discoverModels() { return Promise.resolve([]); },
    async validateModel(modelId, options): Promise<ModelAccess> { const status = await detect(options.context); return status.health === "healthy" && modelId.trim() !== "" ? { modelId, availability: "known", recovery: [] } : { modelId, availability: "unavailable", recovery: modelId.trim() === "" ? ["choose-model"] : status.recovery }; },
    async invoke(request) {
      const base = { provider: "google-gemini" as const, role: request.role, modelId: request.modelId };
      if (request.modelId.trim() === "") return { ...base, state: "failed" as const, recovery: ["choose-model"] as const };
      const result = await invokeProcess({ command: "gemini", args: ["--model", request.modelId, "--output-format", "json"], cwd: request.cwd, input: request.prompt, timeoutMs: request.timeoutMs, ...(request.environment === undefined ? {} : { env: { ...request.environment } }), ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }) });
      const state = invocationState(result); if (state !== undefined) return { ...base, state, recovery: ["retry"] };
      try { const parsed: unknown = JSON.parse(result.stdout); const output = parsed && typeof parsed === "object" && typeof (parsed as Record<string, unknown>).response === "string" ? (parsed as { response: string }).response : undefined; if (!output?.trim()) throw new Error(); return { ...base, state: "completed" as const, output, recovery: [] }; } catch { return { ...base, state: "malformed-response" as const, recovery: ["retry"] }; }
    }
  };
}
export const googleGeminiAdapter = createGoogleGeminiAdapter();
