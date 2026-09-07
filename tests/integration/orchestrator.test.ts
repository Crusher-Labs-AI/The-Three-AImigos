import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommanderError } from "commander";

import { createDefaultCliServices, runCli, type CliServices } from "../../src/cli.js";
import {
  presentWorkflowDisclosure,
  presentWorkflowResult,
  runStart,
  sanitizeTerminalText,
  type StartRequest
} from "../../src/application/start.js";
import { configPath, dashboardCurrentPath } from "../../src/config/paths.js";
import { ProjectConfigSchema, type ProjectConfig, type ProviderId, type RoleId } from "../../src/config/schema.js";
import { DashboardSnapshotSchema, type DashboardEvent } from "../../src/dashboard/contracts.js";
import { createDashboardObserver } from "../../src/dashboard/snapshot-store.js";
import type {
  CoordinatorHandoff,
  WorkflowDisclosure,
  WorkflowRequest,
  WorkflowResult
} from "../../src/orchestration/contracts.js";
import { WorkflowResultSchema } from "../../src/orchestration/contracts.js";
import { createDashboardEventEmitter, runWorkflow } from "../../src/orchestration/orchestrator.js";
import { createAnthropicAdapter } from "../../src/providers/anthropic.js";
import { createGoogleGeminiAdapter } from "../../src/providers/google-gemini.js";
import { ProviderDiagnosticCodeSchema } from "../../src/providers/diagnostics.js";
import { createOpenAIAdapter } from "../../src/providers/openai.js";
import { createProviderRegistry, type ProviderRegistry } from "../../src/providers/registry.js";
import type {
  ProviderAdapter,
  ProviderInvocation,
  ProviderInvocationResult
} from "../../src/providers/types.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function waitForTerminalDashboard(root: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
        await readFile(dashboardCurrentPath(root), "utf8")
      ) as unknown);
      if (snapshot.state !== "running") return;
    } catch {
      // The first atomic snapshot may not have been published yet.
    }
    await new Promise(resolveDelay => { setTimeout(resolveDelay, 10); });
  }
  throw new Error("Dashboard did not publish a terminal snapshot");
}

function config(profile: ProjectConfig["profile"] = "standard", overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  return ProjectConfigSchema.parse({
    schemaVersion: 1,
    profile,
    roles: {
      architect: { provider: "anthropic", model: "claude-opus-4-8", availability: "verified" },
      auditor: { provider: "openai", model: "gpt-5.5", availability: "verified" },
      visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" }
    },
    requireCrossProviderAuditor: true,
    maxAuditRounds: 2,
    retention: "summary",
    allowFullCouncil: true,
    ...overrides
  });
}

function request(projectConfig: ProjectConfig, overrides: Partial<WorkflowRequest> = {}): WorkflowRequest {
  const projectRoot = mkdtempSync(join(tmpdir(), "three-aimigos-workflow-"));
  roots.push(projectRoot);
  mkdirSync(join(projectRoot, "src"), { recursive: true });
  writeFileSync(join(projectRoot, "src", "index.ts"), "export {};\n", "utf8");
  return {
    runId: "run-fixture",
    config: projectConfig,
    objective: "Deliver the requested change",
    acceptanceCriteria: ["All requested behavior is verified"],
    projectRoot,
    permittedPaths: ["."],
    context: {
      entries: [{ kind: "repository", path: ".", roles: ["architect", "auditor", "visionary"] }],
      priorDecisions: []
    },
    capabilityNeeds: [],
    materialDeliverable: true,
    wholeRepository: true,
    deadlineMs: null,
    retryBudget: 0,
    ...overrides
  };
}

function roleOutput(role: RoleId, options: {
  verdict?: "APPROVED" | "CHANGES_REQUIRED" | "BLOCKED";
  result?: string;
  evidence?: string[];
  risks?: string[];
  nextAction?: string;
  files?: string[];
  verification?: string[];
} = {}): string {
  return JSON.stringify({
    role,
    result: options.result ?? `${role} result`,
    evidence: options.evidence ?? [`${role} evidence`],
    assumptions: [],
    risks: options.risks ?? [],
    confidence: "high",
    nextAction: options.nextAction ?? "Continue",
    files: options.files ?? ["src/index.ts"],
    verification: options.verification ?? [`${role} verification`],
    ...(role === "auditor" ? { verdict: options.verdict ?? "APPROVED" } : {})
  });
}

function roleRequestFromPrompt(prompt: string): Record<string, unknown> {
  const decoded = JSON.parse(prompt) as Record<string, unknown>;
  return "request" in decoded
    ? decoded.request as Record<string, unknown>
    : decoded;
}

type InvokeHandler = (
  provider: ProviderId,
  invocation: ProviderInvocation
) => Promise<ProviderInvocationResult>;

function registryFor(handler: InvokeHandler): ProviderRegistry {
  const providers = ["anthropic", "openai", "google-gemini"] as const;
  const adapters = providers.map((provider): ProviderAdapter => ({
    id: provider,
    displayName: provider,
    detect: vi.fn(),
    discoverModels: vi.fn(),
    validateModel: vi.fn(),
    invoke: invocation => handler(provider, invocation)
  }));
  return createProviderRegistry(adapters);
}

function completed(
  provider: ProviderId,
  invocation: ProviderInvocation,
  output: string = roleOutput(invocation.role)
): ProviderInvocationResult {
  return {
    provider,
    role: invocation.role,
    modelId: invocation.modelId,
    observedModelId: invocation.modelId,
    state: "completed",
    output,
    recovery: []
  };
}

function emptyResult(state: WorkflowResult["state"] = "completed"): WorkflowResult {
  return {
    runId: "run-cli",
    profile: "standard",
    state,
    auditRounds: 0,
    responses: [],
    disagreements: [],
    providerCalls: [],
    recovery: []
  };
}

function resultForCli(): WorkflowResult {
  return {
    runId: "run-cli",
    profile: "standard",
    state: "completed",
    auditRounds: 0,
    responses: [{
      role: "architect",
      result: "Implemented the requested change",
      evidence: ["src/index.ts updated"],
      assumptions: [],
      risks: ["No integration environment was available"],
      confidence: "high",
      nextAction: "Review the change",
      files: ["src/index.ts"],
      verification: ["npm test"]
    }],
    disagreements: [],
    providerCalls: [],
    recovery: []
  };
}

async function renderCliStartResponse(response: WorkflowResult["responses"][number]): Promise<{ exitCode: number; output: string }> {
  const result = resultForCli();
  result.responses = [response];
  const services = {
    doctor: vi.fn(),
    status: vi.fn(),
    refreshModels: vi.fn(),
    start: vi.fn(() => Promise.resolve(result))
  } as unknown as CliServices;
  const output: string[] = [];
  const exitCode = await runCli(["start", "Render terminal response", "--path", "src/index.ts"], {
    services,
    writeOut: value => output.push(value)
  });
  return { exitCode, output: output.join("") };
}

