import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { runProcess as defaultRunProcess } from "../runtime/process-runner.js";
import { isOfficialModel } from "../catalog/official-models.js";
import { estimateVisibleTextUsage, parseTokenUsage, type ProviderTokenUsage } from "./token-usage.js";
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
const verificationTimeoutMs = 120_000;
const verificationPrompt = "Reply with exactly OK.";
const versionFrom = (value: string): string | undefined => value.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/)?.[0];

function openAIAuth(value: string): ProviderAuthentication {
  if (/\b(not logged in|unauthenticated)\b/i.test(value)) return "unauthenticated";
  if (/\b(logged in|authenticated)\b/i.test(value)) return "authenticated";
  return "unknown";
}

function processState(result: Awaited<ReturnType<ProviderProcessRunner>>): ProviderInvocationResult["state"] | undefined {
  if (result.canceled) return "canceled";
  if (result.timedOut) return "timed-out";
  if (result.exitCode !== 0) return "failed";
  return undefined;
}

type CodexOutput =
  | { state: "completed"; output: string; observedModelId?: string; usage?: ProviderTokenUsage }
  | { state: "failed" }
  | { state: "malformed-response"; receiptEligible: boolean; output?: string; observedModelId?: string; usage?: ProviderTokenUsage };

function malformedCodexOutput(receiptEligible: boolean, observedModelId?: string, usage?: ProviderTokenUsage, output?: string): CodexOutput {
  return {
    state: "malformed-response",
    receiptEligible,
    ...(output === undefined ? {} : { output }),
    ...(observedModelId === undefined ? {} : { observedModelId }),
    ...(usage === undefined ? {} : { usage })
  };
}

// A stream-level event type that names a failure or a model substitution is fatal.
const unsafeEventType = (value: unknown): boolean =>
  typeof value === "string" && /(error|fail|rerout|fallback|model[-_. ]?(?:switch|change))/i.test(value);

// Item-level fatality is limited to model-substitution signals. Codex reports ordinary,
// non-fatal diagnostics as an `error` item inside an otherwise successful turn -- for example
// "Skill descriptions were shortened to fit the skills context budget" -- and those must not
// invalidate a turn that still completes with exactly one agent message. A genuine failure
// still fails closed through `turn.failed`, a missing `turn.completed`, or a missing response.
const substitutionText = /(rerout|fallback|model[-_. ]?(?:switch|change))/i;
const substitutionSignal = (item: Record<string, unknown>): boolean =>
  (typeof item.type === "string" && substitutionText.test(item.type))
  || (typeof item.message === "string" && substitutionText.test(item.message));

function codexOutput(stdout: string): CodexOutput {
  let output: string | undefined;
  let observedModelId: string | undefined;
  let messageCount = 0;
  let turnCompleted = false;
  let turnFailed = false;
  let invalidOrder = false;
  let usage: ProviderTokenUsage | undefined;
  for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
    let parsed: unknown;
    try { parsed = JSON.parse(line); } catch { return malformedCodexOutput(false); }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return malformedCodexOutput(false);
    const event = parsed as Record<string, unknown>;
    if (typeof event.type !== "string" || event.type.trim() === "") return malformedCodexOutput(false);
    if (turnCompleted || turnFailed) invalidOrder = true;
    if (unsafeEventType(event.type)) turnFailed = true;
    if (event.type === "turn.completed") {
      if (turnCompleted || turnFailed) invalidOrder = true;
      turnCompleted = true;
      if (typeof event.model === "string" && event.model.trim() !== "") observedModelId = event.model;
      usage = parseTokenUsage(event.usage);
    }
    if (event.type === "turn.failed" || event.type === "turn.cancelled" || event.type === "turn.canceled" || event.type === "error") {
      if (turnCompleted || turnFailed) invalidOrder = true;
      turnFailed = true;
    }
    const item = event.item;
    if (item && typeof item === "object" && substitutionSignal(item as Record<string, unknown>)) turnFailed = true;
    if (event.type === "item.completed" && item && typeof item === "object") {
      const itemRecord = item as Record<string, unknown>;
      if (itemRecord.type === "agent_message" && typeof itemRecord.text === "string") {
        if (turnCompleted || turnFailed) invalidOrder = true;
        messageCount += 1;
        if (messageCount > 1) invalidOrder = true;
        output = itemRecord.text;
      }
    }
  }
  if (turnFailed) return { state: "failed" };
  if (invalidOrder || messageCount > 1 || (output !== undefined && output.trim() === "")) return malformedCodexOutput(false, observedModelId, usage);
  if (!turnCompleted || messageCount !== 1 || output === undefined) return malformedCodexOutput(true, observedModelId, usage, output);
  return { state: "completed", output, ...(observedModelId === undefined ? {} : { observedModelId }), ...(usage === undefined ? {} : { usage }) };
}

async function readProbeReceipt(path: string | undefined): Promise<string | undefined> {
  if (path === undefined) return undefined;
  try { return await readFile(path, "utf8"); } catch { return undefined; }
}

