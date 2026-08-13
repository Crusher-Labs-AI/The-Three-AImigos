import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommanderError } from "commander";

import { createDefaultCliServices, runCli, type CliServices } from "../../src/cli.js";
import { runStart } from "../../src/application/start.js";
import { configPath } from "../../src/config/paths.js";
import { ProjectConfigSchema, type ProjectConfig, type ProviderId, type RoleId } from "../../src/config/schema.js";
import type {
  WorkflowRequest,
  WorkflowResult
} from "../../src/orchestration/contracts.js";
import { runWorkflow } from "../../src/orchestration/orchestrator.js";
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

function config(profile: ProjectConfig["profile"] = "standard", overrides: Partial<ProjectConfig> = {}): ProjectConfig {
  return ProjectConfigSchema.parse({
    schemaVersion: 1,
    profile,
    roles: {
      architect: { provider: "anthropic", model: "architect-fixture", availability: "verified" },
      auditor: { provider: "openai", model: "auditor-fixture", availability: "verified" },
      visionary: { provider: "google-gemini", model: "visionary-fixture", availability: "verified" }
    },
    requireCrossProviderAuditor: true,
    maxAuditRounds: 2,
    retention: "summary",
    allowFullCouncil: true,
    ...overrides
  });
}

function request(projectConfig: ProjectConfig, overrides: Partial<WorkflowRequest> = {}): WorkflowRequest {
  const projectRoot = resolve("orchestration-fixture-project");
  return {
    runId: "run-fixture",
    config: projectConfig,
    objective: "Deliver the requested change",
    acceptanceCriteria: ["All requested behavior is verified"],
    projectRoot,
    permittedPaths: ["src"],
    context: {
      entries: [{ kind: "file", path: "src/index.ts", roles: ["architect", "auditor", "visionary"] }],
      priorDecisions: []
    },
    capabilityNeeds: [],
    materialDeliverable: true,
    wholeRepository: false,
    deadlineMs: null,
    retryBudget: 0,
    ...overrides
  };
}

function roleOutput(role: RoleId, options: {
  verdict?: "APPROVED" | "CHANGES_REQUIRED" | "BLOCKED";
  result?: string;
  files?: string[];
} = {}): string {
  return JSON.stringify({
    role,
    result: options.result ?? `${role} result`,
    evidence: [`${role} evidence`],
    assumptions: [],
    risks: [],
    confidence: "high",
    nextAction: "Continue",
    files: options.files ?? ["src/index.ts"],
    verification: [`${role} verification`],
    ...(role === "auditor" ? { verdict: options.verdict ?? "APPROVED" } : {})
  });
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
      const roleRequest = JSON.parse(invocation.prompt) as Record<string, unknown>;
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
});

describe("start command", () => {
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
      return Promise.resolve(emptyResult());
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
    expect(output.join("")).toBe("Workflow state: completed\n");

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

  it("loads current project configuration at start time and invokes only injected adapters", async () => {
    const root = await mkdtemp(join(tmpdir(), "three-aimigos-start-"));
    roots.push(root);
    await mkdir(dirname(configPath(root)), { recursive: true });
    await writeFile(configPath(root), `${JSON.stringify(config("focused"))}\n`, "utf8");

    const invocations: ProviderInvocation[] = [];
    const registry = registryFor((provider, invocation) => {
      invocations.push(invocation);
      return Promise.resolve(completed(provider, invocation));
    });
    const output: string[] = [];
    const services = createDefaultCliServices(root, { registry }, value => output.push(value));
    const current = config("focused");
    current.roles.architect.model = "current-config-model";
    await writeFile(configPath(root), `${JSON.stringify(current)}\n`, "utf8");

    expect(await runCli([
      "start",
      "Use current configuration",
      "--role",
      "architect",
      "--path",
      "src/index.ts"
    ], { services, writeOut: value => output.push(value) })).toBe(0);

    expect(invocations).toHaveLength(1);
    expect(invocations[0]).toMatchObject({
      role: "architect",
      modelId: "current-config-model",
      cwd: root,
      readOnly: false
    });
    expect(output.join("")).toContain("Workflow state: completed\n");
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

    start.mockResolvedValue({ ...emptyResult(), state: "SECRET_STATE" } as never);
    output.length = 0;
    expect(await runCli([
      "start",
      "Malformed result"
    ], { services, writeOut: value => output.push(value) })).toBe(2);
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
