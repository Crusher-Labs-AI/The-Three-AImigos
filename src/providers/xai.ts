import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import { isOfficialModel } from "../catalog/official-models.js";
import { estimateVisibleTextUsage, parseTokenUsage } from "./token-usage.js";
import type { ModelDescriptor, ProviderAdapter, ProviderContext, ProviderProcessRunner, ProviderStatus } from "./types.js";

const timeoutMs = 5_000;
const helpExposesModelsCommand = (help: string): boolean => {
  const lines = help.split(/\r?\n/);
  const commandsIndex = lines.indexOf("Commands:");
  if (commandsIndex < 0) return false;

  const entryIndex = commandsIndex + 1;
  const firstEntry = lines[entryIndex];
  if (firstEntry === undefined || /^[ \t]*$/.test(firstEntry)) return false;
  const indentation = firstEntry.match(/^([ \t]+)/)?.[1];
  if (indentation === undefined) return false;

  for (const line of lines.slice(entryIndex)) {
    if (/^[ \t]*$/.test(line) || /^[ \t]+/.exec(line)?.[0] !== indentation) return false;
    const entry = line.slice(indentation.length);
    const separator = /\t| {2,}/.exec(entry);
    if (separator === null) return false;
    const signature = entry.slice(0, separator.index);
    const description = entry.slice(separator.index + separator[0].length);
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(signature) || !/[A-Za-z0-9]/.test(description)) return false;
    if (signature === "models") return true;
  }
  return false;
};
export function createXAIAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> { const result = await context.runProcess({ command: "grok", args: ["--version"], cwd: context.cwd, timeoutMs, ...(context.environment === undefined ? {} : { env: { ...context.environment } }) }); const installed = result.exitCode === 0 && !result.timedOut && !result.canceled; return { provider: "xai", installed, auth: "unknown", health: installed ? "unavailable" : "optional-unavailable", recovery: result.timedOut || result.canceled ? ["retry"] : installed ? ["authenticate"] : ["continue-without-role"] }; }
  async function discoverModels(context: ProviderContext): Promise<ModelDescriptor[]> { const common = { cwd: context.cwd, timeoutMs, ...(context.environment === undefined ? {} : { env: { ...context.environment } }) }; const help = await context.runProcess({ command: "grok", args: ["--help"], ...common }); if (help.exitCode !== 0 || help.timedOut || help.canceled || !helpExposesModelsCommand(help.stdout)) return []; const result = await context.runProcess({ command: "grok", args: ["models"], ...common }); if (result.exitCode !== 0 || result.timedOut || result.canceled) return []; try { const parsed = JSON.parse(result.stdout) as { models?: unknown[] }; return (parsed.models ?? []).flatMap((value): ModelDescriptor[] => { if (!value || typeof value !== "object" || typeof (value as Record<string, unknown>).id !== "string") return []; const record = value as Record<string, unknown>; return [{ provider: "xai", id: record.id as string, displayName: typeof record.name === "string" ? record.name : record.id as string, availability: "known", capabilities: record.alias === true ? ["alias"] : [] }]; }); } catch { return []; } }
  return {
    id: "xai", displayName: "xAI", detect,
    discoverModels,
    async validateModel(modelId, options) {
      const normalizedModelId = modelId.trim();
      if (normalizedModelId === "" || normalizedModelId.startsWith("-") || !isOfficialModel("xai", modelId)) {
        return { modelId, availability: "unavailable", recovery: ["choose-model"] };
      }
      const status = await detect(options.context);
      if (!status.installed) return { modelId, availability: "unavailable", recovery: status.recovery };
      if (!options.allowBillableProbe) return { modelId, availability: "unavailable", recovery: status.recovery };
      const discovered = await discoverModels(options.context);
      return discovered.some(model => model.id === modelId)
        ? { modelId, availability: "verified", recovery: [] }
        : { modelId, availability: "unavailable", recovery: ["choose-model"] };
    },
    async invoke(request) { const base = { provider: "xai" as const, role: request.role, modelId: request.modelId }; const modelId = request.modelId.trim(); if (modelId === "" || modelId.startsWith("-")) return { ...base, state: "failed" as const, recovery: ["choose-model"] as const }; const common = { cwd: request.cwd, timeoutMs: request.timeoutMs, ...(request.environment === undefined ? {} : { env: { ...request.environment } }), ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }) }; const help = await invokeProcess({ command: "grok", args: ["--help"], ...common, timeoutMs: Math.min(request.timeoutMs, timeoutMs) }); if (help.canceled) return { ...base, state: "canceled" as const, recovery: ["retry"] as const }; if (help.timedOut) return { ...base, state: "timed-out" as const, recovery: ["retry"] as const }; if (help.exitCode !== 0 || request.readOnly || !/(?:^|\s)--model(?:\s|,|$)/m.test(help.stdout) || !/--output-format\b/.test(help.stdout)) return { ...base, state: "unsupported-command-surface" as const, recovery: ["continue-without-role"] as const }; const result = await invokeProcess({ command: "grok", args: ["--model", request.modelId, "--output-format", "json"], ...common, input: request.prompt }); if (result.canceled) return { ...base, state: "canceled" as const, recovery: ["retry"] as const }; if (result.timedOut) return { ...base, state: "timed-out" as const, recovery: ["retry"] as const }; if (result.exitCode !== 0) return { ...base, state: "failed" as const, recovery: ["retry"] as const }; try { const parsed = JSON.parse(result.stdout) as Record<string, unknown>; const observedModelId = typeof parsed.model === "string" && parsed.model.trim() !== "" ? parsed.model : undefined; if (typeof parsed.response !== "string" || !parsed.response.trim() || observedModelId === undefined) throw new Error(); return { ...base, observedModelId, state: "completed" as const, output: parsed.response, usage: parseTokenUsage(parsed.usage) ?? estimateVisibleTextUsage(request.prompt, parsed.response), recovery: [] }; } catch { return { ...base, state: "malformed-response" as const, recovery: ["retry"] as const }; } }
  };
}
export const xaiAdapter = createXAIAdapter();
