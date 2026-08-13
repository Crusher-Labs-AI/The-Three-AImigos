import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import type { ModelAccess, ProviderAdapter, ProviderContext, ProviderProcessRunner, ProviderStatus } from "./types.js";

const timeoutMs = 5_000;
export function createGoogleAntigravityAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    const result = await context.runProcess({ command: "agy", args: ["--version"], cwd: context.cwd, timeoutMs, ...(context.environment === undefined ? {} : { env: { ...context.environment } }) });
    const installed = result.exitCode === 0 && !result.timedOut && !result.canceled;
    return { provider: "google-antigravity", installed, auth: "unknown", health: "unavailable", recovery: result.timedOut || result.canceled ? ["retry"] : installed ? ["authenticate"] : ["install-provider"] };
  }
  return {
    id: "google-antigravity", displayName: "Google Antigravity", detect,
    discoverModels() { return Promise.resolve([]); },
    async validateModel(modelId, options): Promise<ModelAccess> { const status = await detect(options.context); return { modelId, availability: "unavailable", recovery: status.recovery.includes("retry") ? status.recovery : status.installed ? ["reconfigure-google-backend"] : ["install-provider"] }; },
    async invoke(request) {
      const base = { provider: "google-antigravity" as const, role: request.role, modelId: request.modelId };
      const help = await invokeProcess({ command: "agy", args: ["--help"], cwd: request.cwd, timeoutMs: Math.min(request.timeoutMs, timeoutMs), ...(request.environment === undefined ? {} : { env: { ...request.environment } }), ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }) });
      if (help.canceled) return { ...base, state: "canceled" as const, recovery: ["retry"] as const };
      if (help.timedOut) return { ...base, state: "timed-out" as const, recovery: ["retry"] as const };
      return { ...base, state: "unsupported-command-surface" as const, recovery: ["reconfigure-google-backend"] as const };
    }
  };
}
export const googleAntigravityAdapter = createGoogleAntigravityAdapter();
