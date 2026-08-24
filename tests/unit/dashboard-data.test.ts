import {
  lstat,
  mkdtemp,
  mkdir,
  open,
  opendir,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DashboardConfigResponseSchema,
  DashboardHistoryResponseSchema,
  DashboardProvidersResponseSchema,
  DashboardSnapshotResponseSchema,
  createDashboardDataService,
  type DashboardFileSystem
} from "../../src/dashboard/data-service.js";
import { dashboardCurrentPath, dashboardPath, runsPath } from "../../src/config/paths.js";
import { saveProjectConfig } from "../../src/config/store.js";
import { createProviderRegistry } from "../../src/providers/registry.js";
import type { ProviderAdapter, ProviderAuthentication, ProviderStatus } from "../../src/providers/types.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "three-aimigos-dashboard-data-"));
  roots.push(root);
  return root;
}

function config() {
  return {
    schemaVersion: 1 as const,
    profile: "standard" as const,
    roles: {
      architect: { provider: "anthropic" as const, model: "claude-opus-4-8", availability: "verified" as const },
      auditor: { provider: "openai" as const, model: "gpt-5.5", availability: "verified" as const },
      visionary: { provider: "google-gemini" as const, model: "gemini-3.5", availability: "known" as const }
    },
    requireCrossProviderAuditor: true,
    maxAuditRounds: 2,
    retention: "summary" as const,
    allowFullCouncil: true
  };
}

function snapshot() {
  return {
    schemaVersion: 1 as const,
    runId: "run-dashboard-data",
    objective: "Inspect C:\\Users\\Alice\\private.txt for alice@example.com OPENAI_API_KEY=dashboard-secret",
    profile: "standard" as const,
    state: "running" as const,
    startedAt: "2026-08-15T12:00:00.000Z",
    updatedAt: "2026-08-15T12:00:01.000Z",
    roles: [
      { role: "architect" as const, provider: "anthropic" as const, model: "claude-opus-4-8", phase: "execution" as const, status: "running" as const, completedCalls: 0 },
      { role: "auditor" as const, provider: "openai" as const, model: "gpt-5.5", phase: null, status: "pending" as const, completedCalls: 0 },
      { role: "visionary" as const, provider: "google-gemini" as const, model: "gemini-3.5", phase: null, status: "pending" as const, completedCalls: 0 }
    ],
    providerCalls: { expected: 3, dispatched: 1, completed: 0, failed: 0 },
    auditRounds: { current: 0, maximum: 2 },
    auditorVerdict: null,
    changedFileCount: 0,
    fallbackCount: 0,
    recovery: [],
    usage: { reporting: "pending" as const },
    activity: [{
      sequence: 1,
      at: "2026-08-15T12:00:01.000Z",
      type: "role-started" as const,
      category: "role" as const,
      text: "Reading /home/alice/private.txt and notify alice@example.com bearer private-token",
      role: "architect" as const,
      phase: "execution" as const
    }]
  };
}

function trackedFileSystem(): {
  fileSystem: DashboardFileSystem;
  counts: {
    entries: number;
    stats: number;
    activeStats: number;
    maximumConcurrentStats: number;
    opens: number;
    reads: number;
  };
} {
  const counts = {
    entries: 0,
    stats: 0,
    activeStats: 0,
    maximumConcurrentStats: 0,
    opens: 0,
    reads: 0
  };
  const trackStat = async <T>(operation: () => Promise<T>): Promise<T> => {
    counts.stats += 1;
    counts.activeStats += 1;
    counts.maximumConcurrentStats = Math.max(counts.maximumConcurrentStats, counts.activeStats);
    await Promise.resolve();
    try {
      return await operation();
    } finally {
      counts.activeStats -= 1;
    }
  };
  return {
    counts,
    fileSystem: {
      lstat: path => trackStat(() => lstat(path)),
      realpath,
      async openDirectory(path) {
        const directory = await opendir(path);
        return {
          async *[Symbol.asyncIterator]() {
            for await (const entry of directory) {
              counts.entries += 1;
              yield entry;
            }
          },
          close: () => directory.close()
        };
      },
      async openFile(path, flags) {
        counts.opens += 1;
        const handle = await open(path, flags);
        return {
          stat: () => trackStat(() => handle.stat()),
          async readBuffer() {
            counts.reads += 1;
            return handle.readFile();
          },
          async readUtf8() {
            counts.reads += 1;
            return handle.readFile({ encoding: "utf8" });
          },
          close: () => handle.close()
        };
      }
    }
  };
}

