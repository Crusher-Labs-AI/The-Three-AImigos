import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runsPath } from "../../src/config/paths.js";
import type { ProviderId } from "../../src/config/schema.js";
import { runWorkflow } from "../../src/orchestration/orchestrator.js";
import type {
  ProviderInvocation,
  ProviderInvocationResult
} from "../../src/providers/types.js";
import {
  FullRunRecordSchema,
  recordFullRun,
  recordRunSummary,
  RunSummaryRecordSchema
} from "../../src/runtime/run-recorder.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "three-aimigos-records-"));
  roots.push(root);
  return root;
}

async function workflowRoot(): Promise<string> {
  const root = await temporaryRoot();
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "index.ts"), "export {};\n", "utf8");
  return root;
}

function workflowRequest(
  root: string,
  runId: string,
  retention: "none" | "summary" | "full" = "summary"
): unknown {
  return {
    runId,
    config: {
      schemaVersion: 1,
      profile: "focused",
      roles: {
        architect: { provider: "anthropic", model: "claude-opus-4-8", availability: "verified" },
        auditor: { provider: "openai", model: "gpt-5.5", availability: "verified" },
        visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" }
      },
      requireCrossProviderAuditor: true,
      maxAuditRounds: 2,
      retention,
      allowFullCouncil: true
    },
    objective: "Implement password=workflow-secret",
    acceptanceCriteria: ["Do not persist secret source text"],
    projectRoot: root,
    permittedPaths: ["."],
    context: {
      entries: [{ kind: "repository", path: ".", roles: ["architect", "auditor", "visionary"] }],
      priorDecisions: []
    },
    capabilityNeeds: [],
    materialDeliverable: false,
    focusedRole: "architect",
    wholeRepository: true,
    deadlineMs: null,
    retryBudget: 0
  };
}

function completedInvocation(invocation: ProviderInvocation): ProviderInvocationResult {
  return {
    provider: "anthropic",
    role: invocation.role,
    modelId: invocation.modelId,
    observedModelId: invocation.modelId,
    state: "completed",
    output: JSON.stringify({
      role: "architect",
      result: "Implemented with password=workflow-secret",
      evidence: ["secret source text"],
      assumptions: ["Authorization: Bearer workflow-secret"],
      risks: ["workflow-secret"],
      confidence: "high",
      nextAction: "Review workflow-secret",
      files: ["src/index.ts"],
      verification: ["npm test with workflow-secret"]
    }),
    recovery: []
  };
}

function registryUsing(handler: (invocation: ProviderInvocation) => Promise<ProviderInvocationResult>) {
  const adapter = {
    id: "anthropic" as const,
    displayName: "Anthropic fixture",
    detect: vi.fn(),
    discoverModels: vi.fn(),
    validateModel: vi.fn(),
    invoke: handler
  };
  return {
    get(provider: ProviderId) {
      void provider;
      return adapter;
    }
  };
}

function registryForProvider(
  provider: ProviderId,
  handler: (invocation: ProviderInvocation) => Promise<ProviderInvocationResult>
) {
  const adapter = {
    id: provider,
    displayName: `${provider} fixture`,
    detect: vi.fn(),
    discoverModels: vi.fn(),
    validateModel: vi.fn(),
    invoke: handler
  };
  return {
    get(requestedProvider: ProviderId) {
      if (requestedProvider !== provider) throw new Error("Unexpected provider");
      return adapter;
    }
  };
}