export function createOpenAIAdapter(invokeProcess: ProviderProcessRunner = defaultRunProcess): ProviderAdapter {
  async function detect(context: ProviderContext): Promise<ProviderStatus> {
    const versionResult = await context.runProcess({ command: "codex", args: ["--version"], cwd: context.cwd, timeoutMs: detectionTimeoutMs, ...(context.environment === undefined ? {} : { env: context.environment }) });
    if (versionResult.exitCode !== 0 || versionResult.timedOut || versionResult.canceled) {
      return { provider: "openai", installed: false, auth: "unknown", recovery: ["install-provider"] };
    }
    const authResult = await context.runProcess({ command: "codex", args: ["login", "status"], cwd: context.cwd, timeoutMs: detectionTimeoutMs, ...(context.environment === undefined ? {} : { env: context.environment }) });
    if (authResult.timedOut || authResult.canceled) {
      const version = versionFrom(versionResult.stdout);
      return { provider: "openai", installed: true, auth: "unknown", ...(version === undefined ? {} : { version }), recovery: ["retry"] };
    }
    const parsedAuth = openAIAuth(`${authResult.stdout}\n${authResult.stderr}`);
    const version = versionFrom(versionResult.stdout);
    if (authResult.exitCode !== 0 && parsedAuth !== "unauthenticated") {
      return { provider: "openai", installed: true, auth: "unknown", ...(version === undefined ? {} : { version }), recovery: ["retry"] };
    }
    const auth = parsedAuth;
    return { provider: "openai", installed: true, auth, ...(version === undefined ? {} : { version }), recovery: auth === "authenticated" ? [] : ["authenticate"] };
  }

  async function invoke(request: ProviderInvocation, options: { isolatedProbe?: boolean; outputLastMessagePath?: string } = {}): Promise<ProviderInvocationResult> {
      const base = { provider: "openai" as const, role: request.role, modelId: request.modelId };
      if (request.modelId.trim() === "") return { ...base, state: "failed", recovery: ["choose-model"] };
      const sandbox = request.readOnly ? "read-only" : "workspace-write";
      const probeArgs = options.isolatedProbe === true ? ["--skip-git-repo-check", "--ignore-user-config", "--ignore-rules"] : [];
      const receiptArgs = options.isolatedProbe === true && options.outputLastMessagePath !== undefined ? ["--output-last-message", options.outputLastMessagePath] : [];
      const result = await invokeProcess({ command: "codex", args: ["exec", ...probeArgs, ...receiptArgs, "--model", request.modelId, "--sandbox", sandbox, "--json", "-"], cwd: request.cwd, input: request.prompt, timeoutMs: request.timeoutMs, ...(request.environment === undefined ? {} : { env: { ...request.environment } }), ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }) });
      const state = processState(result);
      const receipt = await readProbeReceipt(options.outputLastMessagePath);
      try {
        const parsed = codexOutput(result.stdout);
        if (receipt !== undefined && "output" in parsed && parsed.output !== receipt) return { ...base, state: "malformed-response", recovery: ["retry"] };
        const receiptCompleted = receipt !== undefined && parsed.state === "malformed-response" && parsed.receiptEligible && (parsed.output === undefined || parsed.output === receipt);
        const completedIsAuthoritative = options.isolatedProbe === true && state !== "canceled" && (parsed.state === "completed" || receiptCompleted);
        if (state !== undefined && !completedIsAuthoritative) return { ...base, state, recovery: ["retry"] };
        if (receiptCompleted) return { ...base, ...(parsed.observedModelId === undefined ? {} : { observedModelId: parsed.observedModelId }), state: "completed", output: receipt, usage: parsed.usage ?? estimateVisibleTextUsage(request.prompt, receipt), recovery: [] };
        if (parsed.state !== "completed") return { ...base, state: parsed.state, recovery: ["retry"] };
        return { ...base, ...(parsed.observedModelId === undefined ? {} : { observedModelId: parsed.observedModelId }), state: "completed", output: parsed.output, usage: parsed.usage ?? estimateVisibleTextUsage(request.prompt, parsed.output), recovery: [] };
      } catch {
        if (state !== undefined) return { ...base, state, recovery: ["retry"] };
        return { ...base, state: "malformed-response", recovery: ["retry"] };
      }
  }

  async function validateModel(modelId: string, options: { allowBillableProbe: boolean; context: ProviderContext }): Promise<ModelAccess> {
    if (modelId.trim() === "") return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const status = await detect(options.context);
    if (!status.installed) return { modelId, availability: "unavailable", recovery: ["install-provider"] };
    if (status.auth !== "authenticated") return { modelId, availability: "unavailable", recovery: status.recovery };
    if (!isOfficialModel("openai", modelId)) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    if (!options.allowBillableProbe) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    const outputLastMessagePath = join(options.context.cwd, `.three-aimigos-codex-probe-${randomUUID()}.txt`);
    let probe: ProviderInvocationResult;
    try {
      probe = await invoke({ role: "auditor", modelId, cwd: options.context.cwd, prompt: verificationPrompt, timeoutMs: verificationTimeoutMs, readOnly: true, ...(options.context.environment === undefined ? {} : { environment: options.context.environment }) }, { isolatedProbe: true, outputLastMessagePath });
    } finally {
      try { await rm(outputLastMessagePath, { force: true }); } catch { /* the outer isolated-directory cleanup remains authoritative */ }
    }
    if (probe.state !== "completed") return { modelId, availability: "unavailable", recovery: probe.recovery.length === 0 ? ["retry"] : probe.recovery };
    if (probe.observedModelId !== undefined && probe.observedModelId !== modelId) return { modelId, availability: "unavailable", recovery: ["choose-model"] };
    return probe.output === "OK"
      ? { modelId, availability: "verified", recovery: [] }
      : { modelId, availability: "unavailable", recovery: ["retry"] };
  }

  return { id: "openai", displayName: "OpenAI", detect, discoverModels() { return Promise.resolve([]); }, validateModel, invoke };
}

export const openAIAdapter = createOpenAIAdapter();