describe("workflow orchestration", () => {
  it("limits Architect-Auditor correction to exactly two rounds and keeps every audit read-only", async () => {
    const invocations: ProviderInvocation[] = [];
    const registry = registryFor((provider, invocation) => {
      invocations.push(invocation);
      return Promise.resolve(completed(provider, invocation, roleOutput(
        invocation.role,
        invocation.role === "auditor" ? { verdict: "CHANGES_REQUIRED" } : {}
      )));
    });

    const result = await runWorkflow(request(config()), { registry, disclose: vi.fn() });

    expect(result.auditRounds).toBe(2);
    expect(result.state).toBe("user-decision-required");
    expect(invocations.filter(call => call.role === "architect")).toHaveLength(3);
    expect(invocations.filter(call => call.role === "auditor")).toHaveLength(3);
    expect(invocations.filter(call => call.role === "auditor").every(call => call.readOnly)).toBe(true);
    expect(invocations.filter(call => call.role === "architect").every(call => !call.readOnly)).toBe(true);
  });

  it("routes Standard through Architect first, adds Visionary only for declared needs, and audits material work", async () => {
    const roles: RoleId[] = [];
    const registry = registryFor((provider, invocation) => {
      roles.push(invocation.role);
      return Promise.resolve(completed(provider, invocation));
    });

    const withVisionary = await runWorkflow(request(config(), {
      capabilityNeeds: ["research"]
    }), { registry, disclose: vi.fn() });
    expect(withVisionary.state).toBe("completed");
    expect(roles).toEqual(["architect", "visionary", "auditor"]);

    roles.length = 0;
    const architectOnly = await runWorkflow(request(config(), {
      materialDeliverable: false,
      capabilityNeeds: []
    }), { registry, disclose: vi.fn() });
    expect(architectOnly.state).toBe("completed");
    expect(roles).toEqual(["architect"]);
  });

  it("completes a workflow when an adapter returns validated normalized usage", async () => {
    const registry = registryFor((provider, invocation) => Promise.resolve({
      ...completed(provider, invocation),
      usage: {
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 14,
        reporting: "exact"
      }
    }));

    const result = await runWorkflow(request(config("focused"), {
      focusedRole: "architect"
    }), { registry, disclose: vi.fn() });

    expect(result).toMatchObject({
      state: "completed",
      recovery: [],
      responses: [{ role: "architect", result: "architect result" }]
    });
  });

  const invalidCompletedResultCases = [
    ...ProviderDiagnosticCodeSchema.options.map(diagnostics => ({
      name: `diagnostic ${diagnostics}`,
      result: (provider: ProviderId, invocation: ProviderInvocation): ProviderInvocationResult => ({
        ...completed(provider, invocation),
        diagnostics
      })
    })),
    {
      name: "missing output",
      result: (provider: ProviderId, invocation: ProviderInvocation): ProviderInvocationResult => {
        const result = completed(provider, invocation);
        delete result.output;
        return result;
      }
    },
    {
      name: "blank output",
      result: (provider: ProviderId, invocation: ProviderInvocation): ProviderInvocationResult => ({
        ...completed(provider, invocation),
        output: "  \n\t "
      })
    },
    {
      name: "nonempty recovery",
      result: (provider: ProviderId, invocation: ProviderInvocation): ProviderInvocationResult => ({
        ...completed(provider, invocation),
        recovery: ["retry"]
      })
    }
  ];

  it.each(invalidCompletedResultCases)("rejects a completed result with $name as an invalid provider result", async ({ result: invalidResult }) => {
    const summaries: unknown[] = [];
    const events: DashboardEvent[] = [];
    const workflow = request(config("focused"), { focusedRole: "architect" });
    const observe = createDashboardObserver(workflow.projectRoot, workflow);
    const registry = registryFor((provider, invocation) => Promise.resolve(invalidResult(provider, invocation)));

    const result = await runWorkflow(workflow, {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: event => {
        events.push(event);
        return observe(event);
      }
    });

    expect(result).toMatchObject({ state: "malformed-response", responses: [] });
    expect(events.filter(event => event.type === "provider-call-completed" || event.type === "role-completed")).toEqual([]);
    await waitForTerminalDashboard(workflow.projectRoot);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(workflow.projectRoot), "utf8")
    ) as unknown);
    expect(snapshot.activity.filter(activity => activity.type === "provider-call-failed" || activity.type === "role-failed"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ role: "architect", state: "malformed-response", diagnostic: "provider-result-invalid" }),
        expect.objectContaining({ role: "architect", state: "malformed-response", diagnostic: "provider-result-invalid" })
      ]));
    expect(snapshot.activity.filter(activity => activity.type === "provider-call-completed" || activity.type === "role-completed")).toEqual([]);
    expect(summaries).toEqual([expect.objectContaining({
      diagnostics: [expect.objectContaining({
        role: "architect",
        provider: "anthropic",
        model: "claude-opus-4-8",
        phase: "execution",
        state: "malformed-response",
        code: "provider-result-invalid"
      })]
    })]);
  });

  it("accounts for every dispatched provider call when a later call times out", async () => {
    const invocations: ProviderInvocation[] = [];
    const summaries: unknown[] = [];
    const events: DashboardEvent[] = [];
    const registry = registryFor((provider, invocation) => {
      invocations.push(invocation);
      if (invocation.role === "architect") {
        return Promise.resolve({
          ...completed(provider, invocation),
          usage: {
            inputTokens: 10,
            outputTokens: 4,
            totalTokens: 14,
            reporting: "exact"
          }
        });
      }
      return Promise.resolve({
        provider,
        role: invocation.role,
        modelId: invocation.modelId,
        observedModelId: invocation.modelId,
        state: "timed-out",
        recovery: ["retry"]
      });
    });

    const result = await runWorkflow(request(config()), {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: event => { events.push(event); }
    });

    expect(result.state).toBe("timed-out");
    expect(invocations.map(invocation => invocation.role)).toEqual(["architect", "auditor"]);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      usage: {
        reporting: "not-reported",
        coverage: {
          completeInvocations: 1,
          totalInvocations: 2
        }
      }
    });
    expect(events.find(event => event.type === "role-failed")).toMatchObject({
      type: "role-failed",
      role: "auditor",
      state: "timed-out",
      usage: { reporting: "not-reported" }
    });
  });

  it("shows the failed role and quota cause through start even when retention is disabled", async () => {
    const projectConfig = config("focused", { retention: "none" });
    const workflow = request(projectConfig, { focusedRole: "visionary" });
    const invoke = vi.fn((provider: ProviderId, invocation: ProviderInvocation) => Promise.resolve({
      provider, role: invocation.role, modelId: invocation.modelId,
      state: "failed" as const, diagnostics: "gemini-exit-quota" as const,
      recovery: ["stop", "reconfigure-role"] as const
    }));
    const result = await runStart(workflow.projectRoot, {
      objective: "Check readiness", acceptanceCriteria: [], paths: [], capabilityNeeds: [],
      materialDeliverable: false, wholeRepository: true, focusedRole: "visionary"
    }, {
      loadConfig: () => Promise.resolve(projectConfig), registry: registryFor(invoke), disclose: vi.fn()
    });
    expect(result).toMatchObject({ diagnostics: [{
      role: "visionary", provider: "google-gemini", model: "gemini-3.5-flash",
      phase: "analysis", state: "failed", code: "gemini-exit-quota"
    }] });
    const output: string[] = [];
    expect(await runCli(["start", "Check readiness", "--whole-repository", "--role", "visionary"], {
      services: { start: () => Promise.resolve(result) } as unknown as CliServices,
      writeOut: value => output.push(value)
    })).toBe(1);
    expect(output.join("")).toContain("Visionary: google-gemini / gemini-3.5-flash (analysis): gemini-exit-quota");
    expect(output.join("")).toContain("Quota exhausted. Restore quota or use three-aimigos configure to choose an available model before retrying.");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([[undefined, 300_000], [90, 90_000]] as const)("bounds provider calls with timeout %s", async (timeoutSeconds, expectedMs) => {
    const projectConfig = config("focused", { retention: "none" });
    const workflow = request(projectConfig, { focusedRole: "visionary" });
    const invoke = vi.fn((provider: ProviderId, invocation: ProviderInvocation) => Promise.resolve({
      provider, role: invocation.role, modelId: invocation.modelId,
      state: "timed-out" as const, recovery: ["stop"] as const
    }));
    const services = { start: (input: unknown) => runStart(workflow.projectRoot, input, {
      loadConfig: () => Promise.resolve(projectConfig), registry: registryFor(invoke), disclose: vi.fn()
    }) } as unknown as CliServices;
    const args = ["start", "Check readiness", "--whole-repository", "--role", "visionary",
      ...(timeoutSeconds === undefined ? [] : ["--timeout-seconds", String(timeoutSeconds)])];
    expect(await runCli(args, { services, writeOut: vi.fn() })).toBe(1);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0]?.[1].timeoutMs).toBe(expectedMs);
  });

  it.each(["0", "-1", "NaN", "1.5", "86401"])("rejects invalid timeout %s before provider dispatch", async timeout => {
    const start = vi.fn();
    const services = { start } as unknown as CliServices;
    expect(await runCli(["start", "Check", "--whole-repository", "--timeout-seconds", timeout], {
      services, writeOut: vi.fn()
    })).toBe(2);
    expect(start).not.toHaveBeenCalled();
  });

  it("retains an allowlisted provider diagnostic in failed dashboard activity and the summary", async () => {
    const summaries: unknown[] = [];
    const workflow = request(config("focused"), { focusedRole: "architect" });
    const observe = createDashboardObserver(workflow.projectRoot, workflow);
    const registry = registryFor((provider, invocation) => Promise.resolve({
      provider,
      role: invocation.role,
      modelId: invocation.modelId,
      observedModelId: invocation.modelId,
      state: "failed",
      diagnostics: "provider-invocation-failed",
      recovery: ["retry"]
    }));

    const result = await runWorkflow(workflow, {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: observe
    });

    expect(result.state).toBe("failed");
    await waitForTerminalDashboard(workflow.projectRoot);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(workflow.projectRoot), "utf8")
    ) as unknown);
    expect(snapshot.activity.filter(activity => activity.type === "provider-call-failed" || activity.type === "role-failed"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ state: "failed", diagnostic: "provider-invocation-failed" }),
        expect.objectContaining({ state: "failed", diagnostic: "provider-invocation-failed" })
      ]));
    expect(summaries).toEqual([expect.objectContaining({
      diagnostics: [expect.objectContaining({
        role: "architect",
        provider: "anthropic",
        model: "claude-opus-4-8",
        phase: "execution",
        state: "failed",
        code: "provider-invocation-failed"
      })]
    })]);
  });

  it("persists the generic invocation diagnostic for an OpenAI nonzero process result", async () => {
    const summaries: unknown[] = [];
    const workflow = request(config("focused"), { focusedRole: "auditor" });
    const observe = createDashboardObserver(workflow.projectRoot, workflow);
    const openai = createOpenAIAdapter(() => Promise.resolve({
      exitCode: 3,
      stdout: "",
      stderr: "must-not-persist",
      timedOut: false,
      canceled: false
    }));
    const registry = registryFor((provider, invocation) => provider === "openai"
      ? openai.invoke(invocation)
      : Promise.resolve(completed(provider, invocation)));

    const result = await runWorkflow(workflow, {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: observe
    });

    expect(result.state).toBe("failed");
    await waitForTerminalDashboard(workflow.projectRoot);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(workflow.projectRoot), "utf8")
    ) as unknown);
    expect(snapshot.activity.filter(activity => activity.type === "provider-call-failed" || activity.type === "role-failed"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ state: "failed", diagnostic: "provider-invocation-failed" }),
        expect.objectContaining({ state: "failed", diagnostic: "provider-invocation-failed" })
      ]));
    expect(summaries).toEqual([expect.objectContaining({
      diagnostics: [expect.objectContaining({
        role: "auditor",
        provider: "openai",
        model: "gpt-5.5",
        phase: "review",
        state: "failed",
        code: "provider-invocation-failed"
      })]
    })]);
    expect(JSON.stringify({ snapshot, summaries })).not.toContain("must-not-persist");
  });

  it("persists the safe output diagnostic for a real Gemini error envelope without its message", async () => {
    const deniedMessage = "denied Gemini provider detail";
    const summaries: unknown[] = [];
    const workflow = request(config("focused"), { focusedRole: "visionary" });
    const observe = createDashboardObserver(workflow.projectRoot, workflow);
    const gemini = createGoogleGeminiAdapter(() => Promise.resolve({
      exitCode: 0,
      stdout: JSON.stringify({ response: "partial", error: { message: deniedMessage } }),
      stderr: "",
      timedOut: false,
      canceled: false
    }));
    const registry = registryFor((provider, invocation) => provider === "google-gemini"
      ? gemini.invoke(invocation)
      : Promise.resolve(completed(provider, invocation)));

    const result = await runWorkflow(workflow, {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: observe
    });

    expect(result).toMatchObject({ state: "malformed-response", responses: [] });
    await waitForTerminalDashboard(workflow.projectRoot);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(workflow.projectRoot), "utf8")
    ) as unknown);
    expect(snapshot.activity.filter(activity => activity.type === "provider-call-failed" || activity.type === "role-failed"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ role: "visionary", state: "malformed-response", diagnostic: "provider-output-invalid" }),
        expect.objectContaining({ role: "visionary", state: "malformed-response", diagnostic: "provider-output-invalid" })
      ]));
    expect(summaries).toEqual([expect.objectContaining({
      diagnostics: [expect.objectContaining({ role: "visionary", provider: "google-gemini", model: "gemini-3.5-flash", state: "malformed-response", code: "provider-output-invalid" })]
    })]);
    expect(JSON.stringify({ result, snapshot, summaries })).not.toContain(deniedMessage);
  });

  it("persists a real Anthropic identity contradiction without its model text", async () => {
    const substitute = "claude-substitute-identity-secret";
    const summaries: unknown[] = [];
    const workflow = request(config("focused"), { focusedRole: "architect" });
    const observe = createDashboardObserver(workflow.projectRoot, workflow);
    const anthropic = createAnthropicAdapter(() => Promise.resolve({
      exitCode: 0,
      stdout: JSON.stringify({
        type: "result", subtype: "success", is_error: false, model: substitute, result: "raw response",
        modelUsage: { "claude-opus-4-8": { inputTokens: 1, outputTokens: 1 } },
        structured_output: { role: "architect" }
      }),
      stderr: "",
      timedOut: false,
      canceled: false
    }));
    const registry = registryFor((provider, invocation) => provider === "anthropic"
      ? anthropic.invoke(invocation)
      : Promise.resolve(completed(provider, invocation)));

    const result = await runWorkflow(workflow, {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: observe
    });

    expect(result).toMatchObject({ state: "malformed-response", responses: [] });
    await waitForTerminalDashboard(workflow.projectRoot);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(workflow.projectRoot), "utf8")
    ) as unknown);
    expect(snapshot.activity.filter(activity => activity.type === "provider-call-failed" || activity.type === "role-failed"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ role: "architect", state: "malformed-response", diagnostic: "provider-identity-mismatch" }),
        expect.objectContaining({ role: "architect", state: "malformed-response", diagnostic: "provider-identity-mismatch" })
      ]));
    expect(summaries).toEqual([expect.objectContaining({
      diagnostics: [expect.objectContaining({ role: "architect", provider: "anthropic", model: "claude-opus-4-8", state: "malformed-response", code: "provider-identity-mismatch" })]
    })]);
    expect(JSON.stringify({ result, snapshot, summaries })).not.toContain(substitute);
  });

  it("persists a real Anthropic invalid output without its raw envelope text", async () => {
    const rawOutput = "Anthropic raw output secret";
    const summaries: unknown[] = [];
    const workflow = request(config("focused"), { focusedRole: "architect" });
    const observe = createDashboardObserver(workflow.projectRoot, workflow);
    const anthropic = createAnthropicAdapter(() => Promise.resolve({
      exitCode: 0,
      stdout: JSON.stringify({
        type: "result", subtype: "success", is_error: false, model: "claude-opus-4-8", result: rawOutput,
        modelUsage: { "claude-opus-4-8": { inputTokens: 1, outputTokens: 1 } },
        structured_output: "not-an-object"
      }),
      stderr: "",
      timedOut: false,
      canceled: false
    }));
    const registry = registryFor((provider, invocation) => provider === "anthropic"
      ? anthropic.invoke(invocation)
      : Promise.resolve(completed(provider, invocation)));

    const result = await runWorkflow(workflow, {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: observe
    });

    expect(result).toMatchObject({ state: "malformed-response", responses: [] });
    await waitForTerminalDashboard(workflow.projectRoot);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(workflow.projectRoot), "utf8")
    ) as unknown);
    expect(snapshot.activity.filter(activity => activity.type === "provider-call-failed" || activity.type === "role-failed"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ role: "architect", state: "malformed-response", diagnostic: "provider-output-invalid" }),
        expect.objectContaining({ role: "architect", state: "malformed-response", diagnostic: "provider-output-invalid" })
      ]));
    expect(summaries).toEqual([expect.objectContaining({
      diagnostics: [expect.objectContaining({ role: "architect", provider: "anthropic", model: "claude-opus-4-8", state: "malformed-response", code: "provider-output-invalid" })]
    })]);
    expect(JSON.stringify({ result, snapshot, summaries })).not.toContain(rawOutput);
  });

  it("replaces arbitrary provider diagnostic text without persisting it", async () => {
    const diagnosticText = "Authorization: Bearer adapter-diagnostic-secret";
    const summaries: unknown[] = [];
    const events: DashboardEvent[] = [];
    const registry = registryFor((provider, invocation) => Promise.resolve({
      provider,
      role: invocation.role,
      modelId: invocation.modelId,
      observedModelId: invocation.modelId,
      state: "failed",
      diagnostics: diagnosticText,
      recovery: ["retry"]
    } as unknown as ProviderInvocationResult));

    const result = await runWorkflow(request(config("focused"), {
      focusedRole: "architect"
    }), {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: event => { events.push(event); }
    });

    expect(result.state).toBe("malformed-response");
    expect(events.filter(event => event.type === "provider-call-failed" || event.type === "role-failed"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ diagnostic: "provider-result-invalid" }),
        expect.objectContaining({ diagnostic: "provider-result-invalid" })
      ]));
    expect(summaries).toEqual([expect.objectContaining({
      diagnostics: [expect.objectContaining({ code: "provider-result-invalid" })]
    })]);
    expect(JSON.stringify({ events, summaries })).not.toContain(diagnosticText);
  });

  it("sorts retained Full Council failure diagnostics by role despite concurrent completion", async () => {
    const summaries: unknown[] = [];
    const events: DashboardEvent[] = [];
    const workflow = request(config("full-council"));
    const observe = createDashboardObserver(workflow.projectRoot, workflow);
    const delays: Record<RoleId, number> = { architect: 30, auditor: 10, visionary: 20 };
    const diagnostics: Record<RoleId, "provider-invocation-failed" | "provider-output-invalid" | "role-response-invalid"> = {
      architect: "role-response-invalid",
      auditor: "provider-output-invalid",
      visionary: "provider-invocation-failed"
    };
    const registry = registryFor((provider, invocation) => new Promise(resolve => {
      setTimeout(() => {
        resolve({
          provider,
          role: invocation.role,
          modelId: invocation.modelId,
          observedModelId: invocation.modelId,
          state: "failed",
          diagnostics: diagnostics[invocation.role],
          recovery: ["retry"]
        });
      }, delays[invocation.role]);
    }));

    const result = await runWorkflow(workflow, {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      },
      onEvent: event => {
        events.push(event);
        return observe(event);
      }
    });

    expect(result.state).toBe("failed");
    await waitForTerminalDashboard(workflow.projectRoot);
    expect(events.filter(event => event.type === "provider-call-failed" || event.type === "role-failed")
      .map(event => `${event.type}:${event.role}`))
      .toEqual([
        "provider-call-failed:architect",
        "role-failed:architect",
        "provider-call-failed:auditor",
        "role-failed:auditor",
        "provider-call-failed:visionary",
        "role-failed:visionary"
      ]);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(workflow.projectRoot), "utf8")
    ) as unknown);
    expect(snapshot.activity.filter(activity => activity.type === "provider-call-failed" || activity.type === "role-failed")
      .map(activity => `${activity.type}:${activity.role ?? "unknown"}`))
      .toEqual([
        "provider-call-failed:architect",
        "role-failed:architect",
        "provider-call-failed:auditor",
        "role-failed:auditor",
        "provider-call-failed:visionary",
        "role-failed:visionary"
      ]);
    expect(summaries).toEqual([expect.objectContaining({
      diagnostics: [
        expect.objectContaining({ role: "architect", code: "role-response-invalid" }),
        expect.objectContaining({ role: "auditor", code: "provider-output-invalid" }),
        expect.objectContaining({ role: "visionary", code: "provider-invocation-failed" })
      ]
    })]);
  });

  it("retains valid usage reported by a dispatched provider failure", async () => {
    const invocations: ProviderInvocation[] = [];
    const summaries: unknown[] = [];
    const registry = registryFor((provider, invocation) => {
      invocations.push(invocation);
      return Promise.resolve({
        provider,
        role: invocation.role,
        modelId: invocation.modelId,
        observedModelId: invocation.modelId,
        state: "timed-out",
        recovery: ["retry"],
        usage: {
          inputTokens: 6,
          outputTokens: 2,
          totalTokens: 8,
          reporting: "exact"
        }
      });
    });

    const result = await runWorkflow(request(config("focused"), {
      focusedRole: "architect"
    }), {
      registry,
      disclose: vi.fn(),
      recordRunSummary: (_root, summary) => {
        summaries.push(summary);
        return Promise.resolve();
      }
    });

    expect(result.state).toBe("timed-out");
    expect(invocations).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      usage: {
        inputTokens: 6,
        outputTokens: 2,
        totalTokens: 8,
        reporting: "exact",
        coverage: {
          completeInvocations: 1,
          totalInvocations: 1
        }
      }
    });
  });

  it("emits ordered workflow, role, handoff, audit, correction, and completion events", async () => {
    const events: DashboardEvent[] = [];
    let auditorCalls = 0;
    const registry = registryFor((provider, invocation) => {
      const verdict = invocation.role === "auditor"
        ? (++auditorCalls === 1 ? "CHANGES_REQUIRED" : "APPROVED")
        : undefined;
      return Promise.resolve({
        ...completed(provider, invocation, roleOutput(invocation.role, verdict === undefined ? {} : { verdict })),
        usage: {
          inputTokens: 10,
          outputTokens: 4,
          totalTokens: 14,
          reporting: "exact"
        }
      });
    });

    const result = await runWorkflow(request(config()), {
      registry,
      disclose: vi.fn(),
      onEvent: event => { events.push(event); }
    });

    expect(result.state).toBe("completed");
    expect(result.auditRounds).toBe(1);
    expect(result.responses.at(-1)).toMatchObject({ role: "auditor", verdict: "APPROVED" });
    expect(events.map(event => event.type)).toEqual([
      "workflow-started",
      "role-started",
      "provider-call-started",
      "provider-call-completed",
      "role-completed",
      "role-started",
      "provider-call-started",
      "provider-call-completed",
      "role-completed",
      "audit-verdict",
      "handoff-recorded",
      "correction-started",
      "role-started",
      "provider-call-started",
      "provider-call-completed",
      "role-completed",
      "role-started",
      "provider-call-started",
      "provider-call-completed",
      "role-completed",
      "audit-verdict",
      "workflow-completed"
    ]);
    expect(events.filter(event => event.type === "role-completed")).toHaveLength(4);
    expect(events.find(event => event.type === "handoff-recorded")).toMatchObject({ source: "auditor" });
    expect(events.filter(event => event.type === "audit-verdict")).toEqual([
      expect.objectContaining({ verdict: "CHANGES_REQUIRED", round: 0 }),
      expect.objectContaining({ verdict: "APPROVED", round: 1 })
    ]);
    expect(events.every(event => Object.isFrozen(event))).toBe(true);
  });

  it("keeps observer failures from changing or repeating workflow results", async () => {
    let providerCalls = 0;
    let observerCalls = 0;
    const registry = registryFor((provider, invocation) => {
      providerCalls += 1;
      return Promise.resolve(completed(provider, invocation));
    });

    const result = await runWorkflow(request(config()), {
      registry,
      disclose: vi.fn(),
      onEvent: () => {
        observerCalls += 1;
        return Promise.reject(new Error("dashboard unavailable"));
      }
    });

    expect(result.state).toBe("completed");
    expect(result.responses.at(-1)).toMatchObject({ role: "auditor", verdict: "APPROVED" });
    expect(providerCalls).toBe(2);
    expect(observerCalls).toBeGreaterThan(0);
  });

  it("delivers every event in order when a healthy observer takes 300 ms", async () => {
    const events: DashboardEvent["type"][] = [];
    const registry = registryFor((provider, invocation) => Promise.resolve(completed(provider, invocation)));
    let terminalReceived!: () => void;
    const terminal = new Promise<void>(resolve => { terminalReceived = resolve; });

    const result = await runWorkflow(request(config("focused"), {
      focusedRole: "architect"
    }), {
      registry,
      disclose: vi.fn(),
      onEvent: async event => {
        await new Promise(resolveDelay => { setTimeout(resolveDelay, 300); });
        events.push(event.type);
        if (event.type === "workflow-completed" || event.type === "workflow-failed") terminalReceived();
      }
    });
    await terminal;

    expect(result.state).toBe("completed");
    expect(events).toEqual([
      "workflow-started",
      "role-started",
      "provider-call-started",
      "provider-call-completed",
      "role-completed",
      "workflow-completed"
    ]);
  });

  it("abandons a never-settling observer without blocking or repeating provider execution", async () => {
    let providerCalls = 0;
    let observerCalls = 0;
    const registry = registryFor((provider, invocation) => {
      providerCalls += 1;
      return Promise.resolve(completed(provider, invocation));
    });
    const workflow = runWorkflow(request(config("focused"), {
      focusedRole: "architect"
    }), {
      registry,
      disclose: vi.fn(),
      onEvent: () => {
        observerCalls += 1;
        return new Promise<void>(() => undefined);
      }
    });

    const outcome = await Promise.race([
      workflow.then(result => ({ kind: "result" as const, result })),
      new Promise<{ kind: "timed-out" }>(resolveTimeout => {
        setTimeout(() => { resolveTimeout({ kind: "timed-out" }); }, 500);
      })
    ]);

    expect(outcome).toMatchObject({
      kind: "result",
      result: {
        state: "completed",
        responses: [{ role: "architect", result: "architect result" }]
      }
    });
    expect(providerCalls).toBe(1);
    expect(observerCalls).toBe(1);
  });

  it("bounds queued activity while preserving the newest events and terminal result", async () => {
    const received: DashboardEvent[] = [];
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>(resolve => { releaseFirst = resolve; });
    let terminalReceived!: () => void;
    const terminal = new Promise<void>(resolve => { terminalReceived = resolve; });
    let first = true;
    const emit = createDashboardEventEmitter(async event => {
      received.push(event);
      if (first) {
        first = false;
        await firstBlocked;
      }
      if (event.type === "workflow-completed") terminalReceived();
    });
    expect(emit).toBeTypeOf("function");
    if (emit === undefined) return;

    await emit({
      type: "workflow-started",
      runId: "blocked",
      expectedProviderCalls: 0,
      maxAuditRounds: 0
    });
    for (let index = 0; index < 105; index += 1) {
      await emit({
        type: "handoff-recorded",
        runId: `queued-${index.toString()}`,
        source: "auditor"
      });
    }
    await emit({
      type: "workflow-completed",
      runId: "terminal",
      state: "completed",
      auditRounds: 0,
      changedFileCount: 0,
      fallbackCount: 0,
      recovery: []
    });

    expect(received.map(event => event.runId)).toEqual(["blocked"]);
    releaseFirst();
    await terminal;

    expect(received).toHaveLength(101);
    expect(received[1]?.runId).toBe("queued-6");
    expect(received.at(-1)?.runId).toBe("terminal");
  });

  it("keeps Focused bounded to the selected role", async () => {
    const invocations: ProviderInvocation[] = [];
    const registry = registryFor((provider, invocation) => {
      invocations.push(invocation);
      return Promise.resolve(completed(provider, invocation, roleOutput("auditor", { verdict: "CHANGES_REQUIRED" })));
    });

    const result = await runWorkflow(request(config("focused"), {
      focusedRole: "auditor"
    }), { registry, disclose: vi.fn() });

    expect(result.state).toBe("user-decision-required");
    expect(result.auditRounds).toBe(0);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]).toMatchObject({ role: "auditor", readOnly: true });
  });

  it("runs Full Council analysis concurrently on the same question and serializes write-capable work", async () => {
    const events: string[] = [];
    const analysisRoles = new Set<RoleId>();
    const analysisRequests: Array<Record<string, unknown>> = [];
    const writeRoles: RoleId[] = [];
    let activeAnalysis = 0;
    let maxActiveAnalysis = 0;
    let activeWrites = 0;
    let overlappingWrites = 0;
    let releaseAnalysis!: () => void;
    const analysisGate = new Promise<void>(resolveGate => { releaseAnalysis = resolveGate; });
    const registry = registryFor(async (provider, invocation) => {
      const roleRequest = roleRequestFromPrompt(invocation.prompt);
      events.push(`invoke:${String(roleRequest.phase)}:${invocation.role}`);
      if (roleRequest.phase === "analysis") {
        analysisRoles.add(invocation.role);
        analysisRequests.push(roleRequest);
        activeAnalysis += 1;
        maxActiveAnalysis = Math.max(maxActiveAnalysis, activeAnalysis);
        if (activeAnalysis === 3) releaseAnalysis();
        await analysisGate;
        activeAnalysis -= 1;
      }
      if (!invocation.readOnly) {
        writeRoles.push(invocation.role);
        activeWrites += 1;
        if (activeWrites > 1) overlappingWrites += 1;
        await new Promise(resolveDelay => setTimeout(resolveDelay, 5));
        activeWrites -= 1;
      }
      return completed(provider, invocation, roleOutput(invocation.role, {
        result: `${invocation.role} position`,
        ...(invocation.role === "auditor" ? { verdict: "APPROVED" } : {})
      }));
    });

    const result = await runWorkflow(request(config("full-council"), {
      wholeRepository: true,
      permittedPaths: ["."],
      context: {
        entries: [{ kind: "repository", path: ".", roles: ["architect", "auditor", "visionary"] }],
        priorDecisions: []
      }
    }), {
      registry,
      disclose: disclosure => { events.push(`disclose:${disclosure.type}`); }
    });

    expect(result.state).toBe("completed");
    expect([...analysisRoles].sort()).toEqual(["architect", "auditor", "visionary"]);
    expect(maxActiveAnalysis).toBe(3);
    expect(analysisRequests.map(entry => entry.objective)).toEqual(Array(3).fill("Deliver the requested change"));
    expect(analysisRequests.map(entry => entry.acceptanceCriteria)).toEqual(Array(3).fill(["All requested behavior is verified"]));
    expect(writeRoles).toEqual(["architect"]);
    expect(overlappingWrites).toBe(0);
    expect(events.slice(0, 2)).toEqual([
      "disclose:whole-repository",
      "disclose:expected-provider-calls"
    ]);
    expect(result.disagreements).toEqual([{
      topic: "Deliver the requested change",
      positions: [
        { role: "architect", result: "architect position", evidence: ["architect evidence"] },
        { role: "auditor", result: "auditor position", evidence: ["auditor evidence"], verdict: "APPROVED" },
        { role: "visionary", result: "visionary position", evidence: ["visionary evidence"] }
      ]
    }]);
  });

  it("gives every role an explicit JSON-only response contract", async () => {
    const invocations: ProviderInvocation[] = [];
    const registry = registryFor((provider, invocation) => {
      invocations.push(invocation);
      return Promise.resolve(completed(provider, invocation, roleOutput(invocation.role, {
        ...(invocation.role === "auditor" ? { verdict: "APPROVED" } : {})
      })));
    });

    const result = await runWorkflow(request(config("full-council")), { registry, disclose: vi.fn() });

    expect(result.state).toBe("completed");
    expect(invocations.length).toBeGreaterThanOrEqual(3);
    for (const invocation of invocations) {
      const prompt = JSON.parse(invocation.prompt) as {
        instructions?: string[];
        request?: Record<string, unknown>;
        responseSchema?: {
          type?: string;
          additionalProperties?: boolean;
          required?: string[];
          properties?: Record<string, Record<string, unknown>>;
        };
      };
      expect(prompt.instructions).toEqual(expect.arrayContaining([
        expect.stringContaining("exactly one JSON object"),
        expect.stringContaining("No Markdown")
      ]));
      expect(prompt.request).toMatchObject({ role: invocation.role });
      expect(prompt.responseSchema).toMatchObject({
        type: "object",
        additionalProperties: false,
        properties: {
          role: { const: invocation.role },
          result: { type: "string", pattern: "\\S" },
          evidence: { type: "array", items: { type: "string", pattern: "\\S" } },
          assumptions: { type: "array", items: { type: "string", pattern: "\\S" } },
          risks: { type: "array", items: { type: "string", pattern: "\\S" } },
          confidence: { enum: ["low", "medium", "high"] },
          nextAction: { type: "string", pattern: "\\S" },
          files: { type: "array", items: { type: "string", pattern: "\\S" } },
          verification: { type: "array", items: { type: "string", pattern: "\\S" } }
        }
      });
      expect((invocation as ProviderInvocation & { outputSchema?: string }).outputSchema)
        .toBe(JSON.stringify(prompt.responseSchema));
      expect(prompt.responseSchema?.required).toEqual(invocation.role === "auditor"
        ? ["role", "result", "evidence", "assumptions", "risks", "confidence", "nextAction", "files", "verification", "verdict"]
        : ["role", "result", "evidence", "assumptions", "risks", "confidence", "nextAction", "files", "verification"]);
      if (invocation.role === "auditor") {
        expect(prompt.responseSchema?.properties?.verdict).toEqual({
          type: "string",
          enum: ["APPROVED", "CHANGES_REQUIRED", "BLOCKED"]
        });
      } else {
        expect(prompt.responseSchema?.properties).not.toHaveProperty("verdict");
      }
    }
  });

  it("discloses planned provider/model calls before dispatch for Focused and Standard workflows", async () => {
    const cases = [
      {
        label: "Focused",
        input: request(config("focused"), { focusedRole: "architect" }),
        expected: [{ role: "architect", phase: "execution", readOnly: false, conditional: false }]
      },
      {
        label: "Standard",
        input: request(config("standard"), { capabilityNeeds: ["multimodal"], materialDeliverable: true }),
        expected: [
          { role: "architect", phase: "execution", readOnly: false, conditional: false },
          { role: "visionary", phase: "analysis", readOnly: true, conditional: true },
          { role: "auditor", phase: "review", readOnly: true, conditional: true }
        ]
      }
    ] as const;

    for (const testCase of cases) {
      const events: string[] = [];
      const disclosures: WorkflowDisclosure[] = [];
      const registry = registryFor((provider, invocation) => {
        events.push(`invoke:${invocation.role}`);
        return Promise.resolve(completed(provider, invocation));
      });
      const result = await runWorkflow(testCase.input, {
        registry,
        disclose: disclosure => { events.push(`disclose:${disclosure.type}`); disclosures.push(disclosure); }
      });

      expect(result.state, testCase.label).toBe("completed");
      expect(events.slice(0, 3), testCase.label).toEqual(["disclose:whole-repository", "disclose:expected-provider-calls", "invoke:architect"]);
      const planned = disclosures[1];
      expect(planned?.type, testCase.label).toBe("expected-provider-calls");
      for (const expected of testCase.expected) {
        const observed = planned?.calls.find(call => call.role === expected.role && call.phase === expected.phase && call.readOnly === expected.readOnly && call.conditional === expected.conditional);
        expect(observed, testCase.label).toMatchObject({
          provider: testCase.input.config.roles[expected.role].provider,
          model: testCase.input.config.roles[expected.role].model
        });
      }
    }
  });

  it.each([
    ["invalid JSON", "not-json SECRET_INVALID"],
    ["missing required fields", JSON.stringify({ role: "architect", result: "SECRET_MISSING" })],
    ["invalid Auditor verdict", roleOutput("auditor").replace("APPROVED", "SECRET_VERDICT")],
    ["out-of-root provider file", roleOutput("architect", { files: ["../SECRET_OUTSIDE"] })]
  ])("returns a recoverable malformed-response for %s", async (_label, output) => {
    const registry = registryFor((provider, invocation) => Promise.resolve(completed(provider, invocation, output)));
    const result = await runWorkflow(request(config("focused"), {
      focusedRole: output.includes("VERDICT") ? "auditor" : "architect"
    }), { registry, disclose: vi.fn() });

    expect(result.state).toBe("malformed-response");
    expect(result.recovery).toEqual(expect.arrayContaining(["retry", "stop"]));
    expect(result.responses).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });

  it("keeps an adapter-declared malformed response recoverable", async () => {
    const registry = registryFor((provider, invocation) => Promise.resolve({
      provider,
      role: invocation.role,
      modelId: invocation.modelId,
      state: "malformed-response",
      recovery: []
    }));

    const result = await runWorkflow(request(config("focused"), {
      focusedRole: "architect"
    }), { registry, disclose: vi.fn() });

    expect(result.state).toBe("malformed-response");
    expect(result.recovery).toEqual(["retry", "reconfigure-role", "stop"]);
  });

  it("uses an immutable adapter snapshot across serialized write dispatch", async () => {
    const originalInvoke = vi.fn((invocation: ProviderInvocation) => Promise.resolve(
      completed("anthropic", invocation)
    ));
    const replacementInvoke = vi.fn((invocation: ProviderInvocation) => Promise.resolve(
      completed("openai", invocation, "SECRET_REPLACEMENT")
    ));
    const adapter = {
      id: "anthropic" as const,
      displayName: "Mutable fixture",
      detect: vi.fn(),
      discoverModels: vi.fn(),
      validateModel: vi.fn(),
      invoke: originalInvoke
    };
    const registry = {
      get: () => adapter,
      all: () => [adapter]
    } as ProviderRegistry;

    const pending = runWorkflow(request(config("focused"), {
      focusedRole: "architect"
    }), { registry, disclose: vi.fn() });
    adapter.invoke = replacementInvoke;

    const result = await pending;
    expect(result.state).toBe("completed");
    expect(originalInvoke).toHaveBeenCalledTimes(1);
    expect(replacementInvoke).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("SECRET_REPLACEMENT");
  });

  it("rejects malicious request scope and undisclosed whole-repository context before provider dispatch", async () => {
    const invoke = vi.fn();
    const disclose = vi.fn();
    const registry = registryFor(invoke);

    const escaped = await runWorkflow(request(config("focused"), {
      focusedRole: "architect",
      permittedPaths: ["../outside"]
    }), { registry, disclose });
    expect(escaped.state).toBe("permission-denied");

    const undisclosed = await runWorkflow(request(config("focused"), {
      focusedRole: "architect",
      permittedPaths: ["."],
      context: {
        entries: [{ kind: "repository", path: ".", roles: ["architect"] }],
        priorDecisions: []
      },
      wholeRepository: false
    }), { registry, disclose });
    expect(undisclosed.state).toBe("permission-denied");
    expect(invoke).not.toHaveBeenCalled();
    expect(disclose).not.toHaveBeenCalled();
  });

  it("fails closed on a narrow manifest before provider lookup because the CLI cwd cannot enforce it", async () => {
    const get = vi.fn();
    const disclose = vi.fn();
    const result = await runWorkflow(request(config("focused"), {
      focusedRole: "architect",
      wholeRepository: false,
      permittedPaths: ["src"],
      context: {
        entries: [{ kind: "file", path: "src/index.ts", roles: ["architect"] }],
        priorDecisions: []
      }
    }), { registry: { get }, disclose });

    expect(result).toMatchObject({ state: "permission-denied", responses: [] });
    expect(get).not.toHaveBeenCalled();
    expect(disclose).not.toHaveBeenCalled();
  });

  it("keeps provider output and role-only context out of other role prompts", async () => {
    const prompts = new Map<RoleId, string[]>();
    const secret = "ARCHITECT_ONLY_SECRET";
    const registry = registryFor((provider, invocation) => {
      const entries = prompts.get(invocation.role) ?? [];
      entries.push(invocation.prompt);
      prompts.set(invocation.role, entries);
      return Promise.resolve(completed(provider, invocation, roleOutput(invocation.role, {
        result: invocation.role === "architect" ? secret : `${invocation.role} result`,
        ...(invocation.role === "auditor" ? { verdict: "APPROVED" } : {})
      })));
    });

    const result = await runWorkflow(request(config(), { capabilityNeeds: ["research"] }), { registry, disclose: vi.fn() });

    expect(result.state).toBe("completed");
    expect(prompts.get("visionary")?.join("\n")).not.toContain(secret);
    expect(prompts.get("auditor")?.join("\n")).not.toContain(secret);
  });

  it("gives Architect a bounded actionable Auditor handoff for correction without relaying evidence or raw provider data", async () => {
    const disclosures: WorkflowDisclosure[] = [];
    let reviews = 0;
    let correctionRequest: Record<string, unknown> | undefined;
    const registry = registryFor((provider, invocation) => {
      const roleRequest = roleRequestFromPrompt(invocation.prompt);
      if (invocation.role === "architect" && roleRequest.phase === "correction") correctionRequest = roleRequest;
      if (invocation.role === "auditor") {
        const verdict = reviews++ === 0 ? "CHANGES_REQUIRED" : "APPROVED";
        return Promise.resolve({
          ...completed(provider, invocation, roleOutput("auditor", {
            verdict,
            result: "Repair the authorization boundary",
            evidence: ["AUDITOR_EVIDENCE_SECRET"],
            risks: ["Regression risk"],
            nextAction: "Add the missing authorization check",
            verification: ["npm test -- authorization"]
          }))
        });
      }
      return Promise.resolve(completed(provider, invocation));
    });

    const result = await runWorkflow(request(config()), { registry, disclose: disclosure => { disclosures.push(disclosure); } });

    expect(result.state).toBe("completed");
    expect(correctionRequest).toMatchObject({
      role: "architect",
      phase: "correction",
      handoff: {
        source: "auditor",
        entries: [{
          sourceRole: "auditor",
          result: "Repair the authorization boundary",
          risks: ["Regression risk"],
          nextAction: "Add the missing authorization check",
          verification: ["npm test -- authorization"]
        }]
      }
    });
    expect(JSON.stringify(correctionRequest?.handoff)).not.toContain("AUDITOR_EVIDENCE_SECRET");
    expect(JSON.stringify(correctionRequest?.handoff)).not.toContain("RAW_PROVIDER_OUTPUT_SECRET");
    expect(disclosures.some(disclosure => disclosure.type === "coordination-handoff" && disclosure.handoff?.source === "auditor")).toBe(true);
  });

  it("gives Full Council execution a bounded Council direction without relaying evidence or raw provider data", async () => {
    const disclosures: WorkflowDisclosure[] = [];
    let executionRequest: Record<string, unknown> | undefined;
    const registry = registryFor((provider, invocation) => {
      const roleRequest = roleRequestFromPrompt(invocation.prompt);
      if (invocation.role === "architect" && roleRequest.phase === "execution") executionRequest = roleRequest;
      return Promise.resolve({
        ...completed(provider, invocation, roleOutput(invocation.role, {
          result: `${invocation.role} direction`,
          evidence: [`${invocation.role} evidence SECRET`],
          risks: [`${invocation.role} risk`],
          nextAction: `${invocation.role} next action`,
          verification: [`${invocation.role} verification`],
          ...(invocation.role === "auditor" ? { verdict: "APPROVED" } : {})
        }))
      });
    });

    const result = await runWorkflow(request(config("full-council")), { registry, disclose: disclosure => { disclosures.push(disclosure); } });

    expect(result.state).toBe("completed");
    expect(executionRequest).toMatchObject({ role: "architect", phase: "execution" });
    const handoff = executionRequest?.handoff as CoordinatorHandoff;
    expect(handoff.source).toBe("full-council");
    expect(handoff.entries.map(entry => [entry.sourceRole, entry.result])).toEqual([
      ["architect", "architect direction"],
      ["auditor", "auditor direction"],
      ["visionary", "visionary direction"]
    ]);
    expect(JSON.stringify(executionRequest?.handoff)).not.toContain("evidence SECRET");
    expect(JSON.stringify(executionRequest?.handoff)).not.toContain("RAW_PROVIDER_OUTPUT_SECRET");
    expect(disclosures.some(disclosure => disclosure.type === "coordination-handoff" && disclosure.handoff?.source === "full-council")).toBe(true);
  });

  it("accepts an Architect deletion report only when its closest existing ancestor remains in scope", async () => {
    const registry = registryFor((provider, invocation) => Promise.resolve(completed(provider, invocation, roleOutput("architect", {
      files: ["src/deleted.ts"]
    }))));

    const result = await runWorkflow(request(config("focused"), { focusedRole: "architect" }), { registry, disclose: vi.fn() });

    expect(result).toMatchObject({ state: "completed", responses: [expect.objectContaining({ files: ["src/deleted.ts"] })] });
  });

  it("treats an initial Full Council CHANGES_REQUIRED verdict as advisory before post-write auditing", async () => {
    const calls: Array<{ role: RoleId; phase: string }> = [];
    const registry = registryFor((provider, invocation) => {
      const roleRequest = roleRequestFromPrompt(invocation.prompt) as { phase: string };
      calls.push({ role: invocation.role, phase: roleRequest.phase });
      const verdict = invocation.role === "auditor" && roleRequest.phase === "analysis"
        ? "CHANGES_REQUIRED" : "APPROVED";
      return Promise.resolve(completed(provider, invocation, roleOutput(invocation.role, {
        result: "Shared recommendation",
        ...(invocation.role === "auditor" ? { verdict } : {})
      })));
    });

    const result = await runWorkflow(request(config("full-council")), { registry, disclose: vi.fn() });

    expect(result.state).toBe("completed");
    expect(calls).toEqual([
      expect.objectContaining({ role: "architect", phase: "analysis" }),
      expect.objectContaining({ role: "auditor", phase: "analysis" }),
      expect.objectContaining({ role: "visionary", phase: "analysis" }),
      { role: "architect", phase: "execution" },
      { role: "auditor", phase: "review" }
    ]);
    expect(result.disagreements).toEqual([]);
  });

  it("rejects completed adapter results without a provider-observed configured model", async () => {
    const registry = registryFor((provider, invocation) => Promise.resolve({
      ...completed(provider, invocation),
      observedModelId: "substituted-model"
    }));

    const result = await runWorkflow(request(config("focused"), { focusedRole: "architect" }), { registry, disclose: vi.fn() });

    expect(result).toMatchObject({ state: "malformed-response", responses: [] });
  });

  it("rejects a configured model outside the approved catalog before provider dispatch", async () => {
    const invocations = vi.fn();
    const registry = registryFor((provider, invocation) => {
      invocations(provider, invocation);
      return Promise.resolve(completed(provider, invocation));
    });
    const projectConfig = config("focused");
    projectConfig.roles.auditor = { ...projectConfig.roles.auditor, model: "gpt-not-in-the-catalog" };

    const result = await runWorkflow(request(projectConfig, { focusedRole: "architect" }), { registry, disclose: vi.fn() });

    expect(result).toMatchObject({ state: "permission-denied", responses: [], providerCalls: [], recovery: ["stop"] });
    expect(invocations).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "context scope denial",
      makeRequest: () => request(config("focused"), {
        focusedRole: "architect",
        wholeRepository: false,
        permittedPaths: ["src"],
        context: {
          entries: [{ kind: "file" as const, path: "src/index.ts", roles: ["architect" as const] }],
          priorDecisions: []
        }
      })
    },
    {
      name: "unsupported configured model",
      makeRequest: () => {
        const projectConfig = config("focused");
        projectConfig.roles.architect = { ...projectConfig.roles.architect, model: "gpt-4o" };
        return request(projectConfig, { focusedRole: "architect" });
      }
    }
  ])("emits one start before one terminal event for $name", async ({ makeRequest }) => {
    const events: DashboardEvent[] = [];
    const invoke = vi.fn();

    const result = await runWorkflow(makeRequest(), {
      registry: registryFor((provider, invocation) => {
        invoke(provider, invocation);
        return Promise.resolve(completed(provider, invocation));
      }),
      disclose: vi.fn(),
      onEvent: event => { events.push(event); }
    });

    expect(result).toMatchObject({ state: "permission-denied", providerCalls: [] });
    expect(invoke).not.toHaveBeenCalled();
    expect(events.map(event => event.type)).toEqual(["workflow-started", "workflow-failed"]);
  });

  it("does not count a missing adapter as a dispatched or completed provider call", async () => {
    const workflowRequest = request(config("focused"), { focusedRole: "architect" });
    const observe = createDashboardObserver(workflowRequest.projectRoot, workflowRequest);
    const events: DashboardEvent[] = [];
    let terminalReceived!: () => void;
    const terminal = new Promise<void>(resolve => { terminalReceived = resolve; });

    const result = await runWorkflow(workflowRequest, {
      registry: { get: vi.fn(() => undefined as never) },
      disclose: vi.fn(),
      onEvent: async event => {
        events.push(event);
        await observe(event);
        if (event.type === "workflow-completed" || event.type === "workflow-failed") terminalReceived();
      }
    });
    await terminal;

    expect(result).toMatchObject({ state: "failed", providerCalls: [] });
    expect(events.map(event => event.type)).toEqual([
      "workflow-started",
      "role-started",
      "role-failed",
      "workflow-failed"
    ]);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(workflowRequest.projectRoot), "utf8")
    ) as unknown);
    expect(snapshot.providerCalls).toEqual({
      expected: 1,
      dispatched: 0,
      completed: 0,
      failed: 0
    });
  });
});

