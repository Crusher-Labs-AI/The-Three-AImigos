import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { dashboardCurrentPath, dashboardPath } from "../../src/config/paths.js";
import { ProjectConfigSchema } from "../../src/config/schema.js";
import {
  DashboardEventSchema,
  DashboardSnapshotSchema,
  type DashboardEvent
} from "../../src/dashboard/contracts.js";
import { createDashboardObserver } from "../../src/dashboard/snapshot-store.js";
import { WorkflowRequestSchema, type WorkflowRequest } from "../../src/orchestration/contracts.js";

const roots: string[] = [];

const asciiPunctuationDelimiters = Array.from(
  { length: 94 },
  (_, index) => String.fromCharCode(index + 33)
).filter(character => !/[A-Za-z0-9_]/u.test(character));

const punctuationDelimitedPathCases = asciiPunctuationDelimiters.flatMap(delimiter => [
  {
    label: `drive path after ${JSON.stringify(delimiter)}`,
    delimiter,
    path: "C:\\Users\\Alice\\private-file+notes.txt",
    privatePortion: "Users\\Alice"
  },
  {
    label: `UNC path after ${JSON.stringify(delimiter)}`,
    delimiter,
    path: "\\\\fileserver\\Alice\\private-file+notes.txt",
    privatePortion: "fileserver\\Alice"
  },
  {
    label: `POSIX path after ${JSON.stringify(delimiter)}`,
    delimiter,
    path: "/home/Alice/private-file+notes.txt",
    privatePortion: "/home/Alice"
  }
]);

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "three-aimigos-dashboard-"));
  roots.push(root);
  return root;
}

async function linkDirectory(target: string, path: string): Promise<void> {
  await symlink(target, path, process.platform === "win32" ? "junction" : "dir");
}

function workflowRequest(root: string): WorkflowRequest {
  const config = ProjectConfigSchema.parse({
    schemaVersion: 1,
    profile: "standard",
    roles: {
      architect: { provider: "anthropic", model: "claude-opus-4-8", availability: "verified" },
      auditor: { provider: "openai", model: "gpt-5.5", availability: "verified" },
      visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" }
    },
    requireCrossProviderAuditor: true,
    maxAuditRounds: 2,
    retention: "summary",
    allowFullCouncil: true
  });
  return WorkflowRequestSchema.parse({
    runId: "run-dashboard-1",
    config,
    objective: `Implement OPENAI_API_\u0000KEY=dashboard-secret ${"x".repeat(600)}`,
    acceptanceCriteria: ["Keep the dashboard observational"],
    projectRoot: root,
    permittedPaths: ["."],
    context: {
      entries: [{ kind: "repository", path: ".", roles: ["architect", "auditor", "visionary"] }],
      priorDecisions: []
    },
    capabilityNeeds: [],
    materialDeliverable: true,
    wholeRepository: true,
    deadlineMs: null,
    retryBudget: 0
  });
}

function event(value: DashboardEvent): DashboardEvent {
  return DashboardEventSchema.parse(value);
}

describe("dashboard event contracts", () => {
  it("uses a strict discriminated union and rejects raw content or contradictory usage", () => {
    expect(DashboardEventSchema.safeParse({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 2,
      maxAuditRounds: 2
    }).success).toBe(true);

    expect(DashboardEventSchema.safeParse({
      type: "role-started",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution",
      rawPrompt: "password=event-secret"
    }).success).toBe(false);

    expect(DashboardEventSchema.safeParse({
      type: "role-completed",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution",
      changedFileCount: 1,
      usage: {
        inputTokens: 10,
        totalTokens: 9,
        reporting: "exact"
      }
    }).success).toBe(false);
  });
});