function sensitiveSummary(retention: "none" | "summary" | "full" = "summary"): unknown {
  return {
    retention,
    runId: "run-privacy-1",
    startedAt: "2026-08-13T12:00:00.000Z",
    completedAt: "2026-08-13T12:00:03.000Z",
    profile: "standard",
    roles: [{
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      availability: "verified",
      phase: "execution",
      rawProviderOutput: "OPENAI_API_KEY=summary-secret"
    }],
    filePaths: ["src/index.ts"],
    verdict: "APPROVED",
    state: "completed",
    errorCategory: null,
    objective: "Prompt containing secret source text",
    prompt: "password=summary-secret",
    acceptanceCriteria: ["secret source text"],
    context: { sourceContents: "secret source text" },
    diagnostics: "Authorization: Bearer summary-secret",
    response: {
      result: "secret source text",
      evidence: ["secret source text"],
      assumptions: ["secret source text"],
      risks: ["secret source text"],
      nextAction: "secret source text",
      verification: ["secret source text"]
    },
    arbitraryExtra: "secret source text"
  };
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

describe("privacy-preserving run records", () => {
  it("parses legacy summaries that do not include diagnostics", () => {
    expect(RunSummaryRecordSchema.parse({
      runId: "run-legacy-summary",
      startedAt: "2026-08-13T12:00:00.000Z",
      completedAt: "2026-08-13T12:00:03.000Z",
      profile: "focused",
      roles: [{
        role: "architect",
        provider: "anthropic",
        model: "claude-opus-4-8",
        availability: "verified"
      }],
      filePaths: ["src/index.ts"],
      verdict: null,
      state: "completed",
      errorCategory: null
    })).not.toHaveProperty("diagnostics");
  });

  it("constructs summary records from an allowlist and omits all supplied content", async () => {
    const root = await temporaryRoot();

    await recordRunSummary(root, sensitiveSummary());

    const stored = await readJson(join(runsPath(root), "run-privacy-1.summary.json"));
    expect(stored).toEqual({
      runId: "run-privacy-1",
      startedAt: "2026-08-13T12:00:00.000Z",
      completedAt: "2026-08-13T12:00:03.000Z",
      profile: "standard",
      roles: [{
        role: "architect",
        provider: "anthropic",
        model: "claude-opus-4-8",
        availability: "verified"
      }],
      filePaths: ["src/index.ts"],
      verdict: "APPROVED",
      state: "completed",
      errorCategory: null
    });
    expect(JSON.stringify(stored)).not.toContain("secret source text");
    expect(JSON.stringify(stored)).not.toContain("summary-secret");
    if (process.platform !== "win32") {
      expect((await stat(join(runsPath(root), "run-privacy-1.summary.json"))).mode & 0o777).toBe(0o600);
      expect((await stat(runsPath(root))).mode & 0o777).toBe(0o700);
    }
  });

  it("writes nothing when retention is none", async () => {
    const root = await temporaryRoot();

    await recordRunSummary(root, sensitiveSummary("none"));

    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("redacts secret-shaped model and path values before summary retention", async () => {
    const root = await temporaryRoot();
    const summary = sensitiveSummary() as Record<string, unknown>;
    summary.roles = [{
      role: "architect",
      provider: "anthropic",
      model: "model password=summary-secret",
      availability: "verified"
    }];
    summary.filePaths = ["src/password=summary-secret.ts"];

    await recordRunSummary(root, summary);

    const stored = JSON.stringify(await readJson(join(runsPath(root), "run-privacy-1.summary.json")));
    expect(stored).not.toContain("summary-secret");
    expect(stored).toContain("[REDACTED]");
  });

  it("requires explicit confirmation tied to the same run before writing full content", async () => {
    const root = await temporaryRoot();

    await expect(recordFullRun(root, {
      retention: "full",
      summary: sensitiveSummary("full"),
      content: { prompt: "full prompt" }
    })).rejects.toThrow(/confirmation/i);

    await expect(access(join(runsPath(root), "run-privacy-1.full.json"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });

    await expect(recordFullRun(root, {
      retention: "full",
      summary: sensitiveSummary("full"),
      confirmation: {
        approved: true,
        runId: "different-run",
        confirmedAt: "2026-08-13T11:59:59.000Z"
      },
      content: { prompt: "full prompt" }
    })).rejects.toThrow(/confirmation/i);
    await expect(access(join(runsPath(root), "run-privacy-1.full.json"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("requires full-record confirmation before the confirmed run begins", async () => {
    const root = await temporaryRoot();

    await expect(recordFullRun(root, {
      retention: "full",
      summary: sensitiveSummary("full"),
      confirmation: {
        approved: true,
        runId: "run-privacy-1",
        confirmedAt: "2026-08-13T12:00:00.001Z"
      },
      content: { prompt: "full prompt" }
    })).rejects.toThrow(/before.*run/i);

    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("exposes the same run-bound confirmation invariant through the full-record schema", () => {
    const summary = {
      runId: "run-schema-1",
      startedAt: "2026-08-13T12:00:00.000Z",
      completedAt: "2026-08-13T12:00:03.000Z",
      profile: "standard",
      roles: [{ role: "architect", provider: "anthropic", model: "claude-opus-4-8", availability: "verified" }],
      filePaths: ["src/index.ts"],
      verdict: "APPROVED",
      state: "completed",
      errorCategory: null
    } as const;
    const record = {
      retention: "full" as const,
      summary,
      confirmation: { approved: true as const, runId: "run-schema-1", confirmedAt: "2026-08-13T11:59:59.000Z" },
      content: { prompt: "confirmed content" }
    };

    expect(FullRunRecordSchema.safeParse(record).success).toBe(true);
    expect(FullRunRecordSchema.safeParse({
      ...record,
      confirmation: { ...record.confirmation, runId: "another-run" }
    }).success).toBe(false);
    expect(FullRunRecordSchema.safeParse({
      ...record,
      confirmation: { ...record.confirmation, confirmedAt: "2026-08-13T12:00:00.001Z" }
    }).success).toBe(false);
  });

  it("keeps summary retention safe even when recordFullRun receives full content", async () => {
    const root = await temporaryRoot();

    await recordFullRun(root, {
      retention: "summary",
      summary: sensitiveSummary("summary"),
      content: { prompt: "password=must-not-be-written" }
    });

    await expect(access(join(runsPath(root), "run-privacy-1.full.json"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(JSON.stringify(await readJson(join(runsPath(root), "run-privacy-1.summary.json"))))
      .not.toContain("must-not-be-written");
  });

  it("redacts sensitive text recursively in an explicitly confirmed full record", async () => {
    const root = await temporaryRoot();

    await recordFullRun(root, {
      retention: "full",
      summary: sensitiveSummary("full"),
      confirmation: {
        approved: true,
        runId: "run-privacy-1",
        confirmedAt: "2026-08-13T11:59:59.000Z"
      },
      content: {
        prompt: "Authorization: Bearer full-secret",
        diagnostics: {
          OPENAI_API_KEY: "sk-full-secret",
          account: "private@example.test"
        },
        responses: [{ result: "password=full-password" }]
      }
    });

    const stored = await readJson(join(runsPath(root), "run-privacy-1.full.json"));
    expect(JSON.stringify(stored)).not.toContain("full-secret");
    expect(JSON.stringify(stored)).not.toContain("full-password");
    expect(JSON.stringify(stored)).not.toContain("private@example.test");
    expect(JSON.stringify(stored)).toContain("[REDACTED]");
  });

  it("redacts sensitive keyed values while preserving ordinary JSON data", async () => {
    const root = await temporaryRoot();
    const content = JSON.parse(`{
      "__proto__": {"polluted": "ordinary"},
      "constructor": {"prototype": {"polluted": "ordinary"}},
      "password": 123456,
      "apiKey": {"nested": "secret value"},
      "ordinary": "ordinary text remains",
      "database": "postgres://user:database-secret@example.test/app"
    }`) as unknown;

    await recordFullRun(root, {
      retention: "full",
      summary: sensitiveSummary("full"),
      confirmation: {
        approved: true,
        runId: "run-privacy-1",
        confirmedAt: "2026-08-13T11:59:59.000Z"
      },
      content
    });

    const stored = await readJson(join(runsPath(root), "run-privacy-1.full.json")) as {
      content: Record<string, unknown>;
    };
    expect(stored.content.password).toBe("[REDACTED]");
    expect(stored.content.apiKey).toBe("[REDACTED]");
    expect(stored.content.ordinary).toBe("ordinary text remains");
    expect(JSON.stringify(stored)).not.toContain("database-secret");
    expect(Object.prototype.hasOwnProperty.call(stored.content, "__proto__")).toBe(true);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("rejects hostile summary accessors and proxies without executing them", async () => {
    const root = await temporaryRoot();
    let getterCalls = 0;
    const accessorSummary = sensitiveSummary() as Record<string, unknown>;
    Object.defineProperty(accessorSummary, "runId", {
      enumerable: true,
      get: () => {
        getterCalls += 1;
        return "run-accessor";
      }
    });

    await expect(recordRunSummary(root, accessorSummary)).rejects.toThrow(/data propert|accessor|summary/i);
    await expect(recordRunSummary(root, new Proxy(sensitiveSummary() as object, {
      get: () => {
        getterCalls += 1;
        throw new Error("SECRET_PROXY_VALUE");
      }
    }))).rejects.toThrow(/proxy|summary/i);

    expect(getterCalls).toBe(0);
    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("validates and redacts full content before committing its summary", async () => {
    const root = await temporaryRoot();
    let getterCalls = 0;
    const content = Object.defineProperty({}, "token", {
      enumerable: true,
      get: () => {
        getterCalls += 1;
        return "content-secret";
      }
    });

    await expect(recordFullRun(root, {
      retention: "full",
      summary: sensitiveSummary("full"),
      confirmation: {
        approved: true,
        runId: "run-privacy-1",
        confirmedAt: "2026-08-13T11:59:59.000Z"
      },
      content
    })).rejects.toThrow(/data propert|accessor|content/i);

    expect(getterCalls).toBe(0);
    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects unsafe run identifiers and file paths without creating record state", async () => {
    const root = await temporaryRoot();
    const unsafeRun = { ...(sensitiveSummary() as Record<string, unknown>), runId: "../outside" };
    const reservedRun = { ...(sensitiveSummary() as Record<string, unknown>), runId: "CON" };
    const unsafePath = { ...(sensitiveSummary() as Record<string, unknown>), filePaths: ["../secret.txt"] };
    const portableAbsolutePath = { ...(sensitiveSummary() as Record<string, unknown>), filePaths: ["C:\\secret.txt"] };

    await expect(recordRunSummary(root, unsafeRun)).rejects.toThrow();
    await expect(recordRunSummary(root, reservedRun)).rejects.toThrow();
    await expect(recordRunSummary(root, unsafePath)).rejects.toThrow();
    await expect(recordRunSummary(root, portableAbsolutePath)).rejects.toThrow();

    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(root, "outside.summary.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects unknown fields in the full-record envelope", async () => {
    const root = await temporaryRoot();

    await expect(recordFullRun(root, {
      retention: "full",
      summary: sensitiveSummary("full"),
      confirmation: {
        approved: true,
        runId: "run-privacy-1",
        confirmedAt: "2026-08-13T11:59:59.000Z"
      },
      content: { prompt: "full prompt" },
      inheritedConfirmation: true
    })).rejects.toThrow();

    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("leaves no partial temporary file when atomic publication fails", async () => {
    const root = await temporaryRoot();
    const directory = runsPath(root);
    const destination = join(directory, "run-privacy-1.summary.json");
    await mkdir(destination, { recursive: true });

    await expect(recordRunSummary(root, sensitiveSummary())).rejects.toThrow();

    expect((await stat(destination)).isDirectory()).toBe(true);
    expect((await readdir(directory)).filter(name => name.endsWith(".tmp"))).toEqual([]);
  });

  it("rejects state and failure-category mismatches before writing", async () => {
    const root = await temporaryRoot();
    const mismatched = {
      ...(sensitiveSummary() as Record<string, unknown>),
      state: "blocked",
      errorCategory: null
    };

    await expect(recordRunSummary(root, mismatched)).rejects.toThrow(/category/i);
    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects verdicts that cannot describe the stored workflow state", async () => {
    const root = await temporaryRoot();
    const mismatched = {
      ...(sensitiveSummary() as Record<string, unknown>),
      state: "blocked",
      errorCategory: "blocked",
      verdict: "APPROVED"
    };

    await expect(recordRunSummary(root, mismatched)).rejects.toThrow(/verdict/i);
    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("workflow run recording", () => {
  it("records a completed workflow with deterministic timestamps and no response content", async () => {
    const root = await workflowRoot();
    const times = [
      new Date("2026-08-13T13:00:00.000Z"),
      new Date("2026-08-13T13:00:05.000Z")
    ];

    const result = await runWorkflow(workflowRequest(root, "run-workflow-complete"), {
      registry: registryUsing(invocation => Promise.resolve({
        ...completedInvocation(invocation),
        usage: {
          inputTokens: 10,
          outputTokens: 4,
          totalTokens: 14,
          reporting: "exact"
        }
      })),
      disclose: vi.fn(),
      now: () => times.shift() ?? new Date("2099-01-01T00:00:00.000Z")
    });

    expect(result.state).toBe("completed");
    expect(await readJson(join(runsPath(root), "run-workflow-complete.summary.json"))).toEqual({
      runId: "run-workflow-complete",
      startedAt: "2026-08-13T13:00:00.000Z",
      completedAt: "2026-08-13T13:00:05.000Z",
      profile: "focused",
      roles: [{
        role: "architect",
        provider: "anthropic",
        model: "claude-opus-4-8",
        availability: "verified"
      }],
      filePaths: ["src/index.ts"],
      verdict: null,
      state: "completed",
      errorCategory: null,
      usage: {
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 14,
        reporting: "exact",
        coverage: {
          completeInvocations: 1,
          totalInvocations: 1
        }
      }
    });
    expect(await readdir(runsPath(root))).toEqual(["run-workflow-complete.summary.json"]);
    expect(JSON.stringify(await readJson(join(runsPath(root), "run-workflow-complete.summary.json"))))
      .not.toContain("workflow-secret");
  });

  it("persists incomplete token coverage for a timed-out dispatched call", async () => {
    const root = await workflowRoot();
    const input = workflowRequest(root, "run-incomplete-coverage") as Record<string, unknown>;
    input.config = { ...(input.config as Record<string, unknown>), profile: "standard" };
    input.materialDeliverable = true;
    delete input.focusedRole;
    const dispatchedRoles: ProviderInvocation["role"][] = [];
    const registry = {
      get(provider: ProviderId) {
        return {
          id: provider,
          displayName: `${provider} fixture`,
          detect: vi.fn(),
          discoverModels: vi.fn(),
          validateModel: vi.fn(),
          invoke: (invocation: ProviderInvocation): Promise<ProviderInvocationResult> => {
            dispatchedRoles.push(invocation.role);
            if (invocation.role === "architect") {
              return Promise.resolve({
                ...completedInvocation(invocation),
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
          }
        };
      }
    };

    const result = await runWorkflow(input, {
      registry,
      disclose: vi.fn(),
      now: () => new Date("2026-08-13T13:30:00.000Z")
    });

    expect(result.state).toBe("timed-out");
    expect(dispatchedRoles).toEqual(["architect", "auditor"]);
    expect(await readJson(join(runsPath(root), "run-incomplete-coverage.summary.json"))).toMatchObject({
      usage: {
        reporting: "not-reported",
        coverage: {
          completeInvocations: 1,
          totalInvocations: 2
        }
      }
    });
  });

  it("retains only validated normalized usage fields in summaries", async () => {
    const root = await temporaryRoot();
    const summary = sensitiveSummary() as Record<string, unknown>;
    summary.usage = {
      inputTokens: 12,
      cachedInputTokens: 3,
      outputTokens: 5,
      totalTokens: 17,
      reporting: "exact",
      coverage: {
        completeInvocations: 2,
        totalInvocations: 2,
        rawCoverage: "password=coverage-secret"
      },
      rawEnvelope: "password=usage-secret"
    };

    await recordRunSummary(root, summary);

    const stored = await readJson(join(runsPath(root), "run-privacy-1.summary.json")) as Record<string, unknown>;
    expect(stored.usage).toEqual({
      inputTokens: 12,
      cachedInputTokens: 3,
      outputTokens: 5,
      totalTokens: 17,
      reporting: "exact",
      coverage: {
        completeInvocations: 2,
        totalInvocations: 2
      }
    });
    expect(JSON.stringify(stored)).not.toContain("usage-secret");
    expect(JSON.stringify(stored)).not.toContain("coverage-secret");
    expect(JSON.stringify(stored)).not.toContain("rawEnvelope");
  });

  it("rejects contradictory normalized usage before writing a summary", async () => {
    const root = await temporaryRoot();
    const summary = sensitiveSummary() as Record<string, unknown>;
    summary.usage = {
      inputTokens: 10,
      totalTokens: 9,
      reporting: "exact"
    };

    await expect(recordRunSummary(root, summary)).rejects.toThrow(/usage|token|total/i);
    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("records a recoverable provider failure as a sanitized category", async () => {
    const root = await workflowRoot();
    const times = [
      new Date("2026-08-13T14:00:00.000Z"),
      new Date("2026-08-13T14:00:01.000Z")
    ];
    const registry = registryUsing(invocation => Promise.resolve({
      provider: "anthropic",
      role: invocation.role,
      modelId: invocation.modelId,
      observedModelId: invocation.modelId,
      state: "failed",
      diagnostics: "provider-invocation-failed",
      recovery: ["retry"]
    }));

    const result = await runWorkflow(workflowRequest(root, "run-workflow-failed"), {
      registry,
      disclose: vi.fn(),
      now: () => times.shift() ?? new Date("2099-01-01T00:00:00.000Z")
    });

    expect(result.state).toBe("failed");
    expect(await readJson(join(runsPath(root), "run-workflow-failed.summary.json"))).toMatchObject({
      runId: "run-workflow-failed",
      state: "failed",
      errorCategory: "provider-failure",
      filePaths: []
    });
    expect(JSON.stringify(await readJson(join(runsPath(root), "run-workflow-failed.summary.json"))))
      .not.toContain("failure-secret");
  });

  it.each([
    ["BLOCKED", "blocked", "blocked"],
    ["CHANGES_REQUIRED", "user-decision-required", "user-decision-required"]
  ] as const)("records an Auditor %s outcome with its semantic category", async (verdict, state, errorCategory) => {
    const root = await workflowRoot();
    const registry = registryForProvider("openai", invocation => Promise.resolve({
      provider: "openai",
      role: invocation.role,
      modelId: invocation.modelId,
      observedModelId: invocation.modelId,
      state: "completed",
      output: JSON.stringify({
        role: "auditor",
        result: "Review complete",
        evidence: [],
        assumptions: [],
        risks: [],
        confidence: "high",
        nextAction: "Return control",
        files: [],
        verification: [],
        verdict
      }),
      recovery: []
    }));

    const request = workflowRequest(root, `run-${state}`) as Record<string, unknown>;
    request.focusedRole = "auditor";
    const result = await runWorkflow(request, {
      registry,
      disclose: vi.fn(),
      now: () => new Date("2026-08-13T14:15:00.000Z")
    });

    expect(result.state).toBe(state);
    expect(await readJson(join(runsPath(root), `run-${state}.summary.json`))).toMatchObject({
      verdict,
      state,
      errorCategory
    });
  });

  it("records malformed provider output with only its sanitized category", async () => {
    const root = await workflowRoot();
    const result = await runWorkflow(workflowRequest(root, "run-malformed"), {
      registry: registryUsing(invocation => Promise.resolve({
        provider: "anthropic",
        role: invocation.role,
        modelId: invocation.modelId,
        observedModelId: invocation.modelId,
        state: "completed",
        output: "not json: password=provider-secret",
        recovery: []
      })),
      disclose: vi.fn(),
      now: () => new Date("2026-08-13T14:20:00.000Z")
    });

    expect(result.state).toBe("malformed-response");
    const stored = await readJson(join(runsPath(root), "run-malformed.summary.json"));
    expect(stored).toMatchObject({ state: "malformed-response", errorCategory: "malformed-response" });
    expect(JSON.stringify(stored)).not.toMatch(/provider-secret|diagnostics-secret/);
  });

  it("records a failed correction without retaining its superseded Auditor verdict", async () => {
    const root = await workflowRoot();
    const request = workflowRequest(root, "run-correction-failure") as Record<string, unknown>;
    request.config = { ...(request.config as Record<string, unknown>), profile: "standard" };
    request.materialDeliverable = true;
    delete request.focusedRole;
    let architectCalls = 0;
    const registry = {
      get(provider: ProviderId) {
        return {
          id: provider,
          displayName: `${provider} fixture`,
          detect: vi.fn(),
          discoverModels: vi.fn(),
          validateModel: vi.fn(),
          invoke: (invocation: ProviderInvocation): Promise<ProviderInvocationResult> => {
            if (invocation.role === "auditor") {
              return Promise.resolve({
                provider,
                role: invocation.role,
                modelId: invocation.modelId,
                observedModelId: invocation.modelId,
                state: "completed",
                output: JSON.stringify({
                  role: "auditor",
                  result: "Changes are required",
                  evidence: [],
                  assumptions: [],
                  risks: [],
                  confidence: "high",
                  nextAction: "Apply correction",
                  files: [],
                  verification: [],
                  verdict: "CHANGES_REQUIRED"
                }),
                recovery: []
              });
            }
            architectCalls += 1;
            if (architectCalls > 1) {
              return Promise.resolve({
                provider,
                role: invocation.role,
                modelId: invocation.modelId,
                observedModelId: invocation.modelId,
                state: "failed",
                diagnostics: "provider-invocation-failed",
                recovery: ["retry"]
              });
            }
            return Promise.resolve({
              provider,
              role: invocation.role,
              modelId: invocation.modelId,
              observedModelId: invocation.modelId,
              state: "completed",
              output: JSON.stringify({
                role: "architect",
                result: "Applied correction",
                evidence: [],
                assumptions: [],
                risks: [],
                confidence: "high",
                nextAction: "Review correction",
                files: ["src/index.ts"],
                verification: []
              }),
              recovery: []
            });
          }
        };
      }
    };

    const result = await runWorkflow(request, {
      registry,
      disclose: vi.fn(),
      now: () => new Date("2026-08-13T14:25:00.000Z")
    });

    expect(result.state).toBe("failed");
    expect(await readJson(join(runsPath(root), "run-correction-failure.summary.json"))).toMatchObject({
      verdict: null,
      state: "failed",
      errorCategory: "provider-failure"
    });
  });

  it("keeps invalid-request behavior free of clocks, recorders, and filesystem state", async () => {
    const now = vi.fn(() => new Date());
    const recorder = vi.fn(() => Promise.resolve());

    const result = await runWorkflow({ invalid: true }, {
      registry: registryUsing(invocation => Promise.resolve(completedInvocation(invocation))),
      disclose: vi.fn(),
      now,
      recordRunSummary: recorder
    });

    expect(result).toMatchObject({ runId: "invalid-request", state: "invalid-request" });
    expect(Object.isFrozen(result)).toBe(true);
    expect(now).not.toHaveBeenCalled();
    expect(recorder).not.toHaveBeenCalled();
  });

  it("does not invoke the recorder when project retention is none", async () => {
    const root = await workflowRoot();
    let recorderCalls = 0;

    const result = await runWorkflow(workflowRequest(root, "run-workflow-none", "none"), {
      registry: registryUsing(invocation => Promise.resolve(completedInvocation(invocation))),
      disclose: vi.fn(),
      now: () => new Date("2026-08-13T14:30:00.000Z"),
      recordRunSummary: () => {
        recorderCalls += 1;
        return Promise.resolve();
      }
    });

    expect(result.state).toBe("completed");
    expect(recorderCalls).toBe(0);
    await expect(access(runsPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not alter or repeat a workflow when persistence fails", async () => {
    const root = await workflowRoot();
    let providerCalls = 0;
    let recorderCalls = 0;
    let recorded: unknown;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const result = await runWorkflow(workflowRequest(root, "run-recorder-failure"), {
        registry: registryUsing(invocation => {
          providerCalls += 1;
          return Promise.resolve(completedInvocation(invocation));
        }),
        disclose: vi.fn(),
        now: () => new Date("2026-08-13T15:00:00.000Z"),
        recordRunSummary: (_root, summary) => {
          recorderCalls += 1;
          recorded = summary;
          return Promise.reject(new Error("OPENAI_API_KEY=persistence-secret"));
        }
      });

      expect(result.state).toBe("completed");
      expect(providerCalls).toBe(1);
      expect(recorderCalls).toBe(1);
      expect(JSON.stringify(recorded)).not.toContain("workflow-secret");
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("snapshots and deeply freezes an injected recorder before provider execution", async () => {
    const root = await workflowRoot();
    const originalRecorder = vi.fn((_root: string, summary: unknown) => {
      const value = summary as { roles: unknown[]; filePaths: unknown[] };
      expect(Object.isFrozen(summary)).toBe(true);
      expect(Object.isFrozen(value.roles)).toBe(true);
      expect(Object.isFrozen(value.roles[0])).toBe(true);
      expect(Object.isFrozen(value.filePaths)).toBe(true);
      return Promise.resolve();
    });
    const replacementRecorder = vi.fn(() => Promise.resolve());
    const dependencies = {
      registry: registryUsing(invocation => {
        dependencies.recordRunSummary = replacementRecorder;
        return Promise.resolve(completedInvocation(invocation));
      }),
      disclose: vi.fn(),
      now: () => new Date("2026-08-13T15:30:00.000Z"),
      recordRunSummary: originalRecorder
    };

    const result = await runWorkflow(workflowRequest(root, "run-recorder-snapshot"), dependencies);

    expect(result.state).toBe("completed");
    expect(originalRecorder).toHaveBeenCalledTimes(1);
    expect(replacementRecorder).not.toHaveBeenCalled();
  });
});