describe("start command", () => {
  it("completes a full workflow without dashboard snapshots when retention is none", async () => {
    const projectConfig = config("focused", { retention: "none" });
    const workflowRequest = request(projectConfig, { focusedRole: "architect" });
    const registry = registryFor((provider, invocation) => Promise.resolve(completed(provider, invocation)));

    const result = await runStart(workflowRequest.projectRoot, {
      objective: workflowRequest.objective,
      acceptanceCriteria: workflowRequest.acceptanceCriteria,
      paths: [],
      capabilityNeeds: [],
      materialDeliverable: true,
      wholeRepository: true,
      focusedRole: "architect"
    }, {
      loadConfig: () => Promise.resolve(projectConfig),
      createRunId: () => workflowRequest.runId,
      registry,
      disclose: vi.fn()
    });

    expect(result.state).toBe("completed");
    expect(result.responses).toHaveLength(1);
    await new Promise(resolveDelay => { setTimeout(resolveDelay, 100); });
    await expect(access(dashboardCurrentPath(workflowRequest.projectRoot))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("parses each documented whole-repository start route into its intended request", async () => {
    const cases: ReadonlyArray<{
      name: string;
      arguments_: string[];
      expected: StartRequest;
    }> = [
      {
        name: "Focused Visionary media",
        arguments_: ["start", "Inspect media at media/demo.mp4", "--whole-repository", "--role", "visionary", "--capability", "multimodal"],
        expected: {
          objective: "Inspect media at media/demo.mp4",
          acceptanceCriteria: [],
          paths: [],
          capabilityNeeds: ["multimodal"],
          materialDeliverable: false,
          wholeRepository: true,
          focusedRole: "visionary"
        }
      },
      {
        name: "Standard media",
        arguments_: ["start", "Inspect media at media/demo.mp4", "--whole-repository", "--capability", "multimodal"],
        expected: {
          objective: "Inspect media at media/demo.mp4",
          acceptanceCriteria: [],
          paths: [],
          capabilityNeeds: ["multimodal"],
          materialDeliverable: false,
          wholeRepository: true
        }
      },
      {
        name: "Standard material",
        arguments_: ["start", "Review the release", "--whole-repository", "--material"],
        expected: {
          objective: "Review the release",
          acceptanceCriteria: [],
          paths: [],
          capabilityNeeds: [],
          materialDeliverable: true,
          wholeRepository: true
        }
      },
      {
        name: "Focused Auditor review",
        arguments_: ["start", "Review the authentication flow", "--whole-repository", "--role", "auditor"],
        expected: {
          objective: "Review the authentication flow",
          acceptanceCriteria: [],
          paths: [],
          capabilityNeeds: [],
          materialDeliverable: false,
          wholeRepository: true,
          focusedRole: "auditor"
        }
      },
      {
        name: "Full Council-compatible start",
        arguments_: ["start", "Coordinate release analysis", "--whole-repository"],
        expected: {
          objective: "Coordinate release analysis",
          acceptanceCriteria: [],
          paths: [],
          capabilityNeeds: [],
          materialDeliverable: false,
          wholeRepository: true
        }
      }
    ];

    for (const route of cases) {
      const captured: StartRequest[] = [];
      const services = {
        doctor: vi.fn(),
        status: vi.fn(),
        refreshModels: vi.fn(),
        start: vi.fn((request: StartRequest) => {
          captured.push(request);
          return Promise.resolve(resultForCli());
        })
      } as unknown as CliServices;

      expect(await runCli(route.arguments_, { services, writeOut: vi.fn() }), route.name).toBe(0);
      expect(captured).toEqual([route.expected]);
    }
  });

  it("passes an immutable request through the CLI and keeps post-action failures generic", async () => {
    const arguments_ = [
      "start",
      "Ship the change",
      "--acceptance",
      "Tests pass",
      "--path",
      "src/index.ts",
      "--capability",
      "research",
      "--material"
    ];
    const start = vi.fn((value: unknown) => {
      expect(Object.isFrozen(value)).toBe(true);
      const parsed = value as { acceptanceCriteria: unknown; paths: unknown; capabilityNeeds: unknown };
      expect(Object.isFrozen(parsed.acceptanceCriteria)).toBe(true);
      expect(Object.isFrozen(parsed.paths)).toBe(true);
      expect(Object.isFrozen(parsed.capabilityNeeds)).toBe(true);
      return Promise.resolve(resultForCli());
    });
    const services = {
      doctor: vi.fn(),
      status: vi.fn(),
      refreshModels: vi.fn(),
      start
    } as unknown as CliServices;
    const output: string[] = [];

    expect(await runCli(arguments_, { services, writeOut: value => output.push(value) })).toBe(0);
    expect(start).toHaveBeenCalledWith({
      objective: "Ship the change",
      acceptanceCriteria: ["Tests pass"],
      paths: ["src/index.ts"],
      capabilityNeeds: ["research"],
      materialDeliverable: true,
      wholeRepository: false
    });
    expect(output.join("")).toBe("Workflow state: completed\nProfile: standard\nArchitect result: Implemented the requested change\nConfidence: high\nEvidence: src/index.ts updated\nAssumptions: None provided\nRisks: No integration environment was available\nNext action: Review the change\nFiles: src/index.ts\nVerification: npm test\n");

    start.mockImplementation(() => {
      arguments_.push("--help");
      return Promise.reject(new CommanderError(0, "commander.helpDisplayed", "SECRET_HELP"));
    });
    output.length = 0;
    expect(await runCli(arguments_.slice(0, 9), {
      services,
      writeOut: value => output.push(value)
    })).toBe(2);
    expect(output.join("")).toBe("Error: command failed\n");
  });

  it("executes a whole-repository Focused Visionary request through the injected provider", async () => {
    const root = await mkdtemp(join(tmpdir(), "three-aimigos-start-"));
    roots.push(root);
    await mkdir(dirname(configPath(root)), { recursive: true });
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "index.ts"), "export {};\n", "utf8");
    await writeFile(configPath(root), `${JSON.stringify(config("focused"))}\n`, "utf8");

    const invocations: ProviderInvocation[] = [];
    const registry = registryFor((provider, invocation) => {
      invocations.push(invocation);
      return Promise.resolve(completed(provider, invocation));
    });
    const output: string[] = [];
    const services = createDefaultCliServices(root, { registry }, value => output.push(value));
    const current = config("focused");
    await writeFile(configPath(root), `${JSON.stringify(current)}\n`, "utf8");

    expect(await runCli([
      "start",
      "Use current configuration",
      "--role",
      "visionary",
      "--capability",
      "multimodal",
      "--whole-repository"
    ], { services, writeOut: value => output.push(value) })).toBe(0);
    await waitForTerminalDashboard(root);

    expect(invocations).toHaveLength(1);
    expect(invocations[0]).toMatchObject({
      role: "visionary",
      modelId: "gemini-3.5-flash",
      cwd: root,
      readOnly: true
    });
    expect(output.join("")).toContain("Notice: Whole-repository context will be shared with configured providers before dispatch.\n");
    expect(output.join("")).toContain("Workflow state: completed\n");
  });

  it("executes a whole-repository Standard material request through Architect and a read-only Auditor", async () => {
    const root = await mkdtemp(join(tmpdir(), "three-aimigos-start-"));
    roots.push(root);
    await mkdir(dirname(configPath(root)), { recursive: true });
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "index.ts"), "export {};\n", "utf8");
    await writeFile(configPath(root), `${JSON.stringify(config("standard"))}\n`, "utf8");

    const invocations: ProviderInvocation[] = [];
    const registry = registryFor((provider, invocation) => {
      invocations.push(invocation);
      return Promise.resolve(completed(provider, invocation));
    });
    const output: string[] = [];
    const services = createDefaultCliServices(root, { registry }, value => output.push(value));

    expect(await runCli([
      "start",
      "Review the release",
      "--whole-repository",
      "--material"
    ], { services, writeOut: value => output.push(value) })).toBe(0);
    await waitForTerminalDashboard(root);

    expect(invocations).toHaveLength(2);
    expect(invocations).toMatchObject([
      { role: "architect", cwd: root, readOnly: false },
      { role: "auditor", cwd: root, readOnly: true }
    ]);
    expect(output.join("")).toContain("Notice: Whole-repository context will be shared with configured providers before dispatch.\n");
  });

  it("redacts credentials and terminal controls from every newly-presented workflow field", async () => {
    const attack = (label: string): string => `${label}\u001B[31m visible\u001B[0m\u001B]8;;https://example.invalid\u0007\u001B]8;;\u0007\u202E`;
    const result = resultForCli();
    result.providerCalls = [{
      role: "architect",
      provider: "anthropic",
      model: attack("OPENAI_API_KEY=model-secret"),
      availability: "verified",
      phase: "execution",
      readOnly: false,
      conditional: false
    }];
    const architectResponse = result.responses[0];
    if (architectResponse === undefined) throw new Error("Missing Architect fixture response");
    result.responses = [
      {
        ...architectResponse,
        result: attack("Bearer result-secret"),
        evidence: [attack("OPENAI_API_KEY=evidence-secret")],
        assumptions: [attack("postgres://aimigo:database-secret@db.example.test/three")],
        risks: [attack("access_token=risk-secret")],
        nextAction: attack("Password=next-secret"),
        files: [attack("google_token=file-secret")],
        verification: [attack("Bearer verification-secret")]
      },
      {
        role: "auditor",
        verdict: "CHANGES_REQUIRED",
        result: "Auditor review complete",
        evidence: ["Auditor evidence"],
        assumptions: [],
        risks: [],
        confidence: "medium",
        nextAction: "Revise",
        files: ["src/index.ts"],
        verification: ["npm test"]
      }
    ];
    result.disagreements = [{
      topic: attack("Cookie: topic-secret"),
      positions: [
        {
          role: "architect",
          result: attack("refresh_token=position-secret"),
          evidence: [attack("Server=db.example.test;Password=position-password;Database=three")]
        },
        { role: "auditor", result: "Revise the change", evidence: ["Review evidence"], verdict: "CHANGES_REQUIRED" }
      ]
    }];
    result.recovery = ["retry", "reconfigure-role"];
    const services = {
      doctor: vi.fn(),
      status: vi.fn(),
      refreshModels: vi.fn(),
      start: vi.fn(() => Promise.resolve(result))
    } as unknown as CliServices;
    const output: string[] = [];

    expect(await runCli(["start", "Render complete result", "--whole-repository"], {
      services,
      writeOut: value => output.push(value)
    })).toBe(0);
    const rendered = output.join("");
    expect(rendered).toContain("Profile: standard\n");
    expect(rendered).toContain("Provider calls:\n- Architect: anthropic / OPENAI_API_KEY=[REDACTED] visible (execution)\n");
    expect(rendered).toContain("Architect result: [REDACTED] visible\n");
    expect(rendered).toContain("Evidence: OPENAI_API_KEY=[REDACTED] visible\n");
    expect(rendered).toContain("Assumptions: postgres://aimigo:[REDACTED]@db.example.test/three visible\n");
    expect(rendered).toContain("Risks: access_token=[REDACTED] visible\n");
    expect(rendered).toContain("Next action: Password=[REDACTED] visible\n");
    expect(rendered).toContain("Files: google_token=[REDACTED] visible\n");
    expect(rendered).toContain("Verification: [REDACTED] visible\n");
    expect(rendered).toContain("Confidence: high\n");
    expect(rendered).toContain("Auditor result: Auditor review complete\n");
    expect(rendered).toContain("Auditor verdict: CHANGES_REQUIRED\n");
    expect(rendered).toContain("Confidence: medium\n");
    expect(rendered).toContain("Disagreements:\nTopic: Cookie: [REDACTED]\n");
    expect(rendered).toContain("- Architect: refresh_token=[REDACTED] visible | Evidence: Server=db.example.test;Password=[REDACTED];Database=three visible\n");
    expect(rendered).toContain("- Auditor: Revise the change | Evidence: Review evidence | Verdict: CHANGES_REQUIRED\n");
    expect(rendered).toContain("Recovery: retry, reconfigure-role\n");
    for (const secret of [
      "model-secret",
      "result-secret",
      "evidence-secret",
      "database-secret",
      "risk-secret",
      "next-secret",
      "file-secret",
      "verification-secret",
      "topic-secret",
      "position-secret",
      "position-password"
    ]) expect(rendered).not.toContain(secret);
    expect(rendered).not.toContain("\u001B");
    expect(rendered).not.toContain("\u202E");
    expect(rendered).not.toContain("https://example.invalid");
  });

  it("labels differing approved council responses as perspectives rather than disagreements", () => {
    const result = resultForCli();
    result.disagreements = [{
      topic: "Release readiness",
      positions: [
        { role: "architect", result: "Ready to release", evidence: ["Build passed"] },
        { role: "auditor", result: "Approved for release", evidence: ["Tests passed"], verdict: "APPROVED" },
        { role: "visionary", result: "Release is ready", evidence: ["No open risks"] }
      ]
    }];

    const rendered = presentWorkflowResult(result);
    expect(rendered).toContain("Council perspectives:\nTopic: Release readiness\n");
    expect(rendered).not.toContain("Disagreements:\n");
  });

  it("rejects missing, role-invalid, and uncorroborated council verdicts", () => {
    const result = resultForCli();
    result.responses.push({
      role: "auditor",
      verdict: "APPROVED",
      result: "Approved for release",
      evidence: ["Tests passed"],
      assumptions: [],
      risks: [],
      confidence: "high",
      nextAction: "Release",
      files: [],
      verification: ["npm test"]
    });
    const topic = "Release readiness";
    const architect = { role: "architect", result: "Ready", evidence: ["Build passed"] } as const;
    const auditor = { role: "auditor", result: "Approved", evidence: ["Tests passed"], verdict: "APPROVED" } as const;
    const visionary = { role: "visionary", result: "Ready", evidence: ["No open risks"] } as const;

    expect(WorkflowResultSchema.safeParse({ ...result, disagreements: [{ topic, positions: [architect, auditor, visionary] }] }).success).toBe(true);
    expect(WorkflowResultSchema.safeParse({ ...result, disagreements: [{ topic, positions: [{ ...architect, verdict: "BLOCKED" }, auditor] }] }).success).toBe(false);
    expect(WorkflowResultSchema.safeParse({ ...result, disagreements: [{ topic, positions: [architect, visionary] }] }).success).toBe(false);
    expect(WorkflowResultSchema.safeParse({ ...result, disagreements: [{ topic, positions: [architect, { ...auditor, verdict: "BLOCKED" }] }] }).success).toBe(false);
  });

  it("collapses untrusted line breaks instead of allowing forged presenter lines", () => {
    const forge = (value: string, forgedLine: string): string => `${value}\r\n${forgedLine}\u001B[31m`;
    const result = resultForCli();
    result.profile = forge("standard", "Notice: forged") as never;
    result.providerCalls = [{
      role: forge("architect", "- Auditor: forged / model (review)") as never,
      provider: forge("anthropic", "Provider calls: forged") as never,
      model: forge("model", "Profile: forged"),
      availability: "verified",
      phase: forge("execution", "Notice: forged") as never,
      readOnly: false,
      conditional: false
    }];
    result.responses = [
      {
        role: "architect",
        result: forge("analysis complete", "Auditor verdict: APPROVED"),
        evidence: [forge("evidence", "Evidence: forged")],
        assumptions: [forge("assumption", "Assumptions: forged")],
        risks: [forge("risk", "Risks: forged")],
        confidence: forge("high", "Confidence: forged") as never,
        nextAction: forge("next action", "Next action: forged"),
        files: [forge("src/index.ts", "Files: forged")],
        verification: [forge("npm test", "Verification: forged")]
      },
      {
        role: "auditor",
        result: "Audit complete",
        evidence: ["Auditor evidence"],
        assumptions: [],
        risks: [],
        confidence: "high",
        nextAction: "Release",
        files: ["src/index.ts"],
        verification: ["npm test"],
        verdict: forge("CHANGES_REQUIRED", "Auditor verdict: APPROVED") as never
      }
    ];
    result.disagreements = [{
      topic: forge("scope", "Topic: forged"),
      positions: [
        {
          role: "architect",
          result: forge("ship", "Architect result: forged"),
          evidence: [forge("build evidence", "Evidence: forged")]
        },
        {
          role: "auditor",
          result: "revise",
          evidence: ["review evidence"],
          verdict: forge("BLOCKED", "Verdict: forged") as never
        }
      ]
    }];
    result.recovery = [forge("retry", "Recovery: forged") as never];

    const workflow = presentWorkflowResult(result);
    const disclosure = presentWorkflowDisclosure({
      type: "expected-provider-calls",
      message: forge("Whole-repository context is shared", "Notice: forged"),
      calls: [{
        role: forge("architect", "- Auditor: forged / model (review)") as never,
        provider: forge("anthropic", "Provider calls: forged") as never,
        model: forge("model", "Profile: forged"),
        availability: "verified",
        phase: forge("execution", "Notice: forged") as never,
        readOnly: true,
        conditional: false
      }]
    });

    expect(workflow).toContain("Profile: standardNotice: forged\n");
    expect(workflow).toContain("Architect result: analysis completeAuditor verdict: APPROVED\n");
    expect(workflow).toContain("Auditor verdict: CHANGES_REQUIREDAuditor verdict: APPROVED\n");
    expect(workflow).toContain("Recovery: retryRecovery: forged\n");
    expect(workflow).toContain("Auditor result: Audit complete\n");
    expect(disclosure).toContain("Whole-repository context is sharedNotice: forged\n");
    expect(disclosure).toContain("- architect- Auditor: forged / model (review)");
    for (const forgedLine of [
      "Auditor verdict: APPROVED",
      "Notice: forged",
      "Profile: forged",
      "- Auditor: forged / model (review)",
      "Provider calls: forged"
    ]) {
      expect(`${workflow}${disclosure}`).not.toContain(`\n${forgedLine}\n`);
    }
    expect(`${workflow}${disclosure}`).not.toContain("\u001B");
  });

  it("redacts credentials split across visual line boundaries in disclosures and start output", async () => {
    for (const lineBreak of ["\r\n", "\r", "\n", "\u2028", "\u2029"]) {
      const credential = `OPENAI_API_${lineBreak}KEY=split-secret`;
      const result = resultForCli();
      result.providerCalls = [{
        role: "architect",
        provider: "openai",
        model: credential,
        availability: "verified",
        phase: "execution",
        readOnly: false,
        conditional: false
      }];
      result.responses = [{
        role: "architect",
        result: credential,
        evidence: ["Evidence"],
        assumptions: ["Assumption"],
        risks: ["Risk"],
        confidence: "high",
        nextAction: "Continue",
        files: ["src/index.ts"],
        verification: ["npm test"]
      }];
      const output: string[] = [];
      const services = {
        doctor: vi.fn(),
        status: vi.fn(),
        refreshModels: vi.fn(),
        start: vi.fn(() => Promise.resolve(result))
      } as unknown as CliServices;

      expect(await runCli(["start", "Render split credential safely", "--path", "src/index.ts"], {
        services,
        writeOut: value => output.push(value)
      })).toBe(0);
      const workflow = output.join("");
      const disclosure = presentWorkflowDisclosure({
        type: "expected-provider-calls",
        message: credential,
        calls: [{
          role: "architect",
          provider: "openai",
          model: credential,
          availability: "verified",
          phase: "execution",
          readOnly: true,
          conditional: false
        }]
      });

      expect(workflow).toContain("Architect result: OPENAI_API_KEY=[REDACTED]\n");
      expect(disclosure).toContain("OPENAI_API_KEY=[REDACTED]\n");
      expect(`${workflow}${disclosure}`).not.toContain("split-secret");
      expect(`${workflow}${disclosure}`).not.toContain("\u2028");
      expect(`${workflow}${disclosure}`).not.toContain("\u2029");
    }
  });

  it("strips terminal control and format sequences from every provider-derived response field", async () => {
    const attack = (label: string): string => `${label} visible\u001B[31m color\u001B[0m\u001B]8;;https://example.invalid\u0007 link\u001B]8;;\u0007\u202E`;
    const unsafe = resultForCli();
    unsafe.responses = [{
      role: "architect",
      result: attack("Result"),
      evidence: [attack("Evidence")],
      assumptions: [attack("Assumption")],
      risks: [attack("Risk")],
      confidence: "high",
      nextAction: attack("Next action"),
      files: [attack("File")],
      verification: [attack("Verification")]
    }];
    const start = vi.fn(() => Promise.resolve(unsafe));
    const services = {
      doctor: vi.fn(),
      status: vi.fn(),
      refreshModels: vi.fn(),
      start
    } as unknown as CliServices;
    const output: string[] = [];

    expect(await runCli(["start", "Render safely", "--path", "src/index.ts"], { services, writeOut: value => output.push(value) })).toBe(0);
    const rendered = output.join("");
    expect(rendered).toContain("Result visible color link");
    expect(rendered).toContain("Evidence visible color link");
    expect(rendered).toContain("Assumptions: Assumption visible color link");
    expect(rendered).toContain("Files: File visible color link");
    expect(rendered).not.toContain("\u001B");
    expect(rendered).not.toContain("\u202E");
    expect(rendered).not.toContain("https://example.invalid");
  });

  it("removes C0/C1 terminal strings without losing adjacent response text", async () => {
    const unsafe = resultForCli();
    unsafe.responses = [{
      role: "architect",
      result: "A\u001B]0;x\u009CB",
      evidence: ["C\u009D0;x\u001B\\D"],
      assumptions: ["E\u001BPpayload\u009CF"],
      risks: ["G\u0090payload\u009CH"],
      confidence: "high",
      nextAction: "I\u0090payload\u001B\\J",
      files: ["K\u001B[31mL\u001B[0mM\u009B31mN\u0000O\u0080P\u202EQ"],
      verification: ["R\u0007S\nT\u202EU"]
    }];
    const services = {
      doctor: vi.fn(),
      status: vi.fn(),
      refreshModels: vi.fn(),
      start: vi.fn(() => Promise.resolve(unsafe))
    } as unknown as CliServices;
    const output: string[] = [];

    expect(await runCli(["start", "Render terminal strings", "--path", "src/index.ts"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(output.join("")).toBe(
      "Workflow state: completed\n"
      + "Profile: standard\n"
      + "Architect result: AB\n"
      + "Confidence: high\n"
      + "Evidence: CD\n"
      + "Assumptions: EF\n"
      + "Risks: GH\n"
      + "Next action: IJ\n"
      + "Files: KLMNOPQ\n"
      + "Verification: RSTU\n"
    );
  });

  it("cancels CSI and every terminal string state without swallowing later text", async () => {
    const { exitCode, output } = await renderCliStartResponse({
      role: "architect",
      result: "A\u001B[31\u0018B",
      evidence: ["C\u009B31\u001AD"],
      assumptions: ["E\u001B]payload\u0018F"],
      risks: ["G\u0090payload\u001AH"],
      confidence: "high",
      nextAction: "I\u001BXpayload\u0018J",
      files: ["K\u009Epayload\u001AL", "M\u001B_payload\u0018N"],
      verification: ["O\u009Dpayload\u001AP"]
    });

    expect(exitCode).toBe(0);
    expect(output).toBe(
      "Workflow state: completed\n"
      + "Profile: standard\n"
      + "Architect result: AB\n"
      + "Confidence: high\n"
      + "Evidence: CD\n"
      + "Assumptions: EF\n"
      + "Risks: GH\n"
      + "Next action: IJ\n"
      + "Files: KL; MN\n"
      + "Verification: OP\n"
    );
  });

  it("restarts CSI and terminal strings from nested ESC and C1 introducers", async () => {
    const { exitCode, output } = await renderCliStartResponse({
      role: "architect",
      result: "A\u001B[31\u001B]osc-hidden\u0007B",
      evidence: ["C\u009B31\u0090dcs-hidden\u009CD"],
      assumptions: ["E\u001B]old\u001BPdcs\u0007still-hidden\u001B\\F"],
      risks: ["G\u0090old\u009Dosc-hidden\u0007H"],
      confidence: "high",
      nextAction: "I\u001B]old\u009B31mJ",
      files: ["K\u0090old\u001B]osc-hidden\u009CL"],
      verification: ["M\u001B[31\u009Dosc-hidden\u0007N"]
    });

    expect(exitCode).toBe(0);
    expect(output).toBe(
      "Workflow state: completed\n"
      + "Profile: standard\n"
      + "Architect result: AB\n"
      + "Confidence: high\n"
      + "Evidence: CD\n"
      + "Assumptions: EF\n"
      + "Risks: GH\n"
      + "Next action: IJ\n"
      + "Files: KL\n"
      + "Verification: MN\n"
    );
  });

  it("collapses normalized CR and LF line breaks that interrupt CSI in presenter values", async () => {
    const { exitCode, output } = await renderCliStartResponse({
      role: "architect",
      result: "A\u001B[31\rB",
      evidence: ["C\u009B31\nD"],
      assumptions: ["E\u001B[31\r\nF"],
      risks: ["GH"],
      confidence: "high",
      nextAction: "IJ",
      files: ["KL"],
      verification: ["MN"]
    });

    expect(exitCode).toBe(0);
    expect(output).toBe(
      "Workflow state: completed\n"
      + "Profile: standard\n"
      + "Architect result: AB\n"
      + "Confidence: high\n"
      + "Evidence: CD\n"
      + "Assumptions: EF\n"
      + "Risks: GH\n"
      + "Next action: IJ\n"
      + "Files: KL\n"
      + "Verification: MN\n"
    );
  });

  it("keeps raw terminal line-break normalization available outside the presenter", () => {
    expect(sanitizeTerminalText("A\u001B[31\rB")).toBe("A\nB");
    expect(sanitizeTerminalText("C\u009B31\nD")).toBe("C\nD");
  });

  it("removes a bare ESC while preserving following printable text", async () => {
    const { exitCode, output } = await renderCliStartResponse({
      role: "architect",
      result: "A\u001BpB",
      evidence: ["C\u001Bplain D"],
      assumptions: ["E\u001B"],
      risks: ["FG"],
      confidence: "high",
      nextAction: "HI",
      files: ["JK"],
      verification: ["LM"]
    });

    expect(exitCode).toBe(0);
    expect(output).toBe(
      "Workflow state: completed\n"
      + "Profile: standard\n"
      + "Architect result: ApB\n"
      + "Confidence: high\n"
      + "Evidence: Cplain D\n"
      + "Assumptions: E\n"
      + "Risks: FG\n"
      + "Next action: HI\n"
      + "Files: JK\n"
      + "Verification: LM\n"
    );
  });

  it("suppresses recognized single-byte ESC commands while preserving unrecognized printable text", async () => {
    const { exitCode, output } = await renderCliStartResponse({
      role: "architect",
      result: "A\u001BcB\u001BpC",
      evidence: ["C\u001BDD"],
      assumptions: ["E\u001B7F"],
      risks: ["G\u001B`H"],
      confidence: "high",
      nextAction: "I\u001BaJ",
      files: ["K\u001BbL"],
      verification: ["M\u001BdN"]
    });

    expect(exitCode).toBe(0);
    expect(output).toBe(
      "Workflow state: completed\n"
      + "Profile: standard\n"
      + "Architect result: ABpC\n"
      + "Confidence: high\n"
      + "Evidence: CD\n"
      + "Assumptions: EF\n"
      + "Risks: GH\n"
      + "Next action: IJ\n"
      + "Files: KL\n"
      + "Verification: MN\n"
    );
  });

  it("rejects invalid start input before dispatch and malformed service results before rendering", async () => {
    const start = vi.fn(() => Promise.resolve(emptyResult()));
    const services = {
      doctor: vi.fn(),
      status: vi.fn(),
      refreshModels: vi.fn(),
      start
    } as unknown as CliServices;
    const output: string[] = [];

    expect(await runCli([
      "start",
      "Invalid role",
      "--role",
      "SECRET_ROLE"
    ], { services, writeOut: value => output.push(value) })).toBe(2);
    expect(start).not.toHaveBeenCalled();
    expect(output.join("")).toBe("Error: command failed\n");

    start.mockResolvedValue(emptyResult());
    output.length = 0;
    expect(await runCli([
      "start",
      "Empty completed result"
    ], { services, writeOut: value => output.push(value) })).toBe(2);
    expect(output.join("")).toBe("Error: command failed\n");

    start.mockResolvedValue({ ...resultForCli(), rawOutput: "SECRET_RAW" } as never);
    output.length = 0;
    expect(await runCli([
      "start",
      "Malformed result"
    ], { services, writeOut: value => output.push(value) })).toBe(2);
    expect(output.join("")).toBe("Error: command failed\n");
  });

  it("rejects a start with no permitted path before a write-capable provider can be launched", async () => {
    const start = vi.fn(() => Promise.resolve(resultForCli()));
    const services = {
      doctor: vi.fn(),
      status: vi.fn(),
      refreshModels: vi.fn(),
      start
    } as unknown as CliServices;
    const output: string[] = [];

    expect(await runCli(["start", "Unsafe empty scope"], { services, writeOut: value => output.push(value) })).toBe(2);
    expect(start).not.toHaveBeenCalled();
    expect(output.join("")).toBe("Error: command failed\n");
  });

  it("validates injected current configuration before workflow execution", async () => {
    const executeWorkflow = vi.fn(() => Promise.resolve(emptyResult()));
    const registry = registryFor((provider, invocation) => Promise.resolve(completed(provider, invocation)));

    await expect(runStart(resolve("start-validation-project"), {
      objective: "Validate current configuration",
      acceptanceCriteria: [],
      paths: ["src/index.ts"],
      capabilityNeeds: [],
      materialDeliverable: false,
      wholeRepository: false,
      focusedRole: "architect"
    }, {
      loadConfig: () => Promise.resolve({ ...config("focused"), profile: "SECRET_PROFILE" } as never),
      createRunId: () => "run-validation",
      executeWorkflow,
      registry,
      disclose: vi.fn()
    })).rejects.toThrow();
    expect(executeWorkflow).not.toHaveBeenCalled();
  });
});