async function linkDirectory(target: string, path: string): Promise<void> {
  await symlink(target, path, process.platform === "win32" ? "junction" : "dir");
}

function summary(runId: string, completedAt: string) {
  return {
    runId,
    startedAt: "2026-08-15T12:00:00.000Z",
    completedAt,
    profile: "standard" as const,
    roles: [
      { role: "architect" as const, provider: "anthropic" as const, model: "claude-opus-4-8", availability: "verified" as const }
    ],
    filePaths: ["src/private.ts", "tests/private.test.ts"],
    verdict: "APPROVED" as const,
    state: "completed" as const,
    errorCategory: null,
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, reporting: "exact" as const }
  };
}

function adapter(id: ProviderAdapter["id"], auth: ProviderAuthentication) {
  const recovery: ProviderStatus["recovery"] = auth === "authenticated" ? [] : ["authenticate"];
  const detect = vi.fn<() => Promise<ProviderStatus>>(() => Promise.resolve({
    provider: id,
    installed: true,
    auth,
    version: id === "anthropic" ? "OPENAI_API_KEY=provider-secret" : "1.0.0",
    recovery
  }));
  const validateModel = vi.fn();
  const invoke = vi.fn();
  return {
    adapter: {
      id,
      displayName: id,
      detect,
      discoverModels: vi.fn(() => Promise.resolve([])),
      validateModel,
      invoke
    } satisfies ProviderAdapter,
    detect,
    validateModel,
    invoke
  };
}

