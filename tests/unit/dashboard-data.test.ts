import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DashboardConfigResponseSchema,
  DashboardHistoryResponseSchema,
  DashboardProvidersResponseSchema,
  DashboardSnapshotResponseSchema,
  createDashboardDataService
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
    objective: "Inspect C:\\Users\\Alice\\private.txt OPENAI_API_KEY=dashboard-secret",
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
      text: "Reading /home/alice/private.txt bearer private-token",
      role: "architect" as const,
      phase: "execution" as const
    }]
  };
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
    expect(snapshotResponse.snapshot?.objective).toBe("Inspect [PATH] OPENAI_API_KEY=[REDACTED]");
    expect(snapshotResponse.snapshot?.activity[0]?.text).toBe("Reading [PATH] [REDACTED]");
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