describe("atomic dashboard snapshots", () => {
  it("refuses a linked .three-aimigos directory without writing outside the project", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    await linkDirectory(outside, join(root, ".three-aimigos"));
    const observe = createDashboardObserver(root, workflowRequest(root));

    await expect(observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }))).rejects.toThrow(/dashboard snapshot write rejected|link|reparse|outside/iu);

    await expect(access(join(outside, "dashboard", "current.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses a linked dashboard directory without writing outside the project", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    await mkdir(join(root, ".three-aimigos"));
    await linkDirectory(outside, dashboardPath(root));
    const observe = createDashboardObserver(root, workflowRequest(root));

    await expect(observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }))).rejects.toThrow(/dashboard snapshot write rejected|link|reparse|outside/iu);

    await expect(access(join(outside, "current.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses a linked final snapshot file and preserves its outside target", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    await mkdir(dashboardPath(root), { recursive: true });
    const outsideFile = join(outside, "outside-current.json");
    await writeFile(outsideFile, "outside sentinel", "utf8");
    await symlink(outsideFile, dashboardCurrentPath(root), "file");
    const observe = createDashboardObserver(root, workflowRequest(root));

    await expect(observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }))).rejects.toThrow(/dashboard snapshot write rejected|link|reparse|outside/iu);

    await expect(readFile(outsideFile, "utf8")).resolves.toBe("outside sentinel");
  });

  it("refuses a pre-existing linked temporary target and preserves its outside target", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    await mkdir(dashboardPath(root), { recursive: true });
    const outsideFile = join(outside, "outside-temp.json");
    await writeFile(outsideFile, "outside sentinel", "utf8");
    await symlink(outsideFile, join(dashboardPath(root), ".current.json.linked-temp.tmp"), "file");
    const observe = createDashboardObserver(root, workflowRequest(root), {
      createTemporaryId: () => "linked-temp"
    });

    await expect(observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }))).rejects.toThrow(/dashboard snapshot write rejected|link|reparse|exist/iu);

    await expect(readFile(outsideFile, "utf8")).resolves.toBe("outside sentinel");
  });

  it("refuses publication when the dashboard directory identity changes before rename", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    const displaced = join(root, "original-dashboard");
    const observe = createDashboardObserver(root, workflowRequest(root), {
      beforeAtomicReplace: async () => {
        await rename(dashboardPath(root), displaced);
        await linkDirectory(outside, dashboardPath(root));
      }
    });

    await expect(observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }))).rejects.toThrow(/dashboard snapshot write rejected|changed|link|reparse|outside/iu);

    expect(await readdir(outside)).toEqual([]);
  });

  it("stores bounded redacted activity with count-only files and normalized usage", async () => {
    const root = await temporaryRoot();
    const observe = createDashboardObserver(root, workflowRequest(root));

    await observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 2,
      maxAuditRounds: 2
    }));
    await observe(event({
      type: "role-started",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution"
    }));
    await observe(event({
      type: "provider-call-started",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution"
    }));
    await observe(event({
      type: "provider-call-completed",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution"
    }));
    await observe(event({
      type: "role-completed",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution",
      changedFileCount: 2,
      usage: {
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 14,
        reporting: "exact"
      }
    }));
    await observe(event({
      type: "role-started",
      runId: "run-dashboard-1",
      role: "auditor",
      provider: "openai",
      model: "gpt-5.5",
      phase: "review"
    }));
    await observe(event({
      type: "provider-call-started",
      runId: "run-dashboard-1",
      role: "auditor",
      provider: "openai",
      model: "gpt-5.5",
      phase: "review"
    }));
    await observe(event({
      type: "provider-call-completed",
      runId: "run-dashboard-1",
      role: "auditor",
      provider: "openai",
      model: "gpt-5.5",
      phase: "review"
    }));
    await observe(event({
      type: "role-completed",
      runId: "run-dashboard-1",
      role: "auditor",
      provider: "openai",
      model: "gpt-5.5",
      phase: "review",
      changedFileCount: 3,
      usage: {
        inputTokens: 2,
        outputTokens: 3,
        totalTokens: 5,
        reporting: "partial-estimate"
      }
    }));
    for (let index = 0; index < 105; index += 1) {
      await observe(event({
        type: "handoff-recorded",
        runId: "run-dashboard-1",
        source: index % 2 === 0 ? "auditor" : "full-council"
      }));
    }
    await observe(event({
      type: "audit-verdict",
      runId: "run-dashboard-1",
      verdict: "APPROVED",
      round: 0
    }));
    await observe(event({
      type: "workflow-completed",
      runId: "run-dashboard-1",
      state: "completed",
      auditRounds: 0,
      changedFileCount: 3,
      fallbackCount: 0,
      recovery: []
    }));

    const currentPath = dashboardCurrentPath(root);
    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(await readFile(currentPath, "utf8")) as unknown);
    expect(snapshot).toMatchObject({
      schemaVersion: 1,
      runId: "run-dashboard-1",
      profile: "standard",
      state: "completed",
      providerCalls: { expected: 2, completed: 2 },
      auditRounds: { current: 0, maximum: 2 },
      changedFileCount: 3,
      fallbackCount: 0,
      recovery: [],
      usage: {
        inputTokens: 12,
        outputTokens: 7,
        totalTokens: 19,
        reporting: "partial-estimate"
      }
    });
    expect(snapshot.roles.find(role => role.role === "architect")).toMatchObject({
      status: "completed",
      completedCalls: 1,
      usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14, reporting: "exact" }
    });
    expect(snapshot.roles.find(role => role.role === "auditor")).toMatchObject({
      status: "completed",
      completedCalls: 1,
      usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, reporting: "partial-estimate" }
    });
    expect(snapshot.activity).toHaveLength(100);
    expect(snapshot.activity.at(-1)).toMatchObject({ type: "workflow-completed", category: "workflow" });
    expect(snapshot.objective.length).toBeLessThanOrEqual(240);

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("dashboard-secret");
    expect(serialized).not.toContain(root);
    expect(serialized).not.toContain("src/index.ts");
    expect(serialized).not.toContain("rawPrompt");
    expect((await readdir(dashboardPath(root))).filter(name => name.endsWith(".tmp"))).toEqual([]);
    if (process.platform !== "win32") {
      expect((await stat(currentPath)).mode & 0o777).toBe(0o600);
      expect((await stat(dashboardPath(root))).mode & 0o777).toBe(0o700);
    }
  });

  it("removes portable absolute paths from every persisted objective and model display", async () => {
    const root = await temporaryRoot();
    const request = workflowRequest(root);
    request.objective = "Review \"C:\\Users\\Alice Smith\\private.txt\", '\\\\fileserver\\private share\\private.txt', and [/home/alice smith/private.txt] safely";
    request.config.roles.architect.model = "C:\\Private Models\\private-architect.bin";
    request.config.roles.auditor.model = "\\\\models\\private share\\auditor.bin";
    request.config.roles.visionary.model = "/opt/private models/visionary.bin";
    const observe = createDashboardObserver(root, request);

    await observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 3,
      maxAuditRounds: 2
    }));

    let snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(root), "utf8")
    ) as unknown);
    expect(snapshot.objective).toBe("Review \"[PATH]\", '[PATH]', and [[PATH]] safely");
    expect(snapshot.roles.map(role => role.model)).toEqual(["[PATH]", "[PATH]", "[PATH]"]);

    const eventModels = {
      architect: "D:/private models/runtime-architect.bin",
      auditor: "\\\\runtime-server\\private models\\auditor.bin",
      visionary: "/srv/private models/runtime-visionary.bin"
    } as const;
    for (const role of ["architect", "auditor", "visionary"] as const) {
      await observe(event({
        type: "role-started",
        runId: "run-dashboard-1",
        role,
        provider: request.config.roles[role].provider,
        model: eventModels[role],
        phase: role === "auditor" ? "review" : role === "architect" ? "execution" : "analysis"
      }));
    }

    snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(root), "utf8")
    ) as unknown);
    expect(snapshot.roles.map(role => role.model)).toEqual(["[PATH]", "[PATH]", "[PATH]"]);
    const serialized = JSON.stringify(snapshot);
    for (const leaked of ["Alice Smith", "fileserver", "Private Models", "private-architect", "runtime-server", "/srv/private"]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it.each([
    {
      label: "an angle-delimited POSIX path",
      objective: "Inspect </home/alice/private.txt>; then summarize findings.",
      expected: "Inspect <[PATH]>; then summarize findings."
    },
    {
      label: "a colon-delimited Windows path",
      objective: "Path:C:\\Users\\Alice\\private.txt; then summarize findings.",
      expected: "Path:[PATH]; then summarize findings."
    },
    {
      label: "a quoted Windows path followed by prose",
      objective: "Inspect \"C:\\private.txt then summarize findings\" before approval.",
      expected: "Inspect \"[PATH] then summarize findings\" before approval."
    },
    {
      label: "a bracket-delimited POSIX path",
      objective: "Inspect [/home/alice/private.txt], then summarize findings.",
      expected: "Inspect [[PATH]], then summarize findings."
    },
    {
      label: "a quoted Windows path containing spaces",
      objective: "Inspect \"C:\\Users\\Alice Smith\\private.txt\"; then summarize findings.",
      expected: "Inspect \"[PATH]\"; then summarize findings."
    },
    {
      label: "a quoted UNC path containing spaces",
      objective: "Inspect '\\\\fileserver\\private share\\private.txt', then summarize findings.",
      expected: "Inspect '[PATH]', then summarize findings."
    },
    {
      label: "a parenthesized POSIX path next to punctuation",
      objective: "Inspect (/srv/private/release.json); then summarize findings.",
      expected: "Inspect ([PATH]); then summarize findings."
    },
    {
      label: "an ambiguous slash token without consuming following prose",
      objective: "Review /auth flow",
      expected: "Review [PATH] flow"
    }
  ])("redacts only $label", async ({ objective, expected }) => {
    const root = await temporaryRoot();
    const request = workflowRequest(root);
    request.objective = objective;
    const observe = createDashboardObserver(root, request);

    await observe(event({
      type: "workflow-started",
      runId: request.runId,
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }));

    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(root), "utf8")
    ) as unknown);
    expect(snapshot.objective).toBe(expected);
  });

  it.each(punctuationDelimitedPathCases)(
    "redacts a $label while preserving its delimiter and surrounding prose",
    async ({ delimiter, path, privatePortion }) => {
      const root = await temporaryRoot();
      const request = workflowRequest(root);
      request.objective = `Before${delimiter}${path}; after approval.`;
      const observe = createDashboardObserver(root, request);

      await observe(event({
        type: "workflow-started",
        runId: request.runId,
        expectedProviderCalls: 1,
        maxAuditRounds: 2
      }));

      const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
        await readFile(dashboardCurrentPath(root), "utf8")
      ) as unknown);
      expect(snapshot.objective).toBe(`Before${delimiter}[PATH]; after approval.`);
      expect(snapshot.objective).not.toContain(path);
      expect(snapshot.objective).not.toContain(privatePortion);
    }
  );

  it.each([
    "C:\\Users\\Alice\\private-file+notes.txt",
    "\\\\fileserver\\Alice\\private-file+notes.txt",
    "/home/Alice/private-file+notes.txt"
  ])("does not treat alphanumeric or underscore adjacency as a path boundary for %s", async path => {
    const root = await temporaryRoot();
    const request = workflowRequest(root);
    request.objective = `Alpha${path} Under_${path}`;
    const observe = createDashboardObserver(root, request);

    await observe(event({
      type: "workflow-started",
      runId: request.runId,
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }));

    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(root), "utf8")
    ) as unknown);
    expect(snapshot.objective).toBe(`Alpha${path} Under_${path}`);
  });

  it("counts dispatched provider calls separately from successful and failed outcomes", async () => {
    const root = await temporaryRoot();
    const observe = createDashboardObserver(root, workflowRequest(root));

    await observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }));
    await observe(event({
      type: "role-started",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution"
    }));
    await observe(event({
      type: "provider-call-started",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution"
    }));
    await observe(event({
      type: "provider-call-failed",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution",
      state: "failed"
    }));
    await observe(event({
      type: "role-failed",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution",
      state: "failed"
    }));

    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(root), "utf8")
    ) as unknown);
    expect(snapshot.providerCalls).toEqual({
      expected: 1,
      dispatched: 1,
      completed: 0,
      failed: 1
    });
    expect(snapshot.roles.find(role => role.role === "architect")).toMatchObject({
      status: "failed",
      completedCalls: 0
    });
  });

  it("marks dashboard usage incomplete when a dispatched provider times out", async () => {
    const root = await temporaryRoot();
    const observe = createDashboardObserver(root, workflowRequest(root));

    await observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 2,
      maxAuditRounds: 2
    }));
    await observe(event({
      type: "provider-call-started",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution"
    }));
    await observe(event({
      type: "provider-call-completed",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution"
    }));
    await observe(event({
      type: "role-completed",
      runId: "run-dashboard-1",
      role: "architect",
      provider: "anthropic",
      model: "claude-opus-4-8",
      phase: "execution",
      changedFileCount: 1,
      usage: {
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 14,
        reporting: "exact"
      }
    }));
    await observe(event({
      type: "provider-call-started",
      runId: "run-dashboard-1",
      role: "auditor",
      provider: "openai",
      model: "gpt-5.5",
      phase: "review"
    }));
    await observe(event({
      type: "provider-call-failed",
      runId: "run-dashboard-1",
      role: "auditor",
      provider: "openai",
      model: "gpt-5.5",
      phase: "review",
      state: "timed-out"
    }));
    await observe(event({
      type: "role-failed",
      runId: "run-dashboard-1",
      role: "auditor",
      provider: "openai",
      model: "gpt-5.5",
      phase: "review",
      state: "timed-out",
      usage: { reporting: "not-reported" }
    }));

    const snapshot = DashboardSnapshotSchema.parse(JSON.parse(
      await readFile(dashboardCurrentPath(root), "utf8")
    ) as unknown);
    expect(snapshot.providerCalls).toEqual({
      expected: 2,
      dispatched: 2,
      completed: 1,
      failed: 1
    });
    expect(snapshot.usage).toEqual({
      reporting: "not-reported",
      coverage: {
        completeInvocations: 1,
        totalInvocations: 2
      }
    });
  });

  it("leaves no partial temporary file when atomic publication fails", async () => {
    const root = await temporaryRoot();
    const currentPath = dashboardCurrentPath(root);
    await mkdir(currentPath, { recursive: true });
    const observe = createDashboardObserver(root, workflowRequest(root));

    await expect(observe(event({
      type: "workflow-started",
      runId: "run-dashboard-1",
      expectedProviderCalls: 1,
      maxAuditRounds: 2
    }))).rejects.toThrow();

    expect((await stat(currentPath)).isDirectory()).toBe(true);
    expect((await readdir(dashboardPath(root))).filter(name => name.endsWith(".tmp"))).toEqual([]);
    await expect(access(join(root, ".three-aimigos", "current.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