describe("dashboard data service", () => {
  it("serves only schema-validated, presentation-redacted snapshot, history, and config data", async () => {
    const root = await temporaryRoot();
    await saveProjectConfig(root, config());
    await mkdir(dashboardPath(root), { recursive: true });
    await writeFile(dashboardCurrentPath(root), JSON.stringify(snapshot()), "utf8");
    await mkdir(runsPath(root), { recursive: true });
    await writeFile(join(runsPath(root), "older.summary.json"), JSON.stringify(summary("older", "2026-08-15T12:01:00.000Z")), "utf8");
    await writeFile(join(runsPath(root), "newer.summary.json"), JSON.stringify(summary("newer", "2026-08-15T12:02:00.000Z")), "utf8");
    await writeFile(join(runsPath(root), "malformed.summary.json"), "{\"secret\":\"do-not-serve\"}", "utf8");
    await writeFile(join(runsPath(root), "raw.full.json"), "{\"content\":\"raw-provider-output\"}", "utf8");

    const service = createDashboardDataService({ root, registry: createProviderRegistry([]), context: { cwd: root, runProcess: vi.fn() } });
    const snapshotResponse = await service.readSnapshot();
    const historyResponse = await service.readHistory();
    const configResponse = await service.readConfig();

    expect(() => DashboardSnapshotResponseSchema.parse(snapshotResponse)).not.toThrow();
    expect(() => DashboardHistoryResponseSchema.parse(historyResponse)).not.toThrow();
    expect(() => DashboardConfigResponseSchema.parse(configResponse)).not.toThrow();
    expect(snapshotResponse.snapshot?.objective).toBe("Inspect [PATH] for [REDACTED] OPENAI_API_KEY=[REDACTED]");
    expect(snapshotResponse.snapshot?.activity[0]?.text).toBe("Reading [PATH] and notify [REDACTED] [REDACTED]");
    expect(historyResponse.runs.map(run => run.runId)).toEqual(["newer", "older"]);
    expect(historyResponse.runs[0]).toMatchObject({ changedFileCount: 2 });
    expect(JSON.stringify(historyResponse)).not.toMatch(/private\.ts|raw-provider-output|do-not-serve/u);
    expect(configResponse.config).toEqual(config());
    expect(await readFile(join(root, ".three-aimigos", "config.json"), "utf8")).toContain("claude-opus-4-8");
  });

  it("returns a validated empty snapshot and history when retained files do not exist", async () => {
    const root = await temporaryRoot();
    await saveProjectConfig(root, config());
    const service = createDashboardDataService({ root, registry: createProviderRegistry([]), context: { cwd: root, runProcess: vi.fn() } });

    expect(await service.readSnapshot()).toEqual({ schemaVersion: 1, snapshot: null });
    expect(await service.readHistory()).toEqual({ schemaVersion: 1, runs: [] });
  });

  it("rejects a linked .three-aimigos directory that escapes the project root", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    await mkdir(join(outside, "dashboard"), { recursive: true });
    await mkdir(join(outside, "runs"), { recursive: true });
    await writeFile(join(outside, "dashboard", "current.json"), JSON.stringify(snapshot()), "utf8");
    await writeFile(join(outside, "runs", "outside.summary.json"), JSON.stringify(summary("outside", "2026-08-15T12:03:00.000Z")), "utf8");
    await writeFile(join(outside, "config.json"), JSON.stringify(config()), "utf8");
    await linkDirectory(outside, join(root, ".three-aimigos"));

    const service = createDashboardDataService({ root, registry: createProviderRegistry([]), context: { cwd: root, runProcess: vi.fn() } });

    await expect(service.readSnapshot()).rejects.toThrow(/contain|outside|link/iu);
    await expect(service.readHistory()).rejects.toThrow(/contain|outside|link/iu);
    await expect(service.readConfig()).rejects.toThrow(/contain|outside|link/iu);
  });

  it("rejects linked snapshot and config files and ignores linked history files", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    await mkdir(dashboardPath(root), { recursive: true });
    await mkdir(runsPath(root), { recursive: true });
    const outsideSnapshot = join(outside, "current.json");
    const outsideConfig = join(outside, "config.json");
    const outsideSummary = join(outside, "outside.summary.json");
    await writeFile(outsideSnapshot, JSON.stringify(snapshot()), "utf8");
    await writeFile(outsideConfig, JSON.stringify(config()), "utf8");
    await writeFile(outsideSummary, JSON.stringify(summary("outside", "2026-08-15T12:03:00.000Z")), "utf8");
    await symlink(outsideSnapshot, dashboardCurrentPath(root), "file");
    await symlink(outsideConfig, join(root, ".three-aimigos", "config.json"), "file");
    await symlink(outsideSummary, join(runsPath(root), "outside.summary.json"), "file");

    const service = createDashboardDataService({ root, registry: createProviderRegistry([]), context: { cwd: root, runProcess: vi.fn() } });

    await expect(service.readSnapshot()).rejects.toThrow(/contain|outside|link/iu);
    await expect(service.readConfig()).rejects.toThrow(/contain|outside|link/iu);
    expect(await service.readHistory()).toEqual({ schemaVersion: 1, runs: [] });
  });

  it("checks the one MiB snapshot limit before reading file contents", async () => {
    const root = await temporaryRoot();
    await mkdir(dashboardPath(root), { recursive: true });
    await writeFile(dashboardCurrentPath(root), "x".repeat(1_048_577), "utf8");
    const tracked = trackedFileSystem();
    const service = createDashboardDataService({
      root,
      registry: createProviderRegistry([]),
      context: { cwd: root, runProcess: vi.fn() },
      fileSystem: tracked.fileSystem
    });

    await expect(service.readSnapshot()).rejects.toThrow(/size limit/iu);
    expect(tracked.counts.opens).toBe(1);
    expect(tracked.counts.reads).toBe(0);
  });

  it("opens and reads at most 100 safe history candidates", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    await mkdir(runsPath(root), { recursive: true });
    for (let index = 0; index < 125; index += 1) {
      const runId = `run-${String(index).padStart(3, "0")}`;
      await writeFile(
        join(runsPath(root), `${runId}.summary.json`),
        JSON.stringify(summary(runId, `2026-08-15T12:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}.000Z`)),
        "utf8"
      );
    }
    await writeFile(join(runsPath(root), "oversized.summary.json"), "x".repeat(1_048_577), "utf8");
    const outsideSummary = join(outside, "linked.summary.json");
    await writeFile(outsideSummary, JSON.stringify(summary("linked", "2026-08-15T13:00:00.000Z")), "utf8");
    await symlink(outsideSummary, join(runsPath(root), "linked.summary.json"), "file");
    const tracked = trackedFileSystem();
    const service = createDashboardDataService({
      root,
      registry: createProviderRegistry([]),
      context: { cwd: root, runProcess: vi.fn() },
      fileSystem: tracked.fileSystem
    });

    const response = await service.readHistory();

    expect(response.runs).toHaveLength(100);
    expect(response.runs.some(run => run.runId === "linked")).toBe(false);
    expect(tracked.counts.opens).toBe(100);
    expect(tracked.counts.reads).toBe(100);
  });

  it("continues past 100 malformed newer summaries to return an older valid summary", async () => {
    const root = await temporaryRoot();
    await mkdir(runsPath(root), { recursive: true });
    const validPath = join(runsPath(root), "valid.summary.json");
    await writeFile(validPath, JSON.stringify(summary("valid", "2026-08-15T12:00:00.000Z")), "utf8");
    await utimes(validPath, new Date(1_000), new Date(1_000));
    for (let index = 0; index < 100; index += 1) {
      const malformedPath = join(runsPath(root), `malformed-${String(index).padStart(3, "0")}.summary.json`);
      await writeFile(malformedPath, "{\"not\":\"a run summary\"}", "utf8");
      await utimes(malformedPath, new Date(10_000 + index), new Date(10_000 + index));
    }
    const tracked = trackedFileSystem();
    const service = createDashboardDataService({
      root,
      registry: createProviderRegistry([]),
      context: { cwd: root, runProcess: vi.fn() },
      fileSystem: tracked.fileSystem
    });

    const response = await service.readHistory();

    expect(response.runs.map(run => run.runId)).toEqual(["valid"]);
    expect(tracked.counts.entries).toBe(101);
    expect(tracked.counts.opens).toBe(101);
    expect(tracked.counts.reads).toBe(101);
    expect(tracked.counts.maximumConcurrentStats).toBe(1);
  });

  it("hard-bounds history enumeration, metadata, opens, and reads", async () => {
    const root = await temporaryRoot();
    await mkdir(runsPath(root), { recursive: true });
    for (let index = 0; index < 1_001; index += 1) {
      await writeFile(
        join(runsPath(root), `malformed-${String(index).padStart(4, "0")}.summary.json`),
        "{\"not\":\"a run summary\"}",
        "utf8"
      );
    }
    const tracked = trackedFileSystem();
    const service = createDashboardDataService({
      root,
      registry: createProviderRegistry([]),
      context: { cwd: root, runProcess: vi.fn() },
      fileSystem: tracked.fileSystem
    });

    const response = await service.readHistory();

    expect(response.runs).toEqual([]);
    expect(tracked.counts.entries).toBeLessThanOrEqual(1_000);
    expect(tracked.counts.stats).toBeLessThanOrEqual(1_404);
    expect(tracked.counts.opens).toBeLessThanOrEqual(200);
    expect(tracked.counts.reads).toBeLessThanOrEqual(200);
    expect(tracked.counts.maximumConcurrentStats).toBe(1);
  });

  it("uses non-billable detection only and maps provider health to dashboard states", async () => {
    const root = await temporaryRoot();
    await saveProjectConfig(root, config());
    const authenticated = adapter("anthropic", "authenticated");
    const installed = adapter("openai", "unauthenticated");
    const verificationRequired = adapter("google-gemini", "unknown");
    const unavailable = adapter("xai", "unknown");
    unavailable.detect.mockResolvedValue({ provider: "xai", installed: false, auth: "unknown", recovery: ["install-provider"] });
    const adapters = [authenticated, installed, verificationRequired, unavailable];
    const service = createDashboardDataService({
      root,
      registry: createProviderRegistry(adapters.map(entry => entry.adapter)),
      context: { cwd: root, runProcess: vi.fn() }
    });

    const response = await service.readProviders();

    expect(() => DashboardProvidersResponseSchema.parse(response)).not.toThrow();
    expect(response.providers.map(provider => [provider.provider, provider.status])).toEqual([
      ["anthropic", "authenticated"],
      ["openai", "installed"],
      ["google-gemini", "verification-required"],
      ["xai", "unavailable"]
    ]);
    expect(JSON.stringify(response)).not.toContain("provider-secret");
    for (const entry of adapters) {
      expect(entry.detect).toHaveBeenCalledOnce();
      expect(entry.validateModel).not.toHaveBeenCalled();
      expect(entry.invoke).not.toHaveBeenCalled();
    }
  });
});
